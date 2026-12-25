import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: { log: [] as unknown[][], account: null as unknown, existing: [] as Array<{ postId: string }>, slug: 0, link: 0 },
}));

vi.mock("@/lib/db/client", () => ({
  prisma: {
    automation: {
      findMany: async (q: unknown) => (m.log.push(["findMany", q]), m.existing),
      create: async (q: unknown) => (m.log.push(["create", q]), {}),
    },
  },
}));
vi.mock("@/lib/instagram-accounts", () => ({
  getWorkspaceInstagramAccount: async (ws: string, id: string) => (m.log.push(["account", ws, id]), m.account),
  accountToActAs: async (ws: string, id: string | null = null) => (
    m.log.push(["account", ws, id]), m.account ? { account: m.account } : { account: null, error: "Instagram account not connected." }
  ),
}));
vi.mock("@/lib/auth", () => ({}));
vi.mock("@/lib/reports/share", () => ({ generateReportShareSlug: () => `share${++m.slug}` }));
vi.mock("@/lib/tracking/server", () => ({ generateTrackedLinkSlug: () => `link${++m.link}` }));

import { POST, importSchema } from "../lib/capabilities/handlers/automations-import";
import type { CapabilityContext } from "../lib/capabilities/core";

const ctx = (role = "ADMIN") => ({ workspaceId: "ws1", role }) as unknown as CapabilityContext;

beforeEach(() => {
  m.log = [];
  m.account = { id: "acc1" };
  m.existing = [{ postId: "taken" }];
  m.slug = 0;
  m.link = 0;
});

const creates = () => m.log.filter(([k]) => k === "create").map(([, q]) => q);

describe("automations.import", () => {
  it("is for owners and admins", async () => {
    expect(await POST(ctx("MEMBER"), {})).toMatchObject({
      status: 403, body: { success: false, error: "Only owners and admins can import campaigns" },
    });
    expect(m.log).toEqual([]);
  });

  it("refuses data outside the schema", async () => {
    for (const bad of [
      {},
      { instagramAccountId: "acc1", campaigns: [] },
      { instagramAccountId: "acc1", campaigns: [{ postId: "p", keywords: [], dmMessage: "x" }] },
      { instagramAccountId: "acc1", campaigns: [{ postId: "p", keywords: ["k"], dmMessage: "x".repeat(1001) }] },
      { instagramAccountId: "acc1", campaigns: Array.from({ length: 201 }, (_, i) => ({ postId: `p${i}`, keywords: ["k"], dmMessage: "x" })) },
    ]) {
      expect(await POST(ctx(), bad)).toMatchObject({ status: 400, body: { success: false, error: "Invalid import data" } });
    }
  });

  it("refuses an account outside the workspace", async () => {
    m.account = null;
    expect(await POST(ctx(), { instagramAccountId: "other", campaigns: [{ postId: "p", keywords: ["k"], dmMessage: "x" }] })).toMatchObject({
      status: 400, body: { success: false, error: "Instagram account not connected." },
    });
    expect(m.log).toEqual([["account", "ws1", "other"]]);
  });

  it("creates each new post's campaign and skips posts that already have one", async () => {
    const res = await POST(ctx("OWNER"), {
      instagramAccountId: "acc1",
      campaigns: [
        {
          postId: "p1",
          postUrl: "https://ig.test/p/1",
          keywords: ["LINK", "SHOP"],
          dmMessage: "here {link}",
          name: "  Launch  ",
          goal: "  Sell  ",
          publicReplyMessage: "  check DMs ",
          trackedUrl: "HTTPS://shop.test/x",
          wholeWordMatch: false,
          isActive: false,
        },
        { postId: "taken", keywords: ["A"], dmMessage: "x" },
        { postId: "p2", keywords: ["GUIDE"], dmMessage: "y", name: "   ", goal: "", publicReplyMessage: "   ", trackedUrl: "ftp://no" },
        { postId: "p2", keywords: ["AGAIN"], dmMessage: "z" },
        { postId: "p3", keywords: ["N"], dmMessage: "w", name: "n".repeat(100), postUrl: null },
      ],
    });
    expect(res).toEqual({
      kind: "json",
      status: 200,
      headers: undefined,
      body: {
        success: true,
        data: {
          created: [
            { name: "Launch", postId: "p1" },
            { name: "Imported: GUIDE", postId: "p2" },
            { name: "n".repeat(100), postId: "p3" },
          ],
          skipped: [
            { row: 2, reason: "a campaign already exists for this post" },
            { row: 4, reason: "a campaign already exists for this post" },
          ],
        },
      },
    });
    expect(m.log[1]).toEqual(["findMany", { where: { instagramAccountId: "acc1", deletedAt: null }, select: { postId: true } }]);
    expect(creates()).toMatchSnapshot();
  });

  it("exports the schema the capability validates with", () => {
    const parsed = importSchema.parse({ instagramAccountId: "a", campaigns: [{ postId: "p", keywords: ["k"], dmMessage: "x" }] });
    expect(parsed.campaigns[0]).toEqual({ postId: "p", keywords: ["k"], dmMessage: "x", wholeWordMatch: true, isActive: true });
  });

  it("keeps only web links as the post URL", async () => {
    await POST(ctx(), {
      instagramAccountId: "acc1",
      campaigns: ["javascript:alert(1)", "not a url", "", "http://ig.test/p/9"].map((postUrl, i) => ({
        postId: `q${i}`, keywords: ["K"], dmMessage: "x", postUrl,
      })),
    });
    expect(creates().map((q) => (q as { data: { postUrl: unknown } }).data.postUrl)).toEqual([null, null, null, "http://ig.test/p/9"]);
  });
});

