import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import {
  getAllUserMedia,
  getMediaInsights,
  PermissionError,
  type InstagramMedia,
  type InstagramMediaInsights,
} from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { ensureFollowerHistory, getFollowerHistory, type FollowerHistoryPoint } from "@/lib/reports/follower-history";

/**
 * The overview of one Instagram account: reach and engagement summed over a
 * range of its latest posts, each post's own numbers, and its followers.
 * Likes and comments come with the posts; views, reach, saves and shares
 * need the insights permission and are read post by post.
 */

/** Ceiling for "all time": bounds paging and the per-post insight calls, so a big account can't time out. */
const MAX_POSTS = 500;
const DEFAULT_RANGE = 50;
/** Insight calls in flight at once. */
const INSIGHT_CALLS_AT_ONCE = 8;
const CAPTION_MAX = 120;
const VIDEO_METRICS = ["views", "reach", "saved", "shares", "total_interactions"];
// Instagram refuses `views` on some image posts.
const IMAGE_METRICS = ["reach", "saved", "shares", "total_interactions"];

export interface OverviewPost {
  id: string;
  caption: string | null;
  permalink: string | null;
  thumbnailUrl: string | null;
  mediaType: string;
  timestamp: string;
  views: number | null;
  reach: number | null;
  likes: number;
  comments: number;
  saved: number | null;
  shares: number | null;
}

export interface OverviewResponse {
  account: { id: string; username: string };
  accounts: Array<{ id: string; username: string }>;
  requestedCount: "all" | number;
  truncated: boolean;
  insightsAvailable: boolean;
  /** Current follower total, or null if Instagram did not return it. */
  followers: number | null;
  /**
   * Follower total per day, ascending. Independent of the post range: it is
   * whatever has been snapshotted, plus up to 30 days backfilled from insights.
   */
  followerHistory: FollowerHistoryPoint[];
  totals: {
    posts: number;
    views: number;
    reach: number;
    likes: number;
    comments: number;
    saved: number;
    shares: number;
    interactions: number;
  };
  posts: OverviewPost[];
}

export async function GET(ctx: CapabilityContext, input: Input) {
  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, input["instagramAccountId"] ?? null);
  if (!account) {
    return json(
      { success: false, error: "Instagram account not connected. Please connect your account first." },
      { status: 400 }
    );
  }

  try {
    const accessToken = decryptToken(account.accessToken);
    const range = readRange(input["count"] ?? null);
    const media = await getAllUserMedia(accessToken, range.fetch, account.instagramId);
    const { perPost, available } = await readInsights(accessToken, media);
    const posts = media.map((item, i) => toOverviewPost(item, perPost[i]));

    const accounts = await prisma.instagramAccount.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: { connectedAt: "desc" },
      select: { id: true, username: true },
    });
    const { followers, followerHistory } = await readFollowers(account, accessToken);

    const data: OverviewResponse = {
      account: { id: account.id, username: account.username },
      accounts,
      requestedCount: range.requested,
      truncated: media.length >= MAX_POSTS,
      insightsAvailable: available,
      followers,
      followerHistory,
      totals: sumPosts(posts),
      posts,
    };
    return json({ success: true, data });
  } catch (error) {
    console.error("[Instagram Overview] Error:", error);
    return json({ success: false, error: "Failed to load Instagram overview" }, { status: 500 });
  }
}

/**
 * `count` is "all" or the number of latest posts. Anything below 1 reads as 1,
 * and a missing or unreadable count as the default range.
 */
function readRange(count: string | null): { requested: "all" | number; fetch: number } {
  if (count === "all") return { requested: "all", fetch: MAX_POSTS };
  const asked = count ? Number.parseInt(count, 10) : NaN;
  const requested = Number.isFinite(asked) ? Math.max(asked, 1) : DEFAULT_RANGE;
  return { requested, fetch: Math.min(requested, MAX_POSTS) };
}

/**
 * Each post's insights, a few calls at a time; a post that fails reads as
 * none. They count as available when at least one post answered and none
 * was refused for a missing permission (a token from before that scope).
 */
async function readInsights(accessToken: string, media: InstagramMedia[]) {
  let answered = false;
  let refused = false;
  const perPost = await mapInBatches(media, INSIGHT_CALLS_AT_ONCE, async (item) => {
    const isVideo = item.media_product_type === "REELS" || item.media_type === "VIDEO";
    try {
      const insights = await getMediaInsights(accessToken, item.id, isVideo ? VIDEO_METRICS : IMAGE_METRICS);
      answered = true;
      return insights;
    } catch (error) {
      if (error instanceof PermissionError) refused = true;
      return null;
    }
  });
  return { perPost, available: answered && !refused };
}

/** `run` over every item with at most `limit` running at once; results keep the items' order. */
async function mapInBatches<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

function toOverviewPost(item: InstagramMedia, insights: InstagramMediaInsights | null): OverviewPost {
  return {
    id: item.id,
    caption: item.caption?.trim().slice(0, CAPTION_MAX) ?? null,
    permalink: item.permalink ?? null,
    thumbnailUrl: item.thumbnail_url ?? item.media_url ?? null,
    mediaType: item.media_product_type ?? item.media_type,
    timestamp: item.timestamp,
    views: insights?.views ?? null,
    reach: insights?.reach ?? null,
    likes: item.like_count ?? 0,
    comments: item.comments_count ?? 0,
    saved: insights?.saved ?? null,
    shares: insights?.shares ?? null,
  };
}

/** Totals over the posts; a number Instagram didn't give counts as 0. */
function sumPosts(posts: OverviewPost[]): OverviewResponse["totals"] {
  const totals = { posts: posts.length, views: 0, reach: 0, likes: 0, comments: 0, saved: 0, shares: 0, interactions: 0 };
  for (const post of posts) {
    const saved = post.saved ?? 0;
    const shares = post.shares ?? 0;
    totals.views += post.views ?? 0;
    totals.reach += post.reach ?? 0;
    totals.likes += post.likes;
    totals.comments += post.comments;
    totals.saved += saved;
    totals.shares += shares;
    totals.interactions += post.likes + post.comments + saved + shares;
  }
  return totals;
}

/**
 * Followers today and per day. An account-level number, so it is kept out
 * of the totals; a failure here leaves it empty rather than failing the page.
 */
async function readFollowers(account: { id: string; instagramId: string }, accessToken: string) {
  let followers: number | null = null;
  let followerHistory: FollowerHistoryPoint[] = [];
  try {
    followers = await ensureFollowerHistory({ id: account.id, instagramId: account.instagramId }, accessToken);
    followerHistory = await getFollowerHistory(account.id);
  } catch (error) {
    console.warn("[Instagram Overview] Follower history unavailable:", error instanceof Error ? error.message : error);
  }
  return { followers, followerHistory };
}
