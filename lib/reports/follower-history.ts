/**
 * An account's follower count, one row per UTC day (FollowerSnapshot).
 *
 * A row is either observed (the count we read that day) or backfilled (worked
 * back from Instagram's daily follower changes, so a new account has a chart
 * from day one). An observed count always wins over an estimate.
 */

import { prisma } from "@/lib/db/client";
import { getFollowerCountSeries, getUserInfo, type FollowerCountPoint } from "@/lib/meta/client";

export interface FollowerHistoryPoint {
  /** The UTC day, YYYY-MM-DD. */
  date: string;
  followers: number;
  /** Change since the previous stored day; null for the first. */
  delta: number | null;
}

/** Midnight UTC of a moment, or of a YYYY-MM-DD day: the one key a calendar day is stored under. */
function utcDay(at: Date | string): Date {
  const d = typeof at === "string" ? new Date(`${at}T00:00:00Z`) : at;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

const dayString = (day: Date) => day.toISOString().slice(0, 10);

/** Stores today's count. Safe to run again the same day: it replaces that day's row, estimate or not. */
export async function recordFollowerSnapshot(instagramAccountId: string, followersCount: number): Promise<void> {
  const date = utcDay(new Date());
  await prisma.followerSnapshot.upsert({
    where: { instagramAccountId_date: { instagramAccountId, date } },
    create: { instagramAccountId, date, followersCount, backfilled: false },
    update: { followersCount, backfilled: false },
  });
}

/**
 * Daily totals from Instagram's daily changes, oldest first. Works back from
 * today's count: with N followers now and +d on the last day, the day before
 * ended on N - d.
 *
 * It stops before a total would go below zero: the changes and today's count
 * then disagree (a gap in Instagram's figures, or the count read at another
 * time), and a short, consistent history beats a long, wrong one.
 */
export function reconstructFollowerTotals(
  series: FollowerCountPoint[],
  currentFollowers: number
): Array<{ date: string; followers: number }> {
  const newestFirst = [...series].sort((a, b) => b.date.localeCompare(a.date));
  const totals: Array<{ date: string; followers: number }> = [];
  let total = currentFollowers;
  for (const { date, delta } of newestFirst) {
    if (total < 0) break;
    totals.push({ date, followers: total });
    total -= delta;
  }
  return totals.reverse();
}

/**
 * Fills up to 30 past days from Instagram's daily follower changes. Returns
 * the days written; 0 when Instagram has no series for the account (common
 * for small or unsupported accounts) or refuses.
 *
 * Days already estimated get the new estimate, missing days are added, and
 * observed days are never touched, even one recorded while this runs.
 */
export async function backfillFollowerHistory(
  instagramAccountId: string,
  accessToken: string,
  instagramId: string,
  currentFollowers: number
): Promise<number> {
  const series = await getFollowerCountSeries(accessToken, instagramId).catch(() => null);
  if (!series?.length) return 0;

  const days = reconstructFollowerTotals(series, currentFollowers).map(({ date, followers }) => ({
    instagramAccountId,
    date: utcDay(date),
    followersCount: followers,
    backfilled: true,
  }));
  if (!days.length) return 0;

  // Update the old estimates first, so the insert below (which skips any day that has a row) only adds new days.
  const results = await prisma.$transaction([
    ...days.map(({ date, followersCount }) =>
      prisma.followerSnapshot.updateMany({
        where: { instagramAccountId, date, backfilled: true },
        data: { followersCount },
      })
    ),
    prisma.followerSnapshot.createMany({ data: days, skipDuplicates: true }),
  ]);
  return results.reduce((written, { count }) => written + count, 0);
}

/** The last `days` days of stored history, oldest first, for charting. */
export async function getFollowerHistory(instagramAccountId: string, days = 90): Promise<FollowerHistoryPoint[]> {
  const since = utcDay(new Date());
  since.setUTCDate(since.getUTCDate() - Math.max(days, 1));

  const rows = await prisma.followerSnapshot.findMany({
    where: { instagramAccountId, date: { gte: since } },
    orderBy: { date: "asc" },
    select: { date: true, followersCount: true },
  });

  return rows.map(({ date, followersCount }, i) => ({
    date: dayString(date),
    followers: followersCount,
    delta: i === 0 ? null : followersCount - rows[i - 1].followersCount,
  }));
}

/**
 * Records today's count and, for an account seen for the first time, fills its
 * past so the overview's chart has a line straight away instead of waiting for
 * the nightly snapshots. Returns the count, or null when Instagram gave none.
 */
export async function ensureFollowerHistory(
  account: { id: string; instagramId: string },
  accessToken: string
): Promise<number | null> {
  const followers = (await getUserInfo(accessToken, account.instagramId)).followers_count;
  if (typeof followers !== "number") return null;

  await recordFollowerSnapshot(account.id, followers);
  const stored = await prisma.followerSnapshot.count({ where: { instagramAccountId: account.id } });
  if (stored <= 1) await backfillFollowerHistory(account.id, accessToken, account.instagramId, followers);

  return followers;
}
