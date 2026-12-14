import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => {
  class PermissionError extends Error {}
  return {
    m: {
      PermissionError,
      account: null as null | { id: string; instagramId: string; username: string; accessToken: string },
      media: [] as Record<string, unknown>[],
      insights: {} as Record<string, unknown>,
      calls: [] as unknown[][],
      followers: 1234 as number | Error,
      history: [{ date: "2026-12-13", followers: 1230, delta: 4 }] as unknown,
      accounts: [{ id: "a1", username: "brand" }],
      failMedia: false,
    },
  };
});

vi.mock("@/lib/instagram-accounts", () => ({
  getWorkspaceInstagramAccount: vi.fn(async (workspaceId: string, id: string | null) => {
    m.calls.push(["account", workspaceId, id]);
    return m.account;
  }),
}));
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: (t: string) => `plain(${t})` }));
vi.mock("@/lib/meta/client", () => ({
  PermissionError: m.PermissionError,
  getAllUserMedia: vi.fn(async (token: string, max: number, igId: string) => {
    m.calls.push(["media", token, max, igId]);
    if (m.failMedia) throw new Error("graph down");
    return m.media.slice(0, max);
  }),
  getMediaInsights: vi.fn(async (token: string, id: string, metrics: string[]) => {
    m.calls.push(["insights", id, metrics.join(",")]);
    const r = m.insights[id];
    if (r instanceof Error) throw r;
    return r ?? {};
  }),
}));
vi.mock("@/lib/reports/follower-history", () => ({
  ensureFollowerHistory: vi.fn(async (acct: unknown, token: string) => {
    m.calls.push(["ensureFollowers", acct, token]);
    if (m.followers instanceof Error) throw m.followers;
    return m.followers;
  }),
  getFollowerHistory: vi.fn(async (id: string) => {
    m.calls.push(["history", id]);
    return m.history;
  }),
}));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    instagramAccount: {
      findMany: vi.fn(async (args: unknown) => {
        m.calls.push(["accounts", args]);
        return m.accounts;
      }),
    },
  },
}));

import { GET } from "../lib/capabilities/handlers/overview";

const ctx = { workspaceId: "ws1" } as Parameters<typeof GET>[0];

const media = (n: number, patch: Record<string, unknown> = {}) => ({
  id: `m${n}`,
  caption: `  Caption ${n}  `,
  media_type: "IMAGE",
  timestamp: `2026-12-0${(n % 9) + 1}T12:00:00Z`,
  permalink: `https://ig.test/p/${n}`,
  media_url: `https://cdn/${n}.jpg`,
  like_count: n,
  comments_count: 2 * n,
  ...patch,
});

beforeEach(() => {
  m.account = { id: "a1", instagramId: "ig1", username: "brand", accessToken: "enc" };
  m.media = [];
  m.insights = {};
  m.calls = [];
  m.followers = 1234;
  m.failMedia = false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("overview handler", () => {
  it("refuses without a connected account", async () => {
    m.account = null;
    expect(await GET(ctx, { instagramAccountId: "a9" })).toEqual({
      kind: "json",
      status: 400,
      body: { success: false, error: "Instagram account not connected. Please connect your account first." },
      headers: undefined,
    });
    expect(m.calls).toEqual([["account", "ws1", "a9"]]);
  });

  it("builds the overview: posts, totals, insights and followers", async () => {
    m.media = [
      media(1, { media_product_type: "REELS", media_type: "VIDEO", thumbnail_url: "https://cdn/t1.jpg", caption: "x".repeat(200) }),
      media(2, { like_count: undefined, comments_count: undefined, caption: undefined, permalink: undefined, media_url: undefined }),
      media(3, { media_type: "VIDEO" }),
    ];
    m.insights = { m1: { views: 100, reach: 80, saved: 3, shares: 2 }, m2: { reach: 10 }, m3: {} };
    const res = await GET(ctx, {});
    expect(res).toMatchSnapshot();
    expect(m.calls).toMatchSnapshot();
  });

  it("reads the range: all, a number, junk, zero and none", async () => {
    m.media = Array.from({ length: 3 }, (_, i) => media(i));
    const asked = async (count: unknown) => {
      m.calls = [];
      const res = (await GET(ctx, count === undefined ? {} : { count })) as { body: { data: { requestedCount: unknown } } };
      return [res.body.data.requestedCount, (m.calls.find((c) => c[0] === "media") as unknown[])[2]];
    };
    expect(await asked("all")).toEqual(["all", 500]);
    expect(await asked("25")).toEqual([25, 25]);
    expect(await asked("9999")).toEqual([9999, 500]);
    expect(await asked("0")).toEqual([1, 1]);
    expect(await asked("-4")).toEqual([1, 1]);
    expect(await asked("12abc")).toEqual([12, 12]);
    expect(await asked("abc")).toEqual([50, 50]);
    expect(await asked(undefined)).toEqual([50, 50]);
    expect(await asked("")).toEqual([50, 50]);
  });

  it("says it was capped when it hits the ceiling", async () => {
    m.media = Array.from({ length: 500 }, (_, i) => media(i));
    const res = (await GET(ctx, { count: "all" })) as { body: { data: { truncated: boolean; totals: { posts: number } } } };
    expect(res.body.data.truncated).toBe(true);
    expect(res.body.data.totals.posts).toBe(500);
    expect(m.calls.filter((c) => c[0] === "insights")).toHaveLength(500);
  });

  it("marks insights unavailable when any post is refused for permission, and nulls what it lacks", async () => {
    m.media = [media(1), media(2)];
    m.insights = { m1: { reach: 5, saved: 1, shares: 1 }, m2: new m.PermissionError("no scope") };
    const res = (await GET(ctx, {})) as { body: { data: { insightsAvailable: boolean; posts: { reach: number | null }[]; totals: object } } };
    expect(res.body.data.insightsAvailable).toBe(false);
    expect(res.body.data.posts.map((p) => p.reach)).toEqual([5, null]);
    expect(res.body.data.totals).toEqual({ posts: 2, views: 0, reach: 5, likes: 3, comments: 6, saved: 1, shares: 1, interactions: 11 });
  });

  it("keeps insights available when other errors hit some posts", async () => {
    m.media = [media(1), media(2)];
    m.insights = { m1: { reach: 5 }, m2: new Error("timeout") };
    const res = (await GET(ctx, {})) as { body: { data: { insightsAvailable: boolean } } };
    expect(res.body.data.insightsAvailable).toBe(true);
    m.insights = { m1: new Error("a"), m2: new Error("b") };
    expect(((await GET(ctx, {})) as { body: { data: { insightsAvailable: boolean } } }).body.data.insightsAvailable).toBe(false);
    m.media = [];
    expect(((await GET(ctx, {})) as { body: { data: { insightsAvailable: boolean } } }).body.data.insightsAvailable).toBe(false);
  });

  it("still answers when follower history fails", async () => {
    m.followers = new Error("no insights");
    const res = (await GET(ctx, {})) as { body: { success: boolean; data: { followers: unknown; followerHistory: unknown } } };
    expect(res.body.success).toBe(true);
    expect(res.body.data.followers).toBeNull();
    expect(res.body.data.followerHistory).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith("[Instagram Overview] Follower history unavailable:", "no insights");
  });

  it("keeps today's follower total when only the daily history fails", async () => {
    const { getFollowerHistory } = await import("@/lib/reports/follower-history");
    vi.mocked(getFollowerHistory).mockRejectedValueOnce(new Error("db"));
    const res = (await GET(ctx, {})) as { body: { data: { followers: unknown; followerHistory: unknown } } };
    expect(res.body.data.followers).toBe(1234);
    expect(res.body.data.followerHistory).toEqual([]);
  });

  it("answers 500 when the posts can't be read", async () => {
    m.failMedia = true;
    expect(await GET(ctx, {})).toEqual({
      kind: "json",
      status: 500,
      body: { success: false, error: "Failed to load Instagram overview" },
      headers: undefined,
    });
  });

  it("runs at most eight insight calls at once", async () => {
    const { getMediaInsights } = await import("@/lib/meta/client");
    let inFlight = 0;
    let peak = 0;
    vi.mocked(getMediaInsights).mockImplementation(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return {};
    });
    m.media = Array.from({ length: 30 }, (_, i) => media(i));
    await GET(ctx, {});
    expect(peak).toBe(8);
  });
});
