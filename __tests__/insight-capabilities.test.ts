import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => ({
  holdCount: vi.fn(),
  automations: vi.fn(),
  identity: vi.fn(),
  events: vi.fn(),
  statsGet: vi.fn(),
  needsYou: vi.fn(),
  weekSentence: vi.fn(),
  funnelReport: vi.fn(),
  accountHealth: vi.fn(),
  journeyOf: vi.fn(),
  recordConversion: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    heldAction: { count: m.holdCount },
    automation: { findMany: m.automations },
    personIdentity: { findFirst: m.identity },
    journeyEvent: { findMany: m.events },
  },
}));
vi.mock("@/lib/capabilities/handlers/dashboard-stats", () => ({ GET: m.statsGet }));
vi.mock("@/lib/today", () => ({ needsYou: m.needsYou, weekSentence: m.weekSentence }));
vi.mock("@/lib/spine/funnel", async (real) => ({ ...(await real<object>()), funnelReport: m.funnelReport }));
vi.mock("@/lib/spine/health", () => ({ accountHealth: m.accountHealth }));
vi.mock("@/lib/spine/provenance", () => ({ journeyOf: m.journeyOf }));
vi.mock("@/lib/spine/conversions", async (real) => ({ ...(await real<object>()), recordConversion: m.recordConversion }));

import { json, type CapabilityContext } from "@/lib/capabilities/core";
import { insightCapabilities } from "@/lib/capabilities/defs/insights";

const NOW = new Date("2026-12-14T08:00:00Z");
const ctx = { workspaceId: "w1", actor: { kind: "person" } } as CapabilityContext;
const agentCtx = { workspaceId: "w1", actor: { kind: "agent", agent: "Claude" } } as CapabilityContext;
const cap = (name: string) => insightCapabilities.find((c) => c.name === name)!;
const call = (name: string, input: unknown, as = ctx) => cap(name).handler(as, cap(name).input.parse(input) as never);
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("insight capabilities", () => {
  it("keep every name, tool, description, scope, route, flag and input schema", () => {
    expect(
      insightCapabilities.map((c) => ({
        name: c.name,
        tool: c.tool,
        area: c.area,
        title: c.title,
        description: c.description,
        scope: c.scope,
        rest: c.rest,
        annotations: c.annotations,
        input: z.toJSONSchema(c.input, { io: "input", unrepresentable: "any" }),
      }))
    ).toMatchSnapshot();
    expect(cap("stats.get").handler).toBe(m.statsGet);
  });

  it("summarises the week, putting waiting agent proposals first", async () => {
    const today = { week: { comments: 3 }, activeAutomations: 2 };
    m.statsGet.mockResolvedValue(json({ success: true, data: today }));
    m.weekSentence.mockReturnValue("A quiet week.");
    m.needsYou.mockImplementation(() => [{ figure: "1", text: "account needs signing in", action: "Fix", href: "/settings" }]);
    m.holdCount.mockResolvedValue(2);
    expect((await call("summary.today", { instagramAccountId: "a1" })).body).toEqual({
      success: true,
      data: {
        sentence: "A quiet week.",
        week: { comments: 3 },
        needs_you: [
          { figure: "2", text: "agent proposals wait for a confirm.", action: "Review", href: "/settings/agents" },
          { figure: "1", text: "account needs signing in", action: "Fix", href: "/settings" },
        ],
        active_campaigns: 2,
      },
    });
    expect(m.statsGet).toHaveBeenCalledWith(ctx, { instagramAccountId: "a1" });
    expect(m.needsYou).toHaveBeenCalledWith(today);
    expect(m.holdCount).toHaveBeenCalledWith({ where: { workspaceId: "w1", status: "pending", expiresAt: { gt: NOW } } });
    m.holdCount.mockResolvedValue(1);
    expect((await call("summary.today", {})).body).toMatchObject({ data: { needs_you: [{ figure: "1", text: "agent proposal waits for a confirm." }, {}] } });
    m.holdCount.mockResolvedValue(0);
    expect((await call("summary.today", {})).body).toMatchObject({ data: { needs_you: [{ action: "Fix" }] } });
    const refused = json({ success: false }, { status: 401 });
    m.statsGet.mockResolvedValue(refused);
    expect(await call("summary.today", {})).toBe(refused);
  });

  it("lists every listening keyword with its last 30 days", async () => {
    m.automations.mockResolvedValue([
      { id: "a1", name: "Guide", keywords: ["GUIDE", "pdf"], isActive: true, matchAnyPost: false, postUrl: "https://www.instagram.com/p/C1/" },
      { id: "a2", name: "Any", keywords: ["Hello"], isActive: false, matchAnyPost: true, postUrl: null },
    ]);
    m.funnelReport.mockResolvedValue({ rows: [{ key: "guide", matched: 9, dms: 7 }, { key: "HELLO", matched: 1, dms: 0 }] });
    expect((await call("keywords.list", { instagramAccountId: "acct_1" })).body).toEqual({
      success: true,
      data: [
        { keyword: "GUIDE", campaign_id: "a1", campaign: "Guide", active: true, post: "https://www.instagram.com/p/C1/", comments_30d: 9, notes_sent_30d: 7 },
        { keyword: "pdf", campaign_id: "a1", campaign: "Guide", active: true, post: "https://www.instagram.com/p/C1/", comments_30d: 0, notes_sent_30d: 0 },
        { keyword: "Hello", campaign_id: "a2", campaign: "Any", active: false, post: "any post", comments_30d: 1, notes_sent_30d: 0 },
      ],
    });
    expect(m.automations).toHaveBeenCalledWith({
      where: { workspaceId: "w1", deletedAt: null, instagramAccountId: "acct_1" },
      select: { id: true, name: true, keywords: true, isActive: true, matchAnyPost: true, postUrl: true },
    });
    expect(m.funnelReport).toHaveBeenCalledWith({ workspaceId: "w1", by: "keyword", since: daysAgo(30), instagramAccountId: "acct_1" });
    await call("keywords.list", {});
    expect(m.automations.mock.calls[1][0].where).toEqual({ workspaceId: "w1", deletedAt: null });
  });

  it("reports the funnel by keyword over 30 days unless asked, every account for 'all'", async () => {
    m.funnelReport.mockResolvedValue({ rows: [] });
    expect((await call("funnel.get", {})).body).toEqual({ success: true, data: { rows: [] } });
    expect(m.funnelReport).toHaveBeenLastCalledWith({ workspaceId: "w1", by: "keyword", since: daysAgo(30), instagramAccountId: undefined });
    await call("funnel.get", { by: "post", days: "7", instagramAccountId: "all" });
    expect(m.funnelReport).toHaveBeenLastCalledWith({ workspaceId: "w1", by: "post", since: daysAgo(7), instagramAccountId: null });
    await call("funnel.get", { instagramAccountId: "acct_1" });
    expect(m.funnelReport.mock.calls.at(-1)![0].instagramAccountId).toBe("acct_1");
  });

  it("finds a person's journey by id or by any of their names", async () => {
    m.journeyOf.mockResolvedValue([{ type: "comment.matched" }]);
    expect((await call("journey.get", { person_id: "per_1" })).body).toEqual({ success: true, data: [{ type: "comment.matched" }] });
    expect(m.journeyOf).toHaveBeenCalledWith("w1", "per_1");
    expect(m.identity).not.toHaveBeenCalled();

    m.identity.mockResolvedValue({ personId: "per_2" });
    await call("journey.get", { username: "@Ann", contact_id: "ig_9", instagramAccountId: "acct_1" });
    expect(m.identity).toHaveBeenCalledWith({
      where: { workspaceId: "w1", OR: [{ kind: "igsid", value: "acct_1:ig_9" }, { kind: "username", value: "ann" }] },
      select: { personId: true },
    });
    expect(m.journeyOf).toHaveBeenLastCalledWith("w1", "per_2");

    await expect(call("journey.get", { contact_id: "ig_9" })).rejects.toMatchObject({
      code: "invalid_input",
      message: "Give person_id, username, email, or contact_id with instagramAccountId.",
    });
    m.identity.mockResolvedValue(null);
    await expect(call("journey.get", { email: "a@b.co" })).rejects.toMatchObject({
      code: "not_found",
      message: "Nobody by that name has commented, written or converted yet.",
    });
  });

  it("lists events newest first with each filter, every account for 'all'", async () => {
    m.events.mockResolvedValue([]);
    await call("events.list", { type: "dm.sent", campaign_id: "a1", post_id: "m1", instagramAccountId: "acct_1", limit: "5" });
    expect(m.events).toHaveBeenLastCalledWith({
      where: { workspaceId: "w1", type: "dm.sent", automationId: "a1", mediaId: "m1", instagramAccountId: "acct_1" },
      orderBy: { occurredAt: "desc" },
      take: 5,
    });
    await call("events.list", { instagramAccountId: "all" });
    expect(m.events).toHaveBeenLastCalledWith({ where: { workspaceId: "w1" }, orderBy: { occurredAt: "desc" }, take: 100 });
  });

  it("records a conversion as the owner, or as the agent by name", async () => {
    m.recordConversion.mockResolvedValue({ recorded: true });
    const input = { kind: "purchase", external_id: "o1", source: "shop" };
    expect((await call("conversions.record", input)).body).toEqual({ success: true, data: { recorded: true } });
    expect(m.recordConversion).toHaveBeenLastCalledWith("w1", input, "owner");
    await call("conversions.record", input, agentCtx);
    expect(m.recordConversion).toHaveBeenLastCalledWith("w1", input, "agent:Claude");
  });

  it("checks an account's connection, or says there is no such account", async () => {
    m.accountHealth.mockResolvedValue({ state: "proven" });
    expect((await call("accounts.health", { id: "acct_1" })).body).toEqual({ success: true, data: { state: "proven" } });
    expect(m.accountHealth).toHaveBeenCalledWith("w1", "acct_1");
    m.accountHealth.mockResolvedValue(null);
    await expect(call("accounts.health", { id: "x" })).rejects.toMatchObject({ code: "not_found", message: "No such account in this workspace." });
  });
});
