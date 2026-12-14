import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  verifyServiceToken: vi.fn(),
  serviceAuthLogLine: vi.fn(),
  findFirst: vi.fn(),
  decryptToken: vi.fn((t: string) => `plain:${t}`),
  sendCapiEvent: vi.fn(),
  tagContact: vi.fn(),
  recordConversion: vi.fn(),
  calls: [] as string[],
}));
vi.mock("@/lib/service-auth", () => ({ verifyServiceToken: m.verifyServiceToken, serviceAuthLogLine: m.serviceAuthLogLine }));
vi.mock("@/lib/db/client", () => ({ prisma: { instagramAccount: { findFirst: m.findFirst } } }));
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: m.decryptToken }));
vi.mock("@/lib/integrations", () => ({ sendCapiEvent: m.sendCapiEvent }));
vi.mock("@/lib/contacts", () => ({ tagContact: m.tagContact }));
vi.mock("@/lib/spine/conversions", () => ({ recordConversion: m.recordConversion }));

import { POST, dynamic, runtime } from "../app/api/service/purchase/route";

const body = { workspace_id: "ws_1", instagram_account_id: "1784", igsid: "ig_9", value: 19.995, currency: "gbp" };
const account = { id: "acct_1", instagramId: "1784", capiDatasetId: "ds_1", capiAccessToken: "enc" };

async function buy(payload: unknown, auth = "Bearer x") {
  const res = await POST(
    new Request("https://slipnote.test/api/service/purchase", {
      method: "POST",
      headers: { authorization: auth },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }) as Parameters<typeof POST>[0]
  );
  return { status: res.status, json: await res.json() };
}

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  for (const fn of Object.values(m)) if (typeof fn === "function" && "mockReset" in fn) fn.mockReset();
  m.calls.length = 0;
  m.decryptToken.mockImplementation((t: string) => `plain:${t}`);
  m.verifyServiceToken.mockReturnValue({ ok: true });
  m.findFirst.mockResolvedValue(account);
  m.tagContact.mockImplementation(async () => void m.calls.push("tag"));
  m.recordConversion.mockImplementation(async () => void m.calls.push("conversion"));
  m.sendCapiEvent.mockImplementation(async () => void m.calls.push("capi"));
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ now: new Date("2026-12-14T23:30:00Z"), toFake: ["Date"] });
});
afterEach(() => {
  errorLog.mockRestore();
  vi.useRealTimers();
});

describe("POST /api/service/purchase", () => {
  it("runs on Node, never cached", () => {
    expect(runtime).toBe("nodejs");
    expect(dynamic).toBe("force-dynamic");
  });

  it("refuses a bad service token, logging only when there is a line to log", async () => {
    m.verifyServiceToken.mockReturnValue({ ok: false, reason: "mismatch" });
    m.serviceAuthLogLine.mockReturnValue("service token mismatch");
    expect(await buy(body, "Bearer nope")).toEqual({ status: 401, json: { success: false, error: "unauthorized" } });
    expect(m.verifyServiceToken).toHaveBeenCalledWith("Bearer nope");
    expect(m.serviceAuthLogLine).toHaveBeenCalledWith("mismatch");
    expect(errorLog).toHaveBeenCalledWith("service token mismatch");

    errorLog.mockClear();
    m.serviceAuthLogLine.mockReturnValue(null);
    expect((await buy(body)).status).toBe(401);
    expect(errorLog).not.toHaveBeenCalled();
    expect(m.findFirst).not.toHaveBeenCalled();
  });

  it("refuses a body that isn't JSON, misses a field, or adds one", async () => {
    for (const bad of ["not json", { ...body, value: -1 }, { ...body, currency: "POUND" }, { ...body, extra: 1 }, { ...body, igsid: "" }]) {
      const res = await buy(bad);
      expect(res.status).toBe(400);
      expect(res.json).toMatchObject({ success: false, error: "invalid_body", detail: { fieldErrors: expect.any(Object) } });
    }
    expect(m.findFirst).not.toHaveBeenCalled();
  });

  it("refuses an account this workspace hasn't connected, matched by Instagram id or our id", async () => {
    m.findFirst.mockResolvedValue(null);
    expect(await buy(body)).toEqual({ status: 400, json: { success: false, error: "instagram_account_not_connected" } });
    expect(m.findFirst).toHaveBeenCalledWith({
      where: { workspaceId: "ws_1", OR: [{ instagramId: "1784" }, { id: "1784" }] },
      select: { id: true, instagramId: true, capiDatasetId: true, capiAccessToken: true },
    });
    expect(m.tagContact).not.toHaveBeenCalled();
  });

  it("tags the buyer, records the sale with a same-day key, then sends Purchase upper-cased", async () => {
    expect(await buy(body)).toEqual({ status: 200, json: { success: true, data: { conversionsApi: "sent" } } });
    expect(m.calls).toEqual(["tag", "conversion", "capi"]);
    expect(m.tagContact).toHaveBeenCalledWith("acct_1", "ig_9", ["customer"]);
    expect(m.recordConversion).toHaveBeenCalledWith(
      "ws_1",
      { kind: "purchase", source: "service", external_id: "acct_1:ig_9:2000:2026-12-14", value_cents: 2000, currency: "gbp" },
      "external:service",
      { instagramAccountId: "acct_1", igsid: "ig_9" }
    );
    expect(m.decryptToken).toHaveBeenCalledWith("enc");
    expect(m.sendCapiEvent).toHaveBeenCalledWith("ds_1", "plain:enc", {
      name: "Purchase",
      instagramUserId: "1784",
      igsid: "ig_9",
      value: 19.995,
      currency: "GBP",
    });
  });

  it("uses the caller's own sale id when given", async () => {
    await buy({ ...body, external_id: "order_77" });
    expect(m.recordConversion.mock.calls[0][1].external_id).toBe("order_77");
  });

  it("still records the sale when the account has no Conversions API set up", async () => {
    for (const missing of [{ capiDatasetId: null }, { capiAccessToken: null }]) {
      m.findFirst.mockResolvedValue({ ...account, ...missing });
      expect(await buy(body)).toEqual({ status: 200, json: { success: true, data: { conversionsApi: "not_configured" } } });
    }
    expect(m.recordConversion).toHaveBeenCalledTimes(2);
    expect(m.sendCapiEvent).not.toHaveBeenCalled();
  });

  it("answers 502 when Meta refuses the event, after the sale is recorded", async () => {
    m.sendCapiEvent.mockRejectedValue(new Error("Invalid dataset"));
    expect(await buy(body)).toEqual({
      status: 502,
      json: { success: false, error: "conversions_api_failed", detail: "Invalid dataset" },
    });
    m.sendCapiEvent.mockRejectedValue("plain string");
    expect((await buy(body)).json.detail).toBe("plain string");
    expect(m.recordConversion).toHaveBeenCalledTimes(2);
  });
});
