/**
 * The campaigns capability handler: list, create, update, delete, and the
 * input schemas the app route, /api/v1 and /mcp all validate against.
 *
 * Prisma and the spine are mocked; the mapping from validated input to the
 * Prisma write is pinned exactly, because the worker reads those columns.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, totalsBy, variantResults, slugs } = vi.hoisted(() => {
  const fn = () => vi.fn();
  return {
    db: {
      automation: { findMany: fn(), findFirst: fn(), create: fn(), update: fn() },
      workspace: { findUnique: fn() },
      instagramAccount: { findFirst: fn(), findMany: fn() },
      dmLog: { groupBy: fn() },
      trackedLink: { findFirst: fn(), findMany: fn(), create: fn(), update: fn(), delete: fn() },
    },
    totalsBy: vi.fn(),
    variantResults: vi.fn(),
    slugs: { link: 0, report: 0 },
  };
});

vi.mock("@/lib/db/client", () => ({ prisma: db }));
vi.mock("@/lib/spine/read", () => ({ totalsBy }));
vi.mock("@/lib/spine/ab", async (orig) => ({ ...(await orig<typeof import("@/lib/spine/ab")>()), variantResults }));
vi.mock("@/lib/auth", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ ensureWorkspaceForUser: vi.fn() }));
vi.mock("@/lib/tracking/server", () => ({ generateTrackedLinkSlug: () => `link${++slugs.link}` }));
vi.mock("@/lib/reports/share", async (orig) => ({
  ...(await orig<typeof import("@/lib/reports/share")>()),
  generateReportShareSlug: () => `rep${++slugs.report}`,
}));

import { z } from "zod";
import { Prisma } from "@/app/generated/prisma/client";
import type { CapabilityContext } from "@/lib/capabilities/core";
import {
  DELETE,
  GET,
  PATCH,
  POST,
  createAutomationSchema,
  updateAutomationSchema,
} from "@/lib/capabilities/handlers/automations";

const owner = { workspaceId: "ws_1", role: "OWNER", actor: { kind: "person" } } as unknown as CapabilityContext;
const member = { ...owner, role: "MEMBER" } as CapabilityContext;

const base = { name: "Guide", dmMessage: "Here it is", matchAnyPost: true, matchAnyWord: true };

function resetAll() {
  for (const model of Object.values(db)) for (const f of Object.values(model)) f.mockReset();
  totalsBy.mockReset();
  variantResults.mockReset().mockResolvedValue(new Map());
  slugs.link = 0;
  slugs.report = 0;
}

beforeEach(resetAll);

// ---------------------------------------------------------------------------
describe("createAutomationSchema", () => {
  const ok = (v: object) => createAutomationSchema.safeParse(v).success;
  const issue = (v: object) => {
    const r = createAutomationSchema.safeParse(v);
    return r.success ? null : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  };

  it("fills defaults", () => {
    const r = createAutomationSchema.parse({ ...base });
    expect(r).toMatchObject({
      pendingNextReel: false,
      keywords: [],
      dmTriggerEnabled: false,
      storyReplyTriggerEnabled: false,
      storyMentionTriggerEnabled: false,
      openingDmEnabled: false,
      requireFollow: false,
      followUpEnabled: false,
      followUpDelayMinutes: 0,
      publicReplyEnabled: false,
      publicReplyMessages: [],
      isActive: true,
      wholeWordMatch: true,
      followUpSteps: [],
      followUpStopOnReply: true,
      quickReplies: [],
      leadCaptureEnabled: false,
      leadCaptureType: "email",
      smartRepliesEnabled: false,
      smartApprovalFirstN: 10,
      dmAttachments: [],
      openingDmAttachments: [],
      followUpAttachments: [],
    });
    // Parity fields carry no defaults.
    expect(r.liveCommentsEnabled).toBeUndefined();
    expect(r.adIds).toBeUndefined();
  });

  it("needs a post target", () => {
    expect(issue({ name: "a", dmMessage: "b", matchAnyWord: true })).toEqual([
      "postId: Choose which post(s) trigger the campaign",
    ]);
    for (const target of [
      { postId: "p1" },
      { pendingNextReel: true },
      { liveCommentsEnabled: true },
      { refKey: "promo_1" },
      { adTriggerEnabled: true },
    ]) {
      expect(ok({ name: "a", dmMessage: "b", matchAnyWord: true, ...target })).toBe(true);
    }
    expect(ok({ name: "a", dmMessage: "b", matchAnyWord: true, refKey: "" })).toBe(false);
  });

  it("needs keywords or any word", () => {
    expect(issue({ name: "a", dmMessage: "b", matchAnyPost: true })).toEqual([
      "keywords: Add at least one keyword, or match any word",
    ]);
    expect(ok({ name: "a", dmMessage: "b", matchAnyPost: true, keywords: ["x"] })).toBe(true);
  });

  it("needs an opening DM message and button when enabled", () => {
    expect(issue({ ...base, openingDmEnabled: true, openingDmMessage: "hi", openingDmButtonLabel: "  " })).toEqual([
      "openingDmMessage: Opening DM needs a message and a button label",
    ]);
    expect(ok({ ...base, openingDmEnabled: true, openingDmMessage: "hi", openingDmButtonLabel: "Go" })).toBe(true);
  });

  it("keeps the whole follow-up sequence inside 23.5 hours", () => {
    const steps = (n: number) => Array.from({ length: n }, () => ({ delayMinutes: 300, message: "m" }));
    expect(ok({ ...base, followUpDelayMinutes: 210, followUpSteps: steps(4) })).toBe(true); // 210 + 1200 = 1410
    expect(issue({ ...base, followUpDelayMinutes: 211, followUpSteps: steps(4) })).toEqual([
      "followUpSteps: All follow-ups together must go out within 23½ hours, to stay inside Instagram's 24-hour window",
    ]);
    expect(ok({ ...base, followUpSteps: steps(6) })).toBe(false);
  });

  it("validates field formats", () => {
    expect(ok({ ...base, refKey: "bad key" })).toBe(false);
    expect(ok({ ...base, adIds: ["1234"] })).toBe(false);
    expect(ok({ ...base, adIds: ["12345"] })).toBe(true);
    expect(ok({ ...base, httpStepUrl: "http://x.com" })).toBe(false);
    expect(ok({ ...base, httpStepUrl: "https://x.com" })).toBe(true);
    expect(ok({ ...base, httpStepUrl: "" })).toBe(true);
    expect(ok({ ...base, utmCampaign: "spring sale" })).toBe(false);
    expect(ok({ ...base, utmCampaign: "spring.sale-1" })).toBe(true);
    expect(ok({ ...base, httpStepField: "a b" })).toBe(false);
    expect(ok({ ...base, dmMessageVariants: ["a", "b", "c", "d", "e"] })).toBe(false);
    expect(ok({ ...base, dmCards: [{ title: "" }] })).toBe(false);
    expect(ok({ ...base, dmCards: [{ title: "T", imageUrl: "", url: "https://x.com" }] })).toBe(true);
    expect(ok({ ...base, quickReplies: [{ title: "x".repeat(21), reply: "r" }] })).toBe(false);
    expect(ok({ ...base, leadCaptureType: "address" })).toBe(false);
    expect(ok({ ...base, trackedDestinationUrl: "not a url" })).toBe(false);
    expect(ok({ ...base, condition: { type: "tag", key: "vip" } })).toBe(true);
    expect(ok({ ...base, condition: { type: "tag", key: "vip", not: true } })).toBe(true);
    expect(ok({ ...base, condition: { type: "other", key: "vip" } })).toBe(false);
    expect(ok({ ...base, keywords: Array(11).fill("k") })).toBe(false);
    expect(ok({ ...base, followUpDelayMinutes: 1441 })).toBe(false);
    expect(createAutomationSchema.parse({ ...base, freeUntil: "2027-01-01T00:00:00Z" }).freeUntil).toEqual(
      new Date("2027-01-01T00:00:00Z")
    );
  });
});

describe("updateAutomationSchema", () => {
  it("has no defaults and no cross-field checks", () => {
    expect(updateAutomationSchema.parse({})).toEqual({});
    expect(updateAutomationSchema.parse({ openingDmEnabled: true, keywords: [] })).toEqual({
      openingDmEnabled: true,
      keywords: [],
    });
  });

  it("accepts reportShareEnabled, which create does not know", () => {
    expect(updateAutomationSchema.parse({ reportShareEnabled: true })).toEqual({ reportShareEnabled: true });
    expect(createAutomationSchema.parse({ ...base, reportShareEnabled: true })).not.toHaveProperty("reportShareEnabled");
  });

  it("validates the same field formats", () => {
    expect(updateAutomationSchema.safeParse({ dmMessage: "" }).success).toBe(false);
    expect(updateAutomationSchema.safeParse({ adIds: ["1"] }).success).toBe(false);
    expect(updateAutomationSchema.safeParse({ followUpSteps: [{ delayMinutes: 2000, message: "m" }] }).success).toBe(false);
  });
});

describe("tool contract", () => {
  it("publishes the same input JSON schemas to /api/v1 and /mcp", async () => {
    const { automationCapabilities } = await import("@/lib/capabilities/defs/automations");
    for (const name of ["automations.create", "automations.update"]) {
      const cap = automationCapabilities.find((c) => c.name === name)!;
      expect(z.toJSONSchema(cap.input, { io: "input", unrepresentable: "any" })).toMatchSnapshot(name);
    }
  });
});

// ---------------------------------------------------------------------------
describe("GET (list)", () => {
  const row = (id: string, extra: object = {}) => ({
    id,
    name: id,
    keywords: [],
    reportShareSlug: `slug_${id}`,
    trackedLinks: [],
    ...extra,
  });

  function stub(rows: object[], totals = new Map(), keywordRows: object[] = [], variantRows: object[] = []) {
    db.automation.findMany.mockResolvedValue(rows);
    totalsBy.mockResolvedValue(totals);
    db.dmLog.groupBy.mockImplementation(async (args: { by: string[] }) =>
      args.by.includes("variant") ? variantRows : keywordRows
    );
  }

  it("queries the workspace's live campaigns, newest first, with the account filter", async () => {
    stub([]);
    await GET(owner, { instagramAccountId: "acc_1" });
    expect(db.automation.findMany).toHaveBeenCalledWith({
      where: { workspaceId: "ws_1", deletedAt: null, instagramAccountId: "acc_1" },
      include: {
        instagramAccount: { select: { username: true, instagramId: true } },
        _count: { select: { dmLogs: true } },
        trackedLinks: {
          select: { id: true, slug: true, label: true, destinationUrl: true, _count: { select: { clicks: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(totalsBy).toHaveBeenCalledWith("automationId", { workspaceId: "ws_1" });
    expect(db.dmLog.groupBy).toHaveBeenCalledWith({
      by: ["automationId", "matchedKeyword"],
      where: { workspaceId: "ws_1", matchedKeyword: { not: null } },
      _count: { _all: true },
    });
    expect(db.dmLog.groupBy).toHaveBeenCalledWith({
      by: ["automationId", "variant"],
      where: { workspaceId: "ws_1", status: "SENT", variant: { not: null } },
      _count: { _all: true },
    });
  });

  it.each([{}, { instagramAccountId: "all" }, { instagramAccountId: "" }])("%o lists every account", async (input) => {
    stub([]);
    await GET(owner, input);
    expect(db.automation.findMany.mock.calls[0][0].where).toEqual({ workspaceId: "ws_1", deletedAt: null });
  });

  it("is never cached and returns success", async () => {
    stub([]);
    const res = await GET(owner, {});
    expect(res).toEqual({ kind: "json", status: 200, body: { success: true, data: [] }, headers: { "Cache-Control": "no-store" } });
  });

  it("gives a campaign without a report slug one, and saves it", async () => {
    stub([row("a", { reportShareSlug: null })]);
    db.automation.update.mockResolvedValue({ reportShareSlug: "fresh" });
    const res = await GET(owner, {});
    expect(db.automation.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: { reportShareSlug: "rep1" },
      select: { reportShareSlug: true },
    });
    const data = (res.body as { data: Array<{ reportShareSlug: string; reportUrl: string }> }).data[0];
    expect(data.reportShareSlug).toBe("fresh");
    expect(data.reportUrl).toMatch(/\/r\/fresh$|fresh/);
  });

  it("adds tracked URLs, report URL and analytics from the spine", async () => {
    stub(
      [
        row("a", { trackedLinks: [{ id: "l1", slug: "s1", label: "L", destinationUrl: "https://x", _count: { clicks: 3 } }] }),
        row("b"),
      ],
      new Map([
        ["a", { sent: 10, failed: 1, skipped: 2, clicks: 4, matched: 15, extra: 9 }],
        ["ghost", { sent: 99, failed: 0, skipped: 0, clicks: 0, matched: 0 }],
      ]),
      [
        { automationId: "a", matchedKeyword: "b", _count: { _all: 2 } },
        { automationId: "a", matchedKeyword: "a", _count: { _all: 2 } },
        { automationId: "a", matchedKeyword: "c", _count: { _all: 5 } },
        { automationId: "a", matchedKeyword: "d", _count: { _all: 1 } },
        { automationId: "b", matchedKeyword: "z", _count: { _all: 7 } },
      ],
      [
        { automationId: "a", variant: 2, _count: { _all: 4 } },
        { automationId: "a", variant: 0, _count: { _all: 6 } },
        { automationId: "b", variant: 1, _count: { _all: 1 } },
      ]
    );
    variantResults.mockResolvedValue(
      new Map([
        [
          "a",
          [
            { variant: 0, people: 200, clicked: 40 },
            { variant: 2, people: 200, clicked: 80 },
          ],
        ],
      ])
    );
    const res = await GET(owner, {});
    const [a, b] = (res.body as { data: Array<Record<string, unknown>> }).data;
    expect(a.trackedLinks).toEqual([
      { id: "l1", slug: "s1", label: "L", destinationUrl: "https://x", _count: { clicks: 3 }, trackedUrl: expect.stringMatching(/s1$/) },
    ]);
    expect(a.reportUrl).toEqual(expect.stringContaining("slug_a"));
    expect(a.analytics).toEqual({
      sent: 10,
      skipped: 2,
      failed: 1,
      clicks: 4,
      topKeywords: [
        { keyword: "c", count: 5 },
        { keyword: "a", count: 2 },
        { keyword: "b", count: 2 },
      ],
      runs: 15,
      ctr: 40,
      variants: [
        { variant: 0, sent: 6, people: 200, clicked: 40 },
        { variant: 2, sent: 4, people: 200, clicked: 80 },
      ],
      abWinner: { variant: 2, rate: 0.4, runnerUpRate: 0.2, lift: 1 },
    });
    expect(b.analytics).toEqual({
      sent: 0,
      skipped: 0,
      failed: 0,
      clicks: 0,
      topKeywords: [{ keyword: "z", count: 7 }],
      runs: 0,
      ctr: 0,
      variants: [{ variant: 1, sent: 1, people: 0, clicked: 0 }],
      abWinner: null,
    });
    expect(Object.keys(a)).toEqual(["id", "name", "keywords", "reportShareSlug", "trackedLinks", "reportUrl", "analytics"]);
  });
});

describe("GET (list) A/B verdict", () => {
  beforeEach(resetAll);

  it("still lists every campaign when the A/B read fails", async () => {
    db.automation.findMany.mockResolvedValue([{ id: "a", name: "A", keywords: [], reportShareSlug: "slug_a", trackedLinks: [] }]);
    db.dmLog.groupBy.mockResolvedValue([]);
    totalsBy.mockResolvedValue(new Map());
    variantResults.mockRejectedValue(new Error("db down"));
    const res = await GET(owner, {});
    const [a] = (res.body as { data: Array<{ analytics: { abWinner: unknown; variants: unknown[] } }> }).data;
    expect(a.analytics.abWinner).toBeNull();
    expect(a.analytics.variants).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe("POST (create)", () => {
  const account = { id: "acc_1", instagramId: "ig_1" };

  function stub(opts: { workspace?: object | null; account?: object | null } = {}) {
    db.workspace.findUnique.mockResolvedValue(opts.workspace === undefined ? { id: "ws_1" } : opts.workspace);
    db.instagramAccount.findFirst.mockResolvedValue(opts.account === undefined ? account : opts.account);
    db.instagramAccount.findMany.mockResolvedValue(opts.account === null ? [] : [account]);
    db.automation.create.mockImplementation(async (args: { data: object }) => ({ id: "new", ...args.data }));
  }
  // Prisma treats an undefined field as absent, so the pins ignore the difference.
  const createData = () =>
    Object.fromEntries(Object.entries(db.automation.create.mock.calls[0][0].data).filter(([, v]) => v !== undefined));

  it("refuses non-managers", async () => {
    const res = await POST(member, base);
    expect(res).toEqual({
      kind: "json",
      status: 403,
      body: { success: false, error: "Only owners and admins can create campaigns" },
      headers: undefined,
    });
    expect(db.automation.create).not.toHaveBeenCalled();
  });

  it("rejects invalid input with flattened details", async () => {
    const res = await POST(owner, { name: "" });
    expect(res.status).toBe(400);
    const body = res.body as { success: boolean; error: string; details: { fieldErrors: Record<string, string[]> } };
    expect(body.success).toBe(false);
    expect(body.error).toBe("Invalid input");
    expect(Object.keys(body.details.fieldErrors).sort()).toEqual(["dmMessage", "name"]);
  });

  it("refuses send hours out of range or in a zone that does not exist", async () => {
    const res = await POST(owner, { ...base, sendHoursStart: 24, sendHoursEnd: 0, sendHoursTz: "Mars/Olympus" });
    expect(res.status).toBe(400);
    const { fieldErrors } = (res.body as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(Object.keys(fieldErrors).sort()).toEqual(["sendHoursEnd", "sendHoursStart", "sendHoursTz"]);
    expect(fieldErrors.sendHoursTz).toEqual(["Not a time zone, use a name like Europe/London"]);
  });

  it("404s a missing workspace and 400s a workspace without Instagram", async () => {
    stub({ workspace: null });
    expect((await POST(owner, base)).status).toBe(404);
    expect((await POST(owner, base)).body).toEqual({ success: false, error: "Workspace not found" });
    resetAll();
    stub({ account: null });
    const res = await POST(owner, base);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: "Instagram account not connected." });
  });

  it("uses the requested account, scoped to the workspace", async () => {
    stub();
    await POST(owner, { ...base, instagramAccountId: "acc_9" });
    expect(db.instagramAccount.findFirst).toHaveBeenCalledWith({ where: { id: "acc_9", workspaceId: "ws_1" } });
    expect(db.workspace.findUnique).toHaveBeenCalledWith({ where: { id: "ws_1" }, select: { id: true } });
  });

  it.each([undefined, "all", null])("takes the only account for %s, and refuses to guess between two", async (instagramAccountId) => {
    stub();
    expect((await POST(owner, { ...base, instagramAccountId })).status).toBe(201);
    db.automation.create.mockClear();
    db.instagramAccount.findMany.mockResolvedValue([account, { ...account, id: "acc_2" }]);
    const refused = await POST(owner, { ...base, instagramAccountId });
    expect(refused).toMatchObject({ status: 400, body: { error: "Choose the Instagram account this goes out from. More than one is connected here." } });
    expect(db.automation.create).not.toHaveBeenCalled();
  });

  it("maps a minimal campaign", async () => {
    stub();
    const res = await POST(owner, base);
    expect(res.status).toBe(201);
    expect((res.body as { success: boolean }).success).toBe(true);
    expect(db.automation.create.mock.calls[0][0].include).toEqual({ trackedLinks: true });
    expect(createData()).toMatchSnapshot();
  });

  it("maps every field when everything is switched on", async () => {
    stub();
    await POST(owner, {
      name: "Full",
      goal: "Leads",
      postId: "p1",
      postUrl: "https://instagram.com/p/1",
      keywords: ["guide", "free"],
      dmTriggerEnabled: true,
      storyReplyTriggerEnabled: true,
      storyMentionTriggerEnabled: true,
      dmMessage: "Here",
      openingDmEnabled: true,
      openingDmMessage: "Tap below",
      openingDmButtonLabel: "Send it",
      openingDmAttachments: [{ type: "image", url: "https://x.com/o.png" }],
      linkButtonLabel: "Open",
      requireFollow: true,
      followPromptMessage: "Follow first",
      followPromptButtonLabel: "Done",
      followUpEnabled: true,
      followUpMessage: "Still there?",
      followUpDelayMinutes: 60,
      followUpSteps: [{ delayMinutes: 30, message: "One more" }],
      followUpStopOnReply: false,
      followUpAttachments: [{ type: "file", url: "https://x.com/f.pdf", name: "f.pdf" }],
      publicReplyEnabled: true,
      publicReplyMessages: [" Sent! ", "", "Check DMs"],
      publicReplyMessage: "ignored",
      trackedDestinationUrl: "https://dest.com/a",
      secondaryDestinationUrl: "https://dest.com/b",
      secondaryButtonLabel: "  Shop ",
      isActive: false,
      wholeWordMatch: false,
      quickReplyQuestion: "  Which?  ",
      quickReplies: [{ title: "A", reply: "You chose A", campaignId: "c2" }],
      leadCaptureEnabled: true,
      leadCaptureType: "phone",
      leadCapturePrompt: "  Number?  ",
      smartRepliesEnabled: true,
      smartResourceDescription: "  A guide  ",
      smartApprovalFirstN: 3,
      dmAttachments: [{ type: "video", url: "https://x.com/v.mp4" }],
      attachmentButtonLabel: "  View  ",
      rewindPending: true,
      sendHoursStart: 9,
      sendHoursEnd: 21,
      sendHoursTz: "Europe/London",
      liveCommentsEnabled: true,
      refKey: "promo_1",
      adTriggerEnabled: true,
      adIds: ["123456"],
      addTags: ["VIP", "Lead"],
      removeTags: ["Cold"],
      dmMessageVariants: [" B ", "  ", "C"],
      dmCards: [{ title: "Card", url: "https://x.com" }],
      condition: { type: "field", key: "city", value: "Paris" },
      conditionElseMessage: "  Not for you  ",
      freeUntil: "2027-01-01T00:00:00Z",
      freeClaimsCap: 100,
      paidDmMessage: "  Pay  ",
      utmCampaign: "spring",
      utmContent: "reel",
      httpStepUrl: "https://hook.example.com",
      httpStepField: "email",
      smartPublicReplyEnabled: true,
    });
    expect(createData()).toMatchSnapshot();
  });

  it("drops the post for any-post and next-reel triggers, and settings of switched-off features", async () => {
    stub();
    await POST(owner, {
      ...base,
      matchAnyPost: false,
      pendingNextReel: true,
      postId: "p1",
      postUrl: "https://instagram.com/p/1",
      keywords: ["kept?"],
      openingDmMessage: "x",
      openingDmButtonLabel: "y",
      openingDmAttachments: [{ type: "image", url: "https://x.com/o.png" }],
      followPromptMessage: "f",
      followPromptButtonLabel: "g",
      followUpMessage: "m",
      followUpDelayMinutes: 30,
      followUpSteps: [{ delayMinutes: 1, message: "s" }],
      followUpAttachments: [{ type: "image", url: "https://x.com/o.png" }],
      publicReplyMessage: "p",
      quickReplyQuestion: "   ",
      refKey: "",
      utmCampaign: "",
      httpStepUrl: "",
      secondaryButtonLabel: "unused",
    });
    expect(createData()).toMatchObject({
      postId: null,
      postUrl: null,
      keywords: [],
      openingDmMessage: null,
      openingDmButtonLabel: null,
      openingDmAttachments: [],
      followPromptMessage: null,
      followPromptButtonLabel: null,
      followUpMessage: null,
      followUpDelayMinutes: 0,
      followUpSteps: [],
      followUpAttachments: [],
      publicReplyMessages: [],
      publicReplyMessage: null,
      quickReplyQuestion: null,
      refKey: null,
      utmCampaign: null,
      httpStepUrl: null,
    });
    expect(createData()).not.toHaveProperty("trackedLinks");
    expect(createData()).not.toHaveProperty("condition");
  });

  it("uses the single public reply when no list is given", async () => {
    stub();
    await POST(owner, { ...base, publicReplyEnabled: true, publicReplyMessage: "  Sent  " });
    expect(createData()).toMatchObject({ publicReplyMessages: ["Sent"], publicReplyMessage: "Sent" });
    resetAll();
    stub();
    await POST(owner, { ...base, publicReplyEnabled: true, publicReplyMessage: "   " });
    // A blank single reply survives in the legacy field, though the list is empty.
    expect(createData()).toMatchObject({ publicReplyMessages: [], publicReplyMessage: "   " });
  });

  it("labels a second link without its own label", async () => {
    stub();
    await POST(owner, { ...base, secondaryDestinationUrl: "https://dest.com/b", secondaryButtonLabel: "  " });
    expect(createData().trackedLinks).toEqual({
      create: [{ workspaceId: "ws_1", slug: "link1", label: "Open link", destinationUrl: "https://dest.com/b" }],
    });
  });
});

// ---------------------------------------------------------------------------
describe("PATCH (update)", () => {
  const existing = { id: "a1", followUpDelayMinutes: 600, followUpSteps: [{ delayMinutes: 600 }] };

  function stub(found: object | null = existing) {
    db.automation.findFirst.mockResolvedValue(found);
    db.automation.update.mockImplementation(async (args: { data: object }) => ({ id: "a1", ...args.data }));
  }
  const updateData = () => db.automation.update.mock.calls[0][0].data;

  it("refuses non-managers, a missing id, bad input and an unknown campaign", async () => {
    expect(await PATCH(member, { id: "a1" })).toMatchObject({
      status: 403,
      body: { success: false, error: "Only owners and admins can update campaigns" },
    });
    expect(await PATCH(owner, {})).toMatchObject({ status: 400, body: { success: false, error: "Missing campaign ID" } });
    const bad = await PATCH(owner, { id: "a1", dmMessage: "" });
    expect(bad).toMatchObject({ status: 400, body: { success: false, error: "Invalid input" } });
    expect((bad.body as { details: { fieldErrors: object } }).details.fieldErrors).toHaveProperty("dmMessage");
    stub(null);
    expect(await PATCH(owner, { id: "a1", name: "x" })).toMatchObject({
      status: 404,
      body: { success: false, error: "Campaign not found" },
    });
    expect(db.automation.findFirst).toHaveBeenCalledWith({ where: { id: "a1", workspaceId: "ws_1", deletedAt: null } });
  });

  it("writes only the supplied fields, without the id", async () => {
    stub();
    const res = await PATCH(owner, { id: "a1", name: "Renamed", isActive: false });
    expect(db.automation.update).toHaveBeenCalledWith({ where: { id: "a1" }, data: { name: "Renamed", isActive: false } });
    expect(res).toMatchObject({ status: 200, body: { success: true, data: { id: "a1", name: "Renamed" } } });
    expect(db.trackedLink.findFirst).not.toHaveBeenCalled();
    expect(db.trackedLink.findMany).not.toHaveBeenCalled();
  });

  it("clears the settings of switched-off features and normalises values", async () => {
    stub({ ...existing, followUpSteps: [] });
    await PATCH(owner, {
      id: "a1",
      matchAnyWord: true,
      keywords: ["x"],
      openingDmEnabled: false,
      openingDmMessage: "x",
      requireFollow: false,
      followPromptMessage: "x",
      followUpEnabled: false,
      followUpMessage: "x",
      followUpDelayMinutes: 5,
      followUpSteps: [{ delayMinutes: 1, message: "s" }],
      matchAnyPost: true,
      postId: "p",
      postUrl: "https://x.com",
      refKey: "",
      httpStepUrl: "",
      paidDmMessage: "  pay ",
      utmCampaign: "",
      utmContent: "",
      addTags: ["VIP"],
      removeTags: ["Cold"],
      dmMessageVariants: [" a ", " "],
      publicReplyMessages: [" one ", "", "two"],
      condition: null,
      trackedDestinationUrl: null,
      secondaryDestinationUrl: null,
      secondaryButtonLabel: "ignored",
    });
    expect(updateData()).toEqual({
      matchAnyWord: true,
      keywords: [],
      openingDmEnabled: false,
      openingDmMessage: null,
      openingDmButtonLabel: null,
      requireFollow: false,
      followPromptMessage: null,
      followPromptButtonLabel: null,
      followUpEnabled: false,
      followUpMessage: null,
      followUpDelayMinutes: 0,
      followUpSteps: [],
      matchAnyPost: true,
      postId: null,
      postUrl: null,
      refKey: null,
      httpStepUrl: null,
      paidDmMessage: "pay",
      utmCampaign: null,
      utmContent: null,
      addTags: ["vip"],
      removeTags: ["cold"],
      dmMessageVariants: ["a"],
      publicReplyMessages: ["one", "two"],
      publicReplyMessage: "one",
      condition: Prisma.DbNull,
    });
    // Null link URLs leave the links alone, like undefined.
    expect(db.trackedLink.findFirst).not.toHaveBeenCalled();
    expect(db.trackedLink.findMany).not.toHaveBeenCalled();
  });

  it("leaves dependent fields alone when the switch is not being turned off", async () => {
    stub();
    await PATCH(owner, { id: "a1", matchAnyWord: false, keywords: ["k"], pendingNextReel: false, postId: "p", paidDmMessage: null });
    expect(updateData()).toEqual({ matchAnyWord: false, keywords: ["k"], pendingNextReel: false, postId: "p", paidDmMessage: null });
  });

  it("clears the post for a next-reel campaign and blank paid message to null", async () => {
    stub();
    await PATCH(owner, { id: "a1", pendingNextReel: true, paidDmMessage: "   " });
    expect(updateData()).toEqual({ pendingNextReel: true, postId: null, postUrl: null, paidDmMessage: null });
  });

  it("turning public replies off empties both fields, even when a list is sent", async () => {
    stub();
    await PATCH(owner, { id: "a1", publicReplyEnabled: false, publicReplyMessages: ["a"] });
    expect(updateData()).toEqual({ publicReplyEnabled: false, publicReplyMessages: [], publicReplyMessage: null });
  });

  it("an empty public reply list clears the single field too", async () => {
    stub();
    await PATCH(owner, { id: "a1", publicReplyMessages: [" "] });
    expect(updateData()).toEqual({ publicReplyMessages: [], publicReplyMessage: null });
  });

  it("stores a condition object as given", async () => {
    stub();
    await PATCH(owner, { id: "a1", condition: { type: "tag", key: "vip" } });
    expect(updateData()).toEqual({ condition: { type: "tag", key: "vip" } });
  });

  describe("follow-up window check against the stored campaign", () => {
    const tooLong =
      "All follow-ups together must go out within 23½ hours, to stay inside Instagram's 24-hour window";

    it("combines a new delay with the stored steps", async () => {
      stub(); // stored: 600 + 600
      expect(await PATCH(owner, { id: "a1", followUpDelayMinutes: 811 })).toMatchObject({
        status: 400,
        body: { success: false, error: tooLong },
      });
      expect(db.automation.update).not.toHaveBeenCalled();
      expect((await PATCH(owner, { id: "a1", followUpDelayMinutes: 810 })).status).toBe(200);
    });

    it("combines new steps with the stored delay", async () => {
      stub();
      expect((await PATCH(owner, { id: "a1", followUpSteps: [{ delayMinutes: 811, message: "m" }] })).status).toBe(400);
    });

    it("passes when follow-ups are switched off", async () => {
      stub({ ...existing, followUpDelayMinutes: 1440, followUpSteps: [{ delayMinutes: 1440 }] });
      expect((await PATCH(owner, { id: "a1", followUpEnabled: false })).status).toBe(200);
    });

    it("fails on an already-too-long stored sequence, whatever is changed", async () => {
      stub({ ...existing, followUpDelayMinutes: 1440, followUpSteps: [{ delayMinutes: 1 }] });
      expect((await PATCH(owner, { id: "a1", name: "x" })).status).toBe(400);
    });
  });

  describe("primary tracked link", () => {
    const link = { id: "l1" };
    it("creates one when none exists", async () => {
      stub();
      db.trackedLink.findFirst.mockResolvedValue(null);
      await PATCH(owner, { id: "a1", trackedDestinationUrl: "https://new.com" });
      expect(db.trackedLink.findFirst).toHaveBeenCalledWith({ where: { automationId: "a1" }, orderBy: { createdAt: "asc" } });
      expect(db.trackedLink.create).toHaveBeenCalledWith({
        data: { workspaceId: "ws_1", automationId: "a1", slug: "link1", label: "Primary campaign link", destinationUrl: "https://new.com" },
      });
      expect(updateData()).toEqual({});
    });
    it("updates the oldest link", async () => {
      stub();
      db.trackedLink.findFirst.mockResolvedValue(link);
      await PATCH(owner, { id: "a1", trackedDestinationUrl: "https://new.com" });
      expect(db.trackedLink.update).toHaveBeenCalledWith({ where: { id: "l1" }, data: { destinationUrl: "https://new.com" } });
    });
    it("deletes it on an empty string, and does nothing when there is none", async () => {
      stub();
      db.trackedLink.findFirst.mockResolvedValue(link);
      await PATCH(owner, { id: "a1", trackedDestinationUrl: "" });
      expect(db.trackedLink.delete).toHaveBeenCalledWith({ where: { id: "l1" } });
      db.trackedLink.delete.mockReset();
      db.trackedLink.findFirst.mockResolvedValue(null);
      await PATCH(owner, { id: "a1", trackedDestinationUrl: "" });
      expect(db.trackedLink.delete).not.toHaveBeenCalled();
      expect(db.trackedLink.create).not.toHaveBeenCalled();
    });
  });

  describe("second tracked link (always the second-oldest)", () => {
    it("creates one with its label, defaulting to Open link", async () => {
      stub();
      db.trackedLink.findMany.mockResolvedValue([{ id: "l1" }]);
      await PATCH(owner, { id: "a1", secondaryDestinationUrl: "https://b.com" });
      expect(db.trackedLink.findMany).toHaveBeenCalledWith({ where: { automationId: "a1" }, orderBy: { createdAt: "asc" } });
      expect(db.trackedLink.create).toHaveBeenCalledWith({
        data: { workspaceId: "ws_1", automationId: "a1", slug: "link1", label: "Open link", destinationUrl: "https://b.com" },
      });
      expect(updateData()).toEqual({});
    });
    it("updates url and label", async () => {
      stub();
      db.trackedLink.findMany.mockResolvedValue([{ id: "l1" }, { id: "l2" }]);
      await PATCH(owner, { id: "a1", secondaryDestinationUrl: "https://b.com", secondaryButtonLabel: " Shop " });
      expect(db.trackedLink.update).toHaveBeenCalledWith({
        where: { id: "l2" },
        data: { destinationUrl: "https://b.com", label: "Shop" },
      });
    });
    it("deletes it on an empty string; the first link is never touched", async () => {
      stub();
      db.trackedLink.findMany.mockResolvedValue([{ id: "l1" }, { id: "l2" }]);
      await PATCH(owner, { id: "a1", secondaryDestinationUrl: "" });
      expect(db.trackedLink.delete).toHaveBeenCalledWith({ where: { id: "l2" } });
      db.trackedLink.delete.mockReset();
      db.trackedLink.findMany.mockResolvedValue([{ id: "l1" }]);
      await PATCH(owner, { id: "a1", secondaryDestinationUrl: "" });
      expect(db.trackedLink.delete).not.toHaveBeenCalled();
    });
    it("a label alone changes nothing", async () => {
      stub();
      await PATCH(owner, { id: "a1", secondaryButtonLabel: "Shop" });
      expect(updateData()).toEqual({});
      expect(db.trackedLink.findMany).not.toHaveBeenCalled();
    });
    it("runs after the primary link when both change", async () => {
      stub();
      const order: string[] = [];
      db.trackedLink.findFirst.mockImplementation(async () => (order.push("primary"), null));
      db.trackedLink.findMany.mockImplementation(async () => (order.push("secondary"), []));
      db.automation.update.mockImplementation(async () => (order.push("campaign"), { id: "a1" }));
      await PATCH(owner, { id: "a1", trackedDestinationUrl: "https://a.com", secondaryDestinationUrl: "https://b.com" });
      expect(order).toEqual(["campaign", "primary", "secondary"]);
    });
  });
});

// ---------------------------------------------------------------------------
describe("DELETE", () => {
  it("refuses non-managers, a missing id and an unknown campaign", async () => {
    expect(await DELETE(member, { id: "a1" })).toMatchObject({
      status: 403,
      body: { success: false, error: "Only owners and admins can delete campaigns" },
    });
    expect(await DELETE(owner, {})).toMatchObject({ status: 400, body: { success: false, error: "Missing campaign ID" } });
    db.automation.findFirst.mockResolvedValue(null);
    expect(await DELETE(owner, { id: "a1" })).toMatchObject({ status: 404, body: { success: false, error: "Campaign not found" } });
    expect(db.automation.update).not.toHaveBeenCalled();
  });

  it("pauses and hides it, restorable for 30 days", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    try {
      db.automation.findFirst.mockResolvedValue({ id: "a1" });
      const res = await DELETE(owner, { id: "a1" });
      expect(db.automation.findFirst).toHaveBeenCalledWith({ where: { id: "a1", workspaceId: "ws_1", deletedAt: null } });
      expect(db.automation.update).toHaveBeenCalledWith({
        where: { id: "a1" },
        data: { deletedAt: new Date("2026-12-01T00:00:00Z"), isActive: false },
      });
      expect(res).toEqual({
        kind: "json",
        status: 200,
        body: { success: true, data: { deleted: true, id: "a1", restorable_until: "2026-12-31T00:00:00.000Z" } },
        headers: undefined,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
