import { describe, it, expect, vi, beforeEach } from "vitest";
import { generateKeyPairSync, createVerify } from "node:crypto";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    contact: { findUnique: vi.fn(), upsert: vi.fn(async () => ({})), findMany: vi.fn() },
    workspace: { findUnique: vi.fn() },
    workspaceMember: { findFirst: vi.fn() },
    broadcast: { updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(async () => ({})) },
  },
}));
vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: (v: string) => v }));
const { mockSendDm } = vi.hoisted(() => ({ mockSendDm: vi.fn(async () => ({})) }));
vi.mock("@/lib/meta/client", () => ({ sendDirectMessage: mockSendDm, sendAttachment: vi.fn(async () => ({})) }));

import { meetsCondition, fillPlaceholders, prepareForContact } from "../lib/flow-steps";
import { parseDraft, draftCampaign } from "../lib/campaign-draft";
import { pushToHubspot, sendCapiEvent, appendToSheet } from "../lib/integrations";
import { sendBroadcast } from "../lib/broadcast-send";
import { assignContact } from "../lib/contacts";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});

const base = {
  id: "a1",
  name: "Fridge",
  workspaceId: "w1",
  instagramAccountId: "acc1",
  dmMessage: "Hi {field.code} from {bot.brand}",
  trackedLinks: [{ slug: "x" }],
  dmAttachments: [{ type: "file", url: "https://x/a.pdf" }],
};

describe("conditions, HTTP step, shared values", () => {
  it("checks tags and fields", () => {
    expect(meetsCondition(null, null)).toBe(true);
    expect(meetsCondition({ type: "tag", key: "VIP" }, { tags: ["vip"], fields: {} })).toBe(true);
    expect(meetsCondition({ type: "tag", key: "vip" }, null)).toBe(false);
    expect(meetsCondition({ type: "field", key: "city", value: "Leeds" }, { tags: [], fields: { city: "leeds" } })).toBe(true);
    expect(meetsCondition({ type: "field", key: "email" }, { tags: [], fields: {} })).toBe(false);
    // not: everyone except the people who match, a person we have never seen included
    expect(meetsCondition({ type: "tag", key: "got-guide", not: true }, { tags: ["got-guide"], fields: {} })).toBe(false);
    expect(meetsCondition({ type: "tag", key: "got-guide", not: true }, { tags: [], fields: {} })).toBe(true);
    expect(meetsCondition({ type: "tag", key: "got-guide", not: true }, null)).toBe(true);
    expect(fillPlaceholders("{field.a}-{bot.b}-{field.none}", { a: "1" }, { b: "2" })).toBe("1-2-");
  });

  it("sends the else message without links or files when the condition fails", async () => {
    mockPrisma.contact.findUnique.mockResolvedValue({ tags: [], fields: {}, username: "sam" });
    mockPrisma.workspace.findUnique.mockResolvedValue({ botFields: {} });
    const out = await prepareForContact({ ...base, condition: { type: "tag", key: "vip" }, conditionElseMessage: "VIPs only, sorry" }, "u1");
    expect(out).toMatchObject({ dmMessage: "VIPs only, sorry", trackedLinks: [], dmAttachments: [] });
    expect(await prepareForContact({ ...base, condition: { type: "tag", key: "vip" } }, "u1")).toBeNull();
  });

  it("asks the outside system, saves its value and fills the DM", async () => {
    mockPrisma.contact.findUnique.mockResolvedValue({ tags: ["vip"], fields: {}, username: "sam" });
    mockPrisma.workspace.findUnique.mockResolvedValue({ botFields: { brand: "Margin" } });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ value: "SAVE20" }), { status: 200 }));
    const out = await prepareForContact({ ...base, httpStepUrl: "https://shop.test/code", httpStepField: "code" }, "u1");
    expect(out?.dmMessage).toBe("Hi SAVE20 from Margin");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ contactId: "u1", username: "sam", tags: ["vip"] });
    expect(mockPrisma.contact.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { fields: { code: "SAVE20" } } }));
  });

  it("leaves a campaign without steps alone, with no database reads", async () => {
    const plain = { ...base, dmMessage: "Here you go" };
    // Same campaign back; only its links gain this person's slip.
    expect(await prepareForContact(plain, "u1")).toMatchObject({ id: plain.id, dmMessage: "Here you go" });
    expect(mockPrisma.contact.findUnique).not.toHaveBeenCalled();
  });
});

describe("campaign assistant", () => {
  const description = "Comment FRIDGE to get the sheet at https://x.test/sheet";
  it("keeps a valid draft and drops a link it was not given", () => {
    const raw = 'Sure! {"name":"Fridge sheet","keywords":["fridge"],"dmMessage":"Here it is: {link}","trackedUrl":"https://evil.test"}';
    expect(parseDraft(raw, description)).toMatchObject({ keywords: ["FRIDGE"], trackedUrl: "" });
    expect(parseDraft("not json", description)).toBeNull();
  });
  it("drafts through the model and returns editor fields", async () => {
    const call = vi.fn(async () => '{"name":"Fridge","keywords":["FRIDGE"],"dmMessage":"Here: {link}","trackedUrl":"https://x.test/sheet"}');
    expect(await draftCampaign(description, call)).toMatchObject({ name: "Fridge", trackedUrl: "https://x.test/sheet" });
  });
});

describe("CRM and Conversions API pushes", () => {
  const lead = { workspaceId: "w1", instagramAccountRowId: "acc1", instagramUserId: "ig1", igsid: "u1", username: "sam", kind: "email", value: "s@x.test", campaignName: "Fridge" };

  it("creates a HubSpot contact and treats a duplicate as done", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 409 }));
    await pushToHubspot("pat", lead);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.hubapi.com/crm/v3/objects/contacts");
    expect(JSON.parse(init.body).properties).toMatchObject({ email: "s@x.test", firstname: "@sam" });
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    await expect(pushToHubspot("pat", lead)).rejects.toThrow("HubSpot 401");
  });

  it("sends a business-messaging Purchase event", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await sendCapiEvent("123456", "tok", { name: "Purchase", instagramUserId: "ig1", igsid: "u1", value: 12, currency: "GBP" });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body).data[0];
    expect(body).toMatchObject({
      event_name: "Purchase",
      action_source: "business_messaging",
      messaging_channel: "instagram",
      user_data: { instagram_business_account_id: "ig1", ig_sid: "u1" },
      custom_data: { value: 12, currency: "GBP" },
    });
  });

  it("signs a service-account JWT and appends the row to the sheet", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const key = JSON.stringify({ client_email: "bot@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "g-token" }), { status: 200 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    await appendToSheet(key, "sheet_1234567890abcdefghij", ["a", "b"]);
    const assertion = new URLSearchParams(fetchMock.mock.calls[0][1].body.toString()).get("assertion")!;
    const [h, p, sig] = assertion.split(".");
    expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
    expect(fetchMock.mock.calls[1][0]).toContain("/spreadsheets/sheet_1234567890abcdefghij/values/A1:append?valueInputOption=RAW");
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer g-token");
  });
});

describe("scheduled broadcasts and inbox assignment", () => {
  it("sends a due broadcast once, only to people still in the window", async () => {
    mockPrisma.broadcast.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    mockPrisma.broadcast.findUnique.mockResolvedValue({
      id: "b1", message: "Hi", tag: null, attachments: [],
      instagramAccount: { id: "acc1", instagramId: "ig1", accessToken: "tok" },
    });
    mockPrisma.contact.findMany.mockResolvedValue([
      { igsid: "in", lastInboundAt: new Date(Date.now() - 3600_000), automationPaused: false, tags: [] },
      { igsid: "out", lastInboundAt: new Date(Date.now() - 30 * 3600_000), automationPaused: false, tags: [] },
    ]);
    expect(await sendBroadcast("b1")).toEqual({ sent: 1, failed: 0, skipped: 1 });
    expect(mockSendDm).toHaveBeenCalledTimes(1);
    expect(await sendBroadcast("b1")).toBeNull();
  });

  it("assigns only to members of the workspace", async () => {
    mockPrisma.workspaceMember.findFirst.mockResolvedValueOnce(null);
    expect(await assignContact("w1", "acc1", "u1", "stranger")).toBeNull();
    mockPrisma.workspaceMember.findFirst.mockResolvedValueOnce({ id: "m1" });
    mockPrisma.contact.upsert.mockResolvedValueOnce({ assignedToUserId: "user1" });
    expect(await assignContact("w1", "acc1", "u1", "user1")).toEqual({ assignedToUserId: "user1" });
  });
});

import { postFits } from "../lib/queue/dm-worker";
describe("keywords armed ahead of their post", () => {
  const audit = { postsAfter: new Date("2026-12-01T00:00:00Z"), captionMustHaveKeyword: true, keywords: ["AUDIT"] };
  it("fires only on a newer post whose caption carries the word", () => {
    expect(postFits(audit, { caption: "Comment AUDIT for the sheet", timestamp: "2026-12-02T15:00:00+0000" })).toBe(true);
    expect(postFits(audit, { caption: "Comment AUDIT for the sheet", timestamp: "2026-11-20T15:00:00+0000" })).toBe(false);
    expect(postFits(audit, { caption: "an auditorium story", timestamp: "2026-12-02T15:00:00+0000" })).toBe(false);
    expect(postFits(audit, { caption: "", timestamp: "" })).toBe(false);
    expect(postFits({ keywords: ["FRIDGE"] }, { caption: "", timestamp: "" })).toBe(true);
  });
});
