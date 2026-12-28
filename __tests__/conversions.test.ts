import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => ({ journeyFind: vi.fn(), identityFind: vi.fn(), resolvePerson: vi.fn(), recordEvent: vi.fn(), saleFind: vi.fn(), refunds: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { journeyEvent: { findFirst: m.journeyFind, findUnique: m.saleFind, findMany: m.refunds }, personIdentity: { findFirst: m.identityFind } } }));
vi.mock("@/lib/spine/person", async (real) => ({ ...(await real<object>()), resolvePerson: m.resolvePerson }));
vi.mock("@/lib/spine/record", () => ({ recordEvent: m.recordEvent }));

import { conversionInput, recordConversion, refundConversion, refundInput } from "@/lib/spine/conversions";

const NOW = new Date("2026-12-14T08:00:00Z");
const SLIP = "Ab12Cd34Ef56Gh";
const base = { kind: "purchase" as const, external_id: "ord_1", source: "shop" };
const slipRow = { key: "slip:pb_1:ig_9", personId: "per_slip", instagramAccountId: "acct_1", automationId: "pb_1" };
const trigger = { key: "cm:1", instagramAccountId: "acct_2" };

/** Which of the reads ran, by what they looked for. */
const lookups = () => ({
  slip: m.journeyFind.mock.calls.filter((c) => c[0].where.type === "slip.issued").length,
  trigger: m.journeyFind.mock.calls.filter((c) => c[0].where.type?.in).length,
});
const event = () => m.recordEvent.mock.calls[0][0];

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.journeyFind.mockImplementation(async ({ where }) => (where.type === "slip.issued" ? slipRow : trigger));
  m.identityFind.mockResolvedValue(null);
  m.resolvePerson.mockResolvedValue("per_resolved");
  m.recordEvent.mockResolvedValue({ created: true, id: "ev_1" });
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("recordConversion", () => {
  it("joins on the slip: its person, account, campaign and event", async () => {
    expect(await recordConversion("w1", { ...base, ref: SLIP }, "external:service")).toEqual({ recorded: true, event_id: "ev_1", matched_by: "slip" });
    expect(m.journeyFind).toHaveBeenCalledWith({
      where: { workspaceId: "w1", type: "slip.issued", slip: SLIP },
      select: { key: true, personId: true, instagramAccountId: true, automationId: true },
    });
    expect(lookups().trigger).toBe(0);
    expect(m.resolvePerson).not.toHaveBeenCalled();
    expect(event()).toEqual({
      workspaceId: "w1",
      type: "conversion.recorded",
      key: "conv:shop:ord_1",
      occurredAt: NOW,
      actor: "external:service",
      origin: "api",
      personId: "per_slip",
      instagramAccountId: "acct_1",
      automationId: "pb_1",
      parentKey: "slip:pb_1:ig_9",
      slip: SLIP,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      utmContent: null,
      utmTerm: null,
      valueCents: null,
      currency: null,
      data: { kind: "purchase", source: "shop", external_id: "ord_1", name: null, matched_by: "slip" },
    });
  });

  it("ignores a ref that isn't a slip, and a slip nobody was given", async () => {
    await recordConversion("w1", { ...base, ref: "not a slip!" }, "external:service");
    expect(lookups().slip).toBe(0);
    m.journeyFind.mockImplementation(async ({ where }) => (where.type === "slip.issued" ? null : trigger));
    expect((await recordConversion("w1", { ...base, ref: SLIP }, "external:service")).matched_by).toBe("none");
    expect(m.recordEvent.mock.calls[1][0]).toMatchObject({ slip: null, personId: null, parentKey: null });
  });

  it("uses the contact the caller knows, crediting their latest trigger", async () => {
    const res = await recordConversion("w1", base, "external:service", { instagramAccountId: "acct_1", igsid: "ig_9" });
    expect(res.matched_by).toBe("contact");
    expect(m.resolvePerson).toHaveBeenCalledWith("w1", [{ kind: "igsid", value: "acct_1:ig_9" }]);
    expect(m.journeyFind).toHaveBeenCalledWith({
      where: { workspaceId: "w1", personId: "per_resolved", type: { in: ["comment.matched", "message.matched"] } },
      orderBy: { occurredAt: "desc" },
      select: { key: true, instagramAccountId: true },
    });
    expect(event()).toMatchObject({ personId: "per_resolved", instagramAccountId: "acct_2", automationId: null, parentKey: "cm:1", slip: null });
  });

  it("matches by an email someone here already has, and adds it to the slip's person", async () => {
    m.identityFind.mockImplementation(async ({ where }) => (where.kind === "email" ? { id: "id_e" } : { kind: "igsid", value: "acct_1:ig_9" }));
    m.journeyFind.mockImplementation(async ({ where }) => (where.type === "slip.issued" ? null : trigger));
    expect((await recordConversion("w1", { ...base, email: " Ann@Example.com " }, "external:service")).matched_by).toBe("email");
    expect(m.identityFind).toHaveBeenCalledWith({ where: { workspaceId: "w1", kind: "email", value: "ann@example.com" }, select: { id: true } });
    expect(m.resolvePerson).toHaveBeenLastCalledWith("w1", [{ kind: "email", value: "ann@example.com" }]);

    m.journeyFind.mockImplementation(async ({ where }) => (where.type === "slip.issued" ? slipRow : trigger));
    expect((await recordConversion("w1", { ...base, ref: SLIP, email: "ann@example.com" }, "external:service")).matched_by).toBe("slip");
    expect(m.identityFind).toHaveBeenLastCalledWith({ where: { workspaceId: "w1", personId: "per_slip" }, select: { kind: true, value: true } });
    expect(m.resolvePerson).toHaveBeenLastCalledWith("w1", [{ kind: "igsid", value: "acct_1:ig_9" }, { kind: "email", value: "ann@example.com" }]);
    expect(m.recordEvent.mock.calls[1][0].personId).toBe("per_resolved");
  });

  it("keeps the person found when the email resolves to nobody, and a new email matches nothing", async () => {
    m.resolvePerson.mockResolvedValueOnce(null);
    await recordConversion("w1", { ...base, ref: SLIP, email: "new@example.com" }, "external:service");
    expect(event().personId).toBe("per_slip");
    m.journeyFind.mockImplementation(async ({ where }) => (where.type === "slip.issued" ? null : null));
    expect((await recordConversion("w1", { ...base, email: "new@example.com" }, "external:service")).matched_by).toBe("none");
  });

  it("records nobody when nothing joins, and never looks for a trigger", async () => {
    expect(await recordConversion("w1", base, "external:service")).toEqual({ recorded: true, event_id: "ev_1", matched_by: "none" });
    expect(m.journeyFind).not.toHaveBeenCalled();
    expect(m.resolvePerson).not.toHaveBeenCalled();
    expect(event()).toMatchObject({ personId: null, instagramAccountId: null, parentKey: null });
  });

  it("carries the time, value, currency, name and the site's tags", async () => {
    await recordConversion(
      "w1",
      { ...base, occurred_at: "2026-12-01T10:00:00Z", value_cents: 1999, currency: "gbp", name: "Ann", utm: { source: "ig", term: "t" } },
      "external:service"
    );
    expect(event()).toMatchObject({
      occurredAt: new Date("2026-12-01T10:00:00Z"),
      valueCents: 1999,
      currency: "GBP",
      utmSource: "ig",
      utmMedium: null,
      utmTerm: "t",
      data: { name: "Ann" },
    });
  });

  it("reports a duplicate as not recorded", async () => {
    m.recordEvent.mockResolvedValue({ created: false, id: "ev_0" });
    expect(await recordConversion("w1", base, "external:service")).toMatchObject({ recorded: false, event_id: "ev_0" });
    m.recordEvent.mockResolvedValue(null);
    expect(await recordConversion("w1", base, "external:service")).toMatchObject({ recorded: false, event_id: null });
  });

  it("publishes the same input schema", () => {
    expect(z.toJSONSchema(conversionInput, { io: "input", unrepresentable: "any" })).toMatchSnapshot();
  });
});

describe("refundConversion", () => {
  const sale = { id: "ev_sale", valueCents: 5000, currency: "GBP", personId: "per_1", instagramAccountId: "acct_1", data: { kind: "purchase" } };
  const ask = { source: "shop", external_id: "ord_1" };
  const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { code: string }) => e.code);

  beforeEach(() => {
    m.saleFind.mockResolvedValue(sale);
    m.refunds.mockResolvedValue([]);
  });

  it("hangs a full refund on the sale", async () => {
    expect(await refundConversion("w1", ask, "external:service")).toEqual({ refunded: true, event_id: "ev_1", left_cents: 0, currency: "GBP" });
    expect(m.saleFind.mock.calls[0][0].where).toEqual({ workspaceId_key: { workspaceId: "w1", key: "conv:shop:ord_1" } });
    expect(event()).toMatchObject({
      type: "conversion.refunded", key: "refund:shop:ord_1:full", parentKey: "conv:shop:ord_1", personId: "per_1", valueCents: 5000, currency: "GBP", data: { full: true },
    });
  });

  it("takes part refunds until nothing is left, each once", async () => {
    const first = { id: "ev_r1", key: "refund:shop:ord_1:r1", valueCents: 2000, data: { full: false } };
    expect(await refundConversion("w1", { ...ask, refund_id: "r1", value_cents: 2000 }, "owner")).toMatchObject({ refunded: true, left_cents: 3000 });
    m.refunds.mockResolvedValue([first]);
    expect(await refundConversion("w1", { ...ask, refund_id: "r1", value_cents: 2000 }, "owner")).toEqual({ refunded: false, event_id: "ev_r1", left_cents: 3000, currency: "GBP" });
    expect(m.recordEvent).toHaveBeenCalledTimes(1);
    expect(await code(refundConversion("w1", { ...ask, refund_id: "r2", value_cents: 3001 }, "owner"))).toBe("conflict");
    expect(await refundConversion("w1", ask, "owner")).toMatchObject({ refunded: true, left_cents: 0 });
    expect(m.recordEvent.mock.calls[1][0]).toMatchObject({ valueCents: 3000, data: { full: true } });
    m.refunds.mockResolvedValue([first, { id: "ev_r2", key: "refund:shop:ord_1:full", valueCents: 3000, data: { full: true } }]);
    expect(await refundConversion("w1", { ...ask, refund_id: "r3" }, "owner")).toMatchObject({ refunded: false, left_cents: 0 });
  });

  it("refuses an unknown sale, a lead, another currency, a part refund without an id, and an unwritten refund", async () => {
    expect(refundInput.safeParse({ ...ask, value_cents: 100 }).success).toBe(false);
    expect(await code(refundConversion("w1", { ...ask, currency: "usd" }, "owner"))).toBe("conflict");
    m.recordEvent.mockResolvedValue(null);
    expect(await code(refundConversion("w1", ask, "owner"))).toBe("internal");
    m.saleFind.mockResolvedValue({ ...sale, data: { kind: "lead" } });
    expect(await code(refundConversion("w1", ask, "owner"))).toBe("not_found");
    m.saleFind.mockResolvedValue(null);
    expect(await code(refundConversion("w1", ask, "owner"))).toBe("not_found");
  });
});
