/**
 * Follower History — Unit Tests
 *
 * Covers the reconstruction of absolute follower totals from the daily
 * net-change deltas that Instagram's follower_count insight returns.
 */

import { describe, it, expect, vi } from "vitest";
import { reconstructFollowerTotals } from "../lib/reports/follower-history";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__fh = { calls: [], answers: {}, series: [], info: {} };
});
vi.mock("@/lib/db/client", () => {
  const m = (globalThis as unknown as { __fh: { calls: unknown[][]; answers: Record<string, unknown> } }).__fh;
  const model = (name: string) =>
    new Proxy({}, { get: (_t, method: string) => async (args: unknown) => {
      m.calls.push([`${name}.${method}`, args]);
      const answer = m.answers[`${name}.${method}`];
      return typeof answer === "function" ? answer(args) : (answer ?? null);
    } });
  return {
    prisma: new Proxy({}, {
      get: (_t, key: string) =>
        key === "$transaction" ? async (ops: Promise<unknown>[]) => (m.calls.push(["$transaction", ops.length]), Promise.all(ops)) : model(key),
    }),
  };
});
vi.mock("@/lib/meta/client", () => {
  const m = (globalThis as unknown as { __fh: { calls: unknown[][]; series: unknown; info: unknown } }).__fh;
  return {
    getFollowerCountSeries: async (token: string, igId: string) => {
      m.calls.push(["getFollowerCountSeries", token, igId]);
      if (m.series instanceof Error) throw m.series;
      return m.series;
    },
    getUserInfo: async (token: string, igId: string) => (m.calls.push(["getUserInfo", token, igId]), m.info),
  };
});

describe("reconstructFollowerTotals", () => {
  it("walks backwards from the current total", () => {
    // Gained 5 on the 3rd, 3 on the 2nd, 2 on the 1st; 100 followers now.
    const result = reconstructFollowerTotals(
      [
        { date: "2026-07-01", delta: 2 },
        { date: "2026-07-02", delta: 3 },
        { date: "2026-07-03", delta: 5 },
      ],
      100
    );

    expect(result).toEqual([
      { date: "2026-07-01", followers: 92 },
      { date: "2026-07-02", followers: 95 },
      { date: "2026-07-03", followers: 100 },
    ]);
  });

  it("returns points in ascending date order regardless of input order", () => {
    const result = reconstructFollowerTotals(
      [
        { date: "2026-07-03", delta: 5 },
        { date: "2026-07-01", delta: 2 },
        { date: "2026-07-02", delta: 3 },
      ],
      100
    );

    expect(result.map((r) => r.date)).toEqual([
      "2026-07-01",
      "2026-07-02",
      "2026-07-03",
    ]);
  });

  it("handles follower losses", () => {
    const result = reconstructFollowerTotals(
      [
        { date: "2026-07-01", delta: -4 },
        { date: "2026-07-02", delta: 10 },
      ],
      50
    );

    expect(result).toEqual([
      { date: "2026-07-01", followers: 40 },
      { date: "2026-07-02", followers: 50 },
    ]);
  });

  it("truncates the window rather than emitting negative totals", () => {
    // Deltas claim +80 over two days but the account only has 50 followers, so
    // the day before the window would come out negative and must be dropped.
    // The days that survive stay internally consistent: 30 + 20 = 50.
    const result = reconstructFollowerTotals(
      [
        { date: "2026-07-01", delta: 60 },
        { date: "2026-07-02", delta: 20 },
      ],
      50
    );

    expect(result.every((r) => r.followers >= 0)).toBe(true);
    expect(result).toEqual([
      { date: "2026-07-01", followers: 30 },
      { date: "2026-07-02", followers: 50 },
    ]);
  });

  it("drops days entirely when even the latest total is unrepresentable", () => {
    const result = reconstructFollowerTotals(
      [
        { date: "2026-07-01", delta: 10 },
        { date: "2026-07-02", delta: 10 },
      ],
      -1
    );

    expect(result).toEqual([]);
  });

  it("treats zero-change days as flat", () => {
    const result = reconstructFollowerTotals(
      [
        { date: "2026-07-01", delta: 0 },
        { date: "2026-07-02", delta: 0 },
      ],
      1000
    );

    expect(result).toEqual([
      { date: "2026-07-01", followers: 1000 },
      { date: "2026-07-02", followers: 1000 },
    ]);
  });

  it("returns an empty series for no input", () => {
    expect(reconstructFollowerTotals([], 100)).toEqual([]);
  });
});

describe("follower history storage", async () => {
  const { vi, beforeEach, afterEach } = await import("vitest");
  const m = (globalThis as unknown as { __fh: { calls: unknown[][]; answers: Record<string, unknown>; series: unknown; info: unknown } }).__fh;
  const fh = await import("../lib/reports/follower-history");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T23:30:00Z"));
    m.calls = [];
    m.answers = {};
    m.series = [];
    m.info = { followers_count: 120 };
    // An empty table: no estimate to update, and every day inserted.
    m.answers["followerSnapshot.updateMany"] = { count: 0 };
    m.answers["followerSnapshot.createMany"] = ({ data }: { data: unknown[] }) => ({ count: data.length });
  });
  afterEach(() => vi.useRealTimers());

  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

  it("records today's count on the UTC day, and an observed count replaces an estimate", async () => {
    await fh.recordFollowerSnapshot("acc1", 120);
    expect(m.calls).toEqual([
      ["followerSnapshot.upsert", {
        where: { instagramAccountId_date: { instagramAccountId: "acc1", date: day("2026-12-14") } },
        create: { instagramAccountId: "acc1", date: day("2026-12-14"), followersCount: 120, backfilled: false },
        update: { followersCount: 120, backfilled: false },
      }],
    ]);
  });

  it("backfills nothing when Instagram has no series or refuses", async () => {
    for (const series of [null, [], new Error("no permission")]) {
      m.series = series;
      expect(await fh.backfillFollowerHistory("acc1", "tok", "ig1", 120)).toBe(0);
    }
    expect(m.calls).toEqual(Array(3).fill(["getFollowerCountSeries", "tok", "ig1"]));
  });

  it("writes estimated days in one transaction that never touches an observed day", async () => {
    m.series = [
      { date: "2026-12-12", delta: 3 },
      { date: "2026-12-14", delta: 5 },
      { date: "2026-12-13", delta: -1 },
    ];
    // 14 Dec was observed: the insert skips it.
    m.answers["followerSnapshot.createMany"] = { count: 2 };
    expect(await fh.backfillFollowerHistory("acc1", "tok", "ig1", 120)).toBe(2);
    expect(m.calls).toMatchSnapshot();
  });

  it("gives days that hold an estimate the new estimate", async () => {
    m.series = [{ date: "2026-12-13", delta: 1 }, { date: "2026-12-14", delta: 5 }];
    m.answers["followerSnapshot.updateMany"] = ({ where }: { where: { date: Date } }) => ({ count: where.date.getTime() === day("2026-12-13").getTime() ? 1 : 0 });
    m.answers["followerSnapshot.createMany"] = { count: 1 };
    expect(await fh.backfillFollowerHistory("acc1", "tok", "ig1", 120)).toBe(2);
    expect(m.calls.filter(([c]) => c === "followerSnapshot.updateMany")[0]).toEqual([
      "followerSnapshot.updateMany",
      { where: { instagramAccountId: "acc1", date: day("2026-12-13"), backfilled: true }, data: { followersCount: 115 } },
    ]);
  });

  it("writes nothing when every day was observed", async () => {
    m.series = [{ date: "2026-12-14", delta: 5 }];
    m.answers["followerSnapshot.createMany"] = { count: 0 };
    expect(await fh.backfillFollowerHistory("acc1", "tok", "ig1", 120)).toBe(0);
  });

  it("reads the last N days oldest first, with each day's change", async () => {
    m.answers["followerSnapshot.findMany"] = [
      { date: day("2026-12-12"), followersCount: 100 },
      { date: day("2026-12-13"), followersCount: 98 },
      { date: day("2026-12-14"), followersCount: 105 },
    ];
    expect(await fh.getFollowerHistory("acc1")).toEqual([
      { date: "2026-12-12", followers: 100, delta: null },
      { date: "2026-12-13", followers: 98, delta: -2 },
      { date: "2026-12-14", followers: 105, delta: 7 },
    ]);
    await fh.getFollowerHistory("acc1", 7);
    await fh.getFollowerHistory("acc1", 0);
    expect(m.calls.map(([, args]) => args)).toEqual(
      [day("2026-09-15"), day("2026-12-07"), day("2026-12-13")].map((since) => ({
        where: { instagramAccountId: "acc1", date: { gte: since } },
        orderBy: { date: "asc" },
        select: { date: true, followersCount: true },
      }))
    );
  });

  it("records today and backfills only for an account seen for the first time", async () => {
    m.series = [{ date: "2026-12-14", delta: 2 }];
    m.answers["followerSnapshot.count"] = 1;
    expect(await fh.ensureFollowerHistory({ id: "acc1", instagramId: "ig1" }, "tok")).toBe(120);
    expect(m.calls.map(([c]) => c)).toEqual([
      "getUserInfo", "followerSnapshot.upsert", "followerSnapshot.count", "getFollowerCountSeries", "followerSnapshot.updateMany", "followerSnapshot.createMany", "$transaction",
    ]);
    expect(m.calls[0]).toEqual(["getUserInfo", "tok", "ig1"]);
    expect(m.calls[2]).toEqual(["followerSnapshot.count", { where: { instagramAccountId: "acc1" } }]);

    m.calls = [];
    m.answers["followerSnapshot.count"] = 2;
    await fh.ensureFollowerHistory({ id: "acc1", instagramId: "ig1" }, "tok");
    expect(m.calls.map(([c]) => c)).toEqual(["getUserInfo", "followerSnapshot.upsert", "followerSnapshot.count"]);
  });

  it("does nothing without a follower count", async () => {
    m.info = {};
    expect(await fh.ensureFollowerHistory({ id: "acc1", instagramId: "ig1" }, "tok")).toBeNull();
    expect(m.calls.map(([c]) => c)).toEqual(["getUserInfo"]);
  });
});
