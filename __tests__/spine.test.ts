import { beforeEach, describe, expect, it, vi } from "vitest";

/** A small in-memory JourneyEvent / Person store, enough to run recordEvent for real. */
const { db, mockPrisma, publishEvent, emitEvent } = vi.hoisted(() => {
  type Row = Record<string, unknown> & { id: string };
  const db = { events: [] as Row[], people: [] as Row[], identities: [] as Row[], n: 0 };
  const matches = (row: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === "OR") return (v as Record<string, unknown>[]).some((w) => matches(row, w));
      if (v && typeof v === "object" && !(v instanceof Date)) {
        const cond = v as Record<string, unknown>;
        if ("in" in cond) return (cond.in as unknown[]).includes(row[k]);
        if ("lte" in cond) return (row[k] as Date) <= (cond.lte as Date);
        if ("not" in cond) return row[k] !== cond.not;
      }
      return row[k] === v;
    });
  const unique = (where: { workspaceId_key: { workspaceId: string; key: string } }) =>
    db.events.find((e) => e.workspaceId === where.workspaceId_key.workspaceId && e.key === where.workspaceId_key.key) ?? null;
  const mockPrisma = {
    journeyEvent: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; workspaceId_key?: { workspaceId: string; key: string } } }) =>
        where.id ? (db.events.find((e) => e.id === where.id) ?? null) : unique(where as never)
      ),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        [...db.events].filter((e) => matches(e, where)).sort((a, b) => (b.occurredAt as Date).getTime() - (a.occurredAt as Date).getTime())[0] ?? null
      ),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.events.filter((e) => matches(e, where))),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (unique({ workspaceId_key: { workspaceId: data.workspaceId as string, key: data.key as string } })) {
          throw Object.assign(new Error("unique"), { code: "P2002" });
        }
        const row = { id: `e${++db.n}`, rootId: null, parentId: null, ...data } as Row;
        db.events.push(row);
        return row;
      }),
      createMany: vi.fn(async () => ({ count: 0 })),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        for (const e of db.events.filter((x) => matches(x, where))) Object.assign(e, data);
        return { count: 0 };
      }),
    },
    person: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `p${++db.n}`, createdAt: new Date(1_700_000_000_000 + db.n), ...data } as Row;
        db.people.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
        Object.assign(db.people.find((p) => p.id === where.id)!, data)
      ),
      delete: vi.fn(async () => ({})),
    },
    personIdentity: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        db.identities.filter((i) => matches(i, where)).map((i) => ({ ...i, person: db.people.find((p) => p.id === i.personId) }))
      ),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.identities.find((i) => matches(i, where)) ?? null),
      findUnique: vi.fn(async ({ where }: { where: { workspaceId_kind_value: Record<string, unknown> } }) =>
        db.identities.find((i) => matches(i, where.workspaceId_kind_value)) ?? null
      ),
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        for (const d of data) {
          if (!db.identities.some((i) => i.workspaceId === d.workspaceId && i.kind === d.kind && i.value === d.value)) {
            db.identities.push({ id: `i${++db.n}`, ...d } as Row);
          }
        }
        return { count: data.length };
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        for (const i of db.identities.filter((x) => matches(x, where))) Object.assign(i, data);
        return { count: 0 };
      }),
    },
    instagramAccount: { findUnique: vi.fn(async () => ({ username: "rabeehanzla", outgoingWebhookUrl: "https://crm.test/hook" })) },
    automation: { findUnique: vi.fn(async () => ({ name: "BUILD: hire me" })) },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return { db, mockPrisma, publishEvent: vi.fn(), emitEvent: vi.fn() };
});

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/webhooks", () => ({ publishEvent }));
vi.mock("@/lib/outgoing-webhook", () => ({ emitEvent }));
vi.mock("@/app/generated/prisma/client", () => ({
  Prisma: {
    PrismaClientKnownRequestError: class extends Error {
      code = "";
    },
  },
}));

import { salesByKey, shapeFunnel, type FunnelRow, type Sale } from "@/lib/spine/funnel";
import { verdictOf } from "@/lib/spine/health";
import { decorateDestination, isPreviewFetch, isSlip, slipRef, utmOf, withSlip } from "@/lib/spine/links";
import { identitiesOf, planMerge } from "@/lib/spine/person";
import { eventsOfDmLog, triggerOf, type DmLogRow } from "@/lib/spine/project";
import { shapeProvenance, type ChainRow } from "@/lib/spine/provenance";
import { projectDmLog, recordEvent, settleSpine } from "@/lib/spine/record";
import { inheritSource } from "@/lib/spine/types";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 10, minute));
const logRow = (over: Partial<DmLogRow> = {}): DmLogRow => ({
  id: "log1",
  workspaceId: "w1",
  automationId: "pb_build",
  instagramAccountId: "acct1",
  commenterId: "ig_9",
  commenterName: "sam.builds",
  commentText: "BUILD",
  commentId: "c_100",
  matchedKeyword: "BUILD",
  status: "PENDING",
  attempts: 1,
  dmSentAt: null,
  errorMessage: null,
  publicReplySentAt: null,
  publicReplyText: null,
  variant: null,
  createdAt: at(0),
  updatedAt: at(0),
  ...over,
});

beforeEach(() => {
  db.events.length = 0;
  db.people.length = 0;
  db.identities.length = 0;
  db.n = 0;
  publishEvent.mockClear();
  emitEvent.mockClear();
});

describe("slips and links", () => {
  it("gives the same person and campaign the same slip, and others a different one", () => {
    const a = slipRef("secret", "pb_start", "ig_1");
    expect(a).toBe(slipRef("secret", "pb_start", "ig_1"));
    expect(a).not.toBe(slipRef("secret", "pb_start", "ig_2"));
    expect(a).not.toBe(slipRef("secret", "pb_tools", "ig_1"));
    expect(a).not.toBe(slipRef("other", "pb_start", "ig_1"));
    expect(isSlip(a)).toBe(true);
    expect(isSlip("../etc")).toBe(false);
  });

  it("puts the slip on a link once, however often it is applied", () => {
    const once = withSlip([{ slug: "pb-start" }], "Ab12Cd34Ef56Gh");
    expect(once).toEqual([{ slug: "pb-start?s=Ab12Cd34Ef56Gh" }]);
    expect(withSlip(once, "Zz99Yy88Xx77Ww")).toEqual([{ slug: "pb-start?s=Zz99Yy88Xx77Ww" }]);
  });

  it("fills only the utm fields a link lacks, and adds sn_ref", () => {
    const out = decorateDestination("https://rabee.dev/hire?utm_source=instagram&utm_content=pb_build", {
      slip: "Ab12Cd34Ef56Gh",
      defaults: { source: "ig", medium: "dm", campaign: "build", content: "other", term: "build" },
    });
    expect(utmOf(out)).toEqual({ source: "instagram", medium: "dm", campaign: "build", content: "pb_build", term: "build" });
    expect(new URL(out).searchParams.get("sn_ref")).toBe("Ab12Cd34Ef56Gh");
    expect(decorateDestination("mailto:hello@rabee.dev", { slip: "Ab12Cd34Ef56Gh" })).toBe("mailto:hello@rabee.dev");
    expect(decorateDestination("not a url", { slip: "x" })).toBe("not a url");
  });

  it("tells a person from a preview fetch", () => {
    expect(isPreviewFetch("GET", "facebookexternalhit/1.1")).toBe(true);
    expect(isPreviewFetch("GET", "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)")).toBe(true);
    expect(isPreviewFetch("HEAD", "Mozilla/5.0 (iPhone)")).toBe(true);
    expect(isPreviewFetch("GET", null)).toBe(true);
    expect(isPreviewFetch("GET", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Instagram 350.0.0")).toBe(false);
    expect(isPreviewFetch("GET", "Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile Safari/537.36")).toBe(false);
  });
});

describe("the delivery log as events", () => {
  it("reads a comment that got a reply and a DM, in order, with stable keys", () => {
    const events = eventsOfDmLog(logRow({ status: "SENT", dmSentAt: at(2), publicReplySentAt: at(1), publicReplyText: "Sent, check your DMs." }));
    expect(events.map((e) => [e.type, e.key, e.parentKey ?? null])).toEqual([
      ["comment.matched", "match:log1", "comment:c_100"],
      ["reply.sent", "reply:log1", "match:log1"],
      ["dm.sent", "dm:log1:sent", "match:log1"],
    ]);
    expect(events[0].keyword).toBe("BUILD");
    expect(events[2].occurredAt).toEqual(at(2));
  });

  it("tells a DM trigger and a button tap from a comment", () => {
    expect(triggerOf("dm:mid_7")).toEqual({ kind: "message", parentKey: "msg:mid_7" });
    expect(eventsOfDmLog(logRow({ commentId: "dm:mid_7" }))[0].type).toBe("message.matched");
    const tap = eventsOfDmLog(logRow({ commentId: "reveal:ig_9", commentText: "(button tap)", status: "SENT" }));
    expect(tap.map((e) => e.type)).toEqual(["button.tapped", "dm.sent"]);
    expect(tap[1].data).toMatchObject({ trigger: "button_tap", step: "reveal" });
  });

  it("makes each failed attempt its own fact and a skip one fact", () => {
    expect(eventsOfDmLog(logRow({ status: "FAILED", attempts: 2, errorMessage: "window closed" }))[1].key).toBe("dm:log1:failed:2");
    expect(eventsOfDmLog(logRow({ status: "SKIPPED_PLAN_LIMIT" }))[1]).toMatchObject({ type: "dm.skipped", key: "dm:log1:skipped:SKIPPED_PLAN_LIMIT" });
  });
});

describe("people", () => {
  it("normalises identities and drops what is not one", () => {
    expect(identitiesOf({ instagramAccountId: "acct1", igsid: "ig_9", username: "@Sam.Builds", email: " Sam@Example.com ", phone: "+44 7700 900123" })).toEqual([
      { kind: "igsid", value: "acct1:ig_9" },
      { kind: "username", value: "sam.builds" },
      { kind: "email", value: "sam@example.com" },
      { kind: "phone", value: "+447700900123" },
    ]);
    expect(identitiesOf({ igsid: "ig_9", username: "(button tap)", email: "nope" })).toEqual([]);
  });

  it("keeps the oldest person when two turn out to be one", () => {
    const older = { id: "p_b", createdAt: at(0) };
    const newer = { id: "p_a", createdAt: at(5) };
    expect(planMerge([newer, older, newer])).toEqual({ survivor: "p_b", absorbed: ["p_a"] });
    expect(planMerge([])).toEqual({ survivor: null, absorbed: [] });
  });
});

describe("recordEvent", () => {
  const comment = {
    workspaceId: "w1",
    type: "comment.received" as const,
    key: "comment:c_100",
    occurredAt: at(0),
    actor: "person" as const,
    origin: "meta.webhook" as const,
    instagramAccountId: "acct1",
    igsid: "ig_9",
    username: "sam.builds",
    mediaId: "media_1",
    mediaKind: "reel",
    mediaPermalink: "https://www.instagram.com/reel/abc/",
  };

  it("records a fact once: the second write returns the first row and publishes nothing", async () => {
    const first = await recordEvent(comment);
    const second = await recordEvent({ ...comment, occurredAt: at(9) });
    expect(first).toMatchObject({ created: true });
    expect(second).toEqual({ id: first!.id, created: false });
    expect(db.events).toHaveLength(1);
    expect(db.people).toHaveLength(1);
  });

  it("carries the post, keyword and campaign down the whole chain to a sale", async () => {
    await recordEvent(comment);
    await projectDmLog(logRow({ status: "SENT", dmSentAt: at(1), publicReplySentAt: at(1) }));
    await recordEvent({
      workspaceId: "w1",
      type: "slip.issued",
      key: "slip:pb_build:ig_9",
      occurredAt: at(1),
      actor: "system",
      origin: "worker",
      instagramAccountId: "acct1",
      automationId: "pb_build",
      igsid: "ig_9",
      slip: "Ab12Cd34Ef56Gh",
      standalone: true,
    });
    await recordEvent({
      workspaceId: "w1",
      type: "link.clicked",
      key: "click:1",
      occurredAt: at(3),
      actor: "person",
      origin: "redirect",
      parentKey: "slip:pb_build:ig_9",
      utmContent: "pb_build",
    });
    await recordEvent({
      workspaceId: "w1",
      type: "conversion.recorded",
      key: "conv:rabee.dev:order_1",
      occurredAt: at(30),
      actor: "external:rabee.dev",
      origin: "api",
      parentKey: "slip:pb_build:ig_9",
      valueCents: 150000,
      currency: "USD",
      data: { kind: "purchase" },
    });

    const byType = Object.fromEntries(db.events.map((e) => [e.type, e]));
    const root = byType["comment.received"].id;
    for (const type of ["comment.matched", "reply.sent", "dm.sent", "link.clicked", "conversion.recorded"]) {
      expect(byType[type], type).toMatchObject({ mediaId: "media_1", mediaKind: "reel", keyword: "BUILD", automationId: "pb_build", rootId: root });
      expect(byType[type].personId, type).toBe(byType["comment.received"].personId);
    }
    // The slip outlives the comment that minted it, so it carries no post of its own.
    expect(byType["slip.issued"]).toMatchObject({ mediaId: null, slip: "Ab12Cd34Ef56Gh" });
    expect(byType["link.clicked"]).toMatchObject({ slip: "Ab12Cd34Ef56Gh", utmContent: "pb_build" });
    expect(db.people).toHaveLength(1);
  });

  it("projects a row's states in order even when the writes race", async () => {
    await recordEvent(comment);
    void projectDmLog(logRow());
    void projectDmLog(logRow({ status: "SENT", dmSentAt: at(1) }));
    await settleSpine();
    expect(db.events.map((e) => e.type)).toEqual(["comment.received", "comment.matched", "dm.sent"]);
    expect(db.events[2]).toMatchObject({ mediaId: "media_1", parentId: db.events[1].id });
  });

  it("publishes once per new event, with the chain, to both webhooks", async () => {
    await recordEvent(comment);
    await projectDmLog(logRow({ status: "SENT", dmSentAt: at(1) }));
    await projectDmLog(logRow({ status: "SENT", dmSentAt: at(1) }));

    expect(publishEvent.mock.calls.map((c) => c[1])).toEqual(["comment.received", "comment.matched", "dm.sent"]);
    expect(publishEvent.mock.calls[0][2].provenance.source).toMatchObject({ post_id: "media_1" });
    const [, , payload] = publishEvent.mock.calls[2];
    expect(payload).toMatchObject({ campaign_id: "pb_build", commenter_id: "ig_9", keyword: "BUILD", dm_log_id: "log1" });
    expect(payload.provenance.source).toMatchObject({ trigger: "comment", post_id: "media_1", post_kind: "reel", keyword: "BUILD", campaign_id: "pb_build" });
    expect(payload.provenance.chain.map((c: { type: string }) => c.type)).toEqual(["comment.received", "comment.matched", "dm.sent"]);

    expect(emitEvent).toHaveBeenCalledTimes(1);
    const [url, body] = emitEvent.mock.calls[0];
    expect(url).toBe("https://crm.test/hook");
    // The body rabee.dev's hook already parses (V-057), plus provenance.
    expect(body).toMatchObject({
      event: "dm_sent",
      account: "rabeehanzla",
      campaignId: "pb_build",
      campaignName: "BUILD: hire me",
      contactId: "ig_9",
      username: "sam.builds",
      at: at(1).toISOString(),
    });
    expect(body.provenance.chain).toHaveLength(3);
  });

  it("sends lead_captured with exactly the old fields and the chain", async () => {
    await recordEvent(comment);
    await projectDmLog(logRow({ status: "SENT", dmSentAt: at(1) }));
    emitEvent.mockClear();
    await recordEvent({
      workspaceId: "w1",
      type: "lead.captured",
      key: "lead:lead_1",
      occurredAt: at(4),
      actor: "person",
      origin: "worker",
      instagramAccountId: "acct1",
      automationId: "pb_build",
      igsid: "ig_9",
      username: "sam.builds",
      email: "sam@example.com",
      data: { kind: "email", value: "sam@example.com", lead_id: "lead_1" },
    });
    const body = emitEvent.mock.calls[0][1];
    expect(body).toMatchObject({
      event: "lead_captured",
      account: "rabeehanzla",
      campaignId: "pb_build",
      campaignName: "BUILD: hire me",
      contactId: "ig_9",
      username: "sam.builds",
      data: { kind: "email", value: "sam@example.com" },
    });
    expect(body.provenance.source).toMatchObject({ post_id: "media_1", keyword: "BUILD" });
    expect(db.identities.map((i) => i.kind).sort()).toEqual(["email", "igsid", "username"]);
  });

  it("does not publish history that is being backfilled", async () => {
    await recordEvent({ ...comment, origin: "backfill" });
    for (const e of eventsOfDmLog(logRow({ status: "SENT", dmSentAt: at(1) }))) await recordEvent({ ...e, origin: "backfill" });
    expect(db.events).toHaveLength(3);
    expect(publishEvent).not.toHaveBeenCalled();
    expect(emitEvent).not.toHaveBeenCalled();
  });
});

describe("shapes", () => {
  it("lets the child's own source win over the parent's", () => {
    expect(inheritSource({ keyword: "TOOLS", mediaId: null }, { keyword: "START", mediaId: "m1", partner: "ali" })).toEqual({
      keyword: "TOOLS",
      mediaId: "m1",
      partner: "ali",
    });
  });

  it("rates each funnel step against the one before it and puts money first", () => {
    const row = (key: string, over: Partial<FunnelRow>): FunnelRow => ({
      key,
      label: null,
      comments: 0,
      matched: 0,
      replies: 0,
      dms: 0,
      clicks: 0,
      emails: 0,
      leads: 0,
      customers: 0,
      revenue: [],
      bought: [],
      ...over,
    });
    const { rows, totals } = shapeFunnel([
      row("START", { comments: 200, matched: 200, replies: 190, dms: 180, clicks: 90, emails: 30 }),
      row("BUILD", { comments: 40, matched: 40, replies: 40, dms: 40, clicks: 20, emails: 10, leads: 5, customers: 1, revenue: [{ currency: "USD", cents: 150000 }] }),
      row("QUIET", {}),
    ]);
    expect(rows.map((r) => r.key)).toEqual(["BUILD", "START", "QUIET"]);
    expect(rows[0]).toMatchObject({ dm_rate_pct: 100, click_rate_pct: 50, email_rate_pct: 25, lead_rate_pct: 25, revenue_per_comment_cents: 3750 });
    expect(rows[2]).toMatchObject({ dm_rate_pct: null, revenue_per_comment_cents: null });
    expect(totals).toMatchObject({ comments: 240, dms: 220, revenue_cents: 150000 });
  });

  it("keeps currencies apart, takes refunds off their sale and lists what was bought", () => {
    const sale = (over: Partial<Sale>): Sale => ({
      key: "reel", who: "p1", currency: "USD", valueCents: 1000, refundedCents: 0, refundedInFull: false, data: { name: "Guide" }, ...over,
    });
    const sold = salesByKey([
      sale({}),
      sale({ refundedCents: 400 }),
      sale({ who: "p2", currency: "EUR", valueCents: 500, data: { name: "Guide, Notebook", products: ["Guide", "Notebook", "Guide"] } }),
      sale({ who: "p3", refundedCents: 1000, refundedInFull: true, data: { name: "Returned" } }),
      sale({ key: "other", who: "p4", currency: "EUR", valueCents: 900000, data: {} }),
    ]);
    expect(sold.get("reel")).toEqual({
      customers: 2,
      revenue: [{ currency: "EUR", cents: 500 }, { currency: "USD", cents: 1600 }],
      bought: [{ name: "Guide", sales: 3 }, { name: "Notebook", sales: 1 }],
    });
    const none = { label: null, comments: 10, matched: 10, replies: 0, dms: 0, clicks: 0, emails: 0, leads: 0 };
    const { rows, totals } = shapeFunnel([...sold].map(([key, s]) => ({ key, ...none, ...s })));
    // EUR sold on both posts, so it ranks them; the mixed post gets no single number.
    expect(rows.map((r) => [r.key, r.revenue_cents, r.revenue_per_comment_cents])).toEqual([["other", 900000, 90000], ["reel", null, null]]);
    expect(totals).toMatchObject({ revenue_cents: null, revenue: [{ currency: "EUR", cents: 900500 }, { currency: "USD", cents: 1600 }] });
  });

  it("writes provenance oldest first and leaves out slips and previews", () => {
    const base: ChainRow = {
      id: "",
      type: "",
      occurredAt: at(0),
      actor: "system",
      origin: "worker",
      rootId: "e1",
      personId: "p1",
      automationId: "pb_start",
      keyword: "START",
      mediaId: "m1",
      mediaKind: "reel",
      mediaPermalink: "https://www.instagram.com/reel/abc/",
      partner: null,
      utmSource: "instagram",
      utmMedium: "dm",
      utmCampaign: "start",
      utmContent: "pb_start",
      utmTerm: null,
      slip: "Ab12Cd34Ef56Gh",
      valueCents: null,
      currency: null,
    };
    const click = { ...base, id: "e5", type: "link.clicked", occurredAt: at(5) };
    const p = shapeProvenance(click, [
      { ...base, id: "e3", type: "dm.sent", occurredAt: at(2) },
      { ...base, id: "e1", type: "comment.received", occurredAt: at(0), rootId: null, slip: null },
      { ...base, id: "e4", type: "link.previewed", occurredAt: at(3) },
      { ...base, id: "e2", type: "slip.issued", occurredAt: at(1) },
    ]);
    expect(p.chain.map((c) => c.type)).toEqual(["comment.received", "dm.sent", "link.clicked"]);
    expect(p).toMatchObject({ version: 1, person_id: "p1", slip: "Ab12Cd34Ef56Gh", first_touch_at: at(0).toISOString() });
    expect(p.source).toMatchObject({ trigger: "comment", post_id: "m1", keyword: "START", utm: { content: "pb_start" } });
  });
});

describe("is it really connected", () => {
  const facts = { tokenOk: true, subscribedFields: ["comments", "messages", "mentions"], connectedAt: at(0), lastInboundAt: null, lastSentAt: null };

  it("says unproven, with what to do, when nothing has ever arrived", () => {
    const v = verdictOf(facts, at(50));
    expect(v.state).toBe("unproven");
    expect(v.sentence).toContain("nothing has arrived since this account connected 50 min ago");
    expect(v.next).toContain("second account");
  });

  it("says proven only for something that arrived after the account connected", () => {
    expect(verdictOf({ ...facts, lastInboundAt: at(20) }, at(50))).toMatchObject({ state: "proven", next: null });
    expect(verdictOf({ ...facts, lastInboundAt: new Date(at(0).getTime() - 1) }, at(50)).state).toBe("unproven");
  });

  it("says broken when Instagram refuses the sign-in or will not send comments", () => {
    expect(verdictOf({ ...facts, tokenOk: false, tokenError: "token expired" }).sentence).toContain("token expired");
    expect(verdictOf({ ...facts, subscribedFields: ["messages"] })).toMatchObject({ state: "broken", next: "Press Refresh connection." });
  });
});
