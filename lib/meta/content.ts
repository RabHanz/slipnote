import { accountNode, collectPages, graphRequest, graphUrl, PermissionError } from "./graph";

/** Reading an account's posts, comments, DM threads and insights. */

export interface InstagramMedia {
  id: string;
  caption?: string;
  media_type: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  timestamp: string;
  permalink?: string;
  like_count?: number;
  comments_count?: number;
}

export interface InstagramComment {
  id: string;
  text: string;
  from?: { id: string; username?: string };
  timestamp: string;
  /** Asked for by the recent-comments read, to tell whether the owner already replied. */
  replies?: { data?: { id: string; text?: string; timestamp?: string; from?: { id: string; username?: string } }[] };
}

export interface InstagramMediaInsights {
  views?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  saved?: number;
  shares?: number;
  total_interactions?: number;
}

export interface InstagramParticipant {
  id: string;
  username?: string;
}

export interface InstagramMessage {
  id: string;
  created_time?: string;
  message?: string;
  from?: InstagramParticipant;
  to?: { data: InstagramParticipant[] };
  /** The rest only when Instagram gives it: lib/messaging/content.ts reads their many shapes. */
  attachments?: unknown;
  shares?: unknown;
  story?: unknown;
  reactions?: { data?: { reaction?: string; emoji?: string }[] };
}

export interface InstagramConversation {
  id: string;
  updated_time?: string;
  participants?: { data: InstagramParticipant[] };
  messages?: { data: InstagramMessage[] };
}

/** One day of net follower change, as account insights report it. */
export type FollowerCountPoint = {
  /** The day, as YYYY-MM-DD. */
  date: string;
  /** Net followers gained that day; negative when more left than came. */
  delta: number;
};

const MEDIA_FIELDS =
  "id,caption,media_type,media_product_type,media_url,thumbnail_url,timestamp,permalink,like_count,comments_count";
/** Instagram's largest media page. */
const MEDIA_PAGE_MAX = 100;
/** Instagram keeps about 30 days of account insights and refuses wider windows. */
const FOLLOWER_WINDOW_MAX_DAYS = 30;
const DAY_SECONDS = 86_400;

// --- Posts ---------------------------------------------------------------

/** The newest `limit` posts. */
export async function getUserMedia(accessToken: string, limit = 25, igUserId?: string): Promise<InstagramMedia[]> {
  const url = graphUrl(`${accountNode(igUserId)}/media`, {
    fields: MEDIA_FIELDS,
    limit: String(limit),
    access_token: accessToken,
  });
  return (await graphRequest<{ data: InstagramMedia[] }>(url)).data;
}

/**
 * Posts, newest first, page after page up to `max`. A large `max` gives an
 * "all time" view; the ceiling keeps an account with thousands of posts (and
 * the per-post insight calls that follow) bounded.
 */
export async function getAllUserMedia(accessToken: string, max = 500, igUserId?: string): Promise<InstagramMedia[]> {
  const first = graphUrl(`${accountNode(igUserId)}/media`, {
    fields: MEDIA_FIELDS,
    limit: String(Math.min(MEDIA_PAGE_MAX, max)),
    access_token: accessToken,
  });
  return (await collectPages<InstagramMedia>(first, max)).slice(0, max);
}

/** A post's caption and permalink: replies talk about the post, exclusions match its shortcode. */
export async function getMediaInfo(
  accessToken: string,
  mediaId: string
): Promise<{ caption: string; permalink: string; timestamp: string }> {
  const media = await graphRequest<{ caption?: string; permalink?: string; timestamp?: string }>(
    graphUrl(mediaId, { fields: "caption,permalink,timestamp" }),
    { bearer: accessToken }
  );
  return { caption: media.caption ?? "", permalink: media.permalink ?? "", timestamp: media.timestamp ?? "" };
}

/** The picture or video of a post, or of one slide of a carousel. */
export type PostMediaItem = { media_type?: string; media_url?: string; thumbnail_url?: string; alt_text?: string };
/** One post with everything needed to look at it. */
export type PostMedia = PostMediaItem & { id: string; caption?: string; permalink?: string; timestamp?: string; children?: { data?: PostMediaItem[] } };

/**
 * Meta leaves media_url out of a video whose sound is copyrighted or licensed,
 * the account's own posts included, so it is always optional; thumbnail_url
 * (video only) stays (developers.facebook.com, instagram-media reference, read
 * 22 Dec 2026). The addresses are signed and expire: use them at once.
 */
export async function getPostMedia(accessToken: string, mediaId: string): Promise<PostMedia> {
  const item = "media_type,media_url,thumbnail_url,alt_text";
  return graphRequest<PostMedia>(graphUrl(mediaId, { fields: `id,caption,permalink,timestamp,${item},children{${item}}` }), { bearer: accessToken });
}

/**
 * Per-post insight metrics. Needs `instagram_business_manage_insights`, so an
 * account connected before that scope throws a PermissionError. Which metrics
 * are valid depends on the post type (`views` is refused for some images), so
 * pass only those that apply. A metric Meta lists without a value reads as 0.
 */
export async function getMediaInsights(accessToken: string, mediaId: string, metrics: string[]) {
  const url = graphUrl(`${mediaId}/insights`, { metric: metrics.join(","), access_token: accessToken });
  const { data } = await graphRequest<{ data: Array<{ name: string; values?: Array<{ value: number }> }> }>(url);
  const insights: InstagramMediaInsights = {};
  for (const metric of data) {
    insights[metric.name as keyof InstagramMediaInsights] = metric.values?.[0]?.value ?? 0;
  }
  return insights;
}

// --- Comments ------------------------------------------------------------

export async function getMediaComments(accessToken: string, mediaId: string): Promise<InstagramComment[]> {
  const url = graphUrl(`${mediaId}/comments`, { fields: "id,text,from,timestamp", access_token: accessToken });
  return (await graphRequest<{ data: InstagramComment[] }>(url)).data;
}

/**
 * A post's comments from `sinceMs` on, newest first, each with its replies so
 * the caller can see whether the owner already answered. Paging stops at the
 * first page that reaches past the window (or at `max`), so a viral post's
 * whole history is never pulled: only what is recent enough to act on. This
 * is what the polling sweep reads. Comments without a timestamp are kept.
 *
 * Comments caught by Instagram's Hidden Words or spam filter may never come
 * back from the API; turning that filter off on the account widens results.
 */
export async function getRecentMediaComments(accessToken: string, mediaId: string, sinceMs: number, max = 800) {
  const first = graphUrl(`${mediaId}/comments`, {
    fields: "id,text,timestamp,from,replies.limit(50){id,text,timestamp,from}",
    order: "reverse_chronological",
    limit: "50",
    access_token: accessToken,
  });
  // Newest first: once a page ends before the window, older pages hold nothing we want.
  const comments = await collectPages<InstagramComment>(first, max, (page) => {
    const oldest = page.at(-1);
    return Boolean(oldest?.timestamp) && Date.parse(oldest!.timestamp) < sinceMs;
  });
  return comments.filter((comment) => !comment.timestamp || Date.parse(comment.timestamp) >= sinceMs).slice(0, max);
}

/**
 * The thread a reply sits in: the comment it answers, then the replies that
 * came before it, oldest first. Instagram threads are one level deep, so this is all of it.
 */
export async function getCommentThread(accessToken: string, parentId: string, commentId: string): Promise<{ fromId?: string; username?: string; text: string }[]> {
  const url = graphUrl(parentId, { fields: "text,from,replies.limit(50){id,text,from,timestamp}" });
  const parent = await graphRequest<Omit<InstagramComment, "replies"> & { replies?: { data?: InstagramComment[] } }>(url, { bearer: accessToken });
  const replies = [...(parent.replies?.data ?? [])].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const upTo = replies.findIndex((r) => r.id === commentId);
  return [parent, ...(upTo === -1 ? replies : replies.slice(0, upTo))].map((c) => ({ fromId: c.from?.id, username: c.from?.username, text: c.text ?? "" }));
}

// --- Direct messages -----------------------------------------------------

/**
 * What to ask of each message, the fullest list first. Meta documents all of
 * these (Message reference, read 25 Dec 2026) but refuses the whole request
 * over one field an account or login mode does not have, and a thread without
 * pictures is better than none.
 */
const MESSAGE_FIELDS = [
  "id,created_time,from,to,message,attachments,shares{id,name,description,type,url},story,reactions",
  "id,created_time,from,to,message,attachments",
  "id,created_time,from,to,message",
];
/** The first list Meta has not refused, so a refusal costs one request per process and not one per poll. */
let accepted = 0;

async function withMessageFields<T>(read: (fields: string) => Promise<T>): Promise<T> {
  for (let i = accepted; ; i++) {
    try {
      const answer = await read(MESSAGE_FIELDS[i]);
      if (i > accepted) {
        accepted = i;
        console.warn(`[Instagram] Messages are read with fewer fields: ${MESSAGE_FIELDS[i]}`);
      }
      return answer;
    } catch (error) {
      // Only "no such field or permission" is worth a shorter list.
      if (!(error instanceof PermissionError) || i === MESSAGE_FIELDS.length - 1) throw error;
    }
  }
}

/**
 * The account's DM threads, newest first, each with its participants and a
 * one-message preview. `igUserId` is the professional account id (the one
 * messages are sent from and webhooks arrive for).
 */
export async function getConversations(accessToken: string, igUserId: string): Promise<InstagramConversation[]> {
  return withMessageFields(async (fields) => {
    const url = graphUrl(`${igUserId}/conversations`, {
      platform: "instagram",
      fields: `participants,updated_time,messages.limit(1){${fields}}`,
      limit: "50",
      access_token: accessToken,
    });
    return (await graphRequest<{ data?: InstagramConversation[] }>(url)).data ?? [];
  });
}

/** A thread's messages with what they say and hold. Meta gives full details for the 20 newest only, newest first. */
export async function getConversationMessages(accessToken: string, conversationId: string): Promise<InstagramMessage[]> {
  return withMessageFields(async (fields) => {
    const url = graphUrl(conversationId, { fields: `messages{${fields}}`, access_token: accessToken });
    const thread = await graphRequest<{ messages?: { data: InstagramMessage[] } }>(url);
    return thread.messages?.data ?? [];
  });
}

// --- Followers -----------------------------------------------------------

/**
 * The account's daily net follower change over the last `days` (1 to 30).
 * Needs `instagram_business_manage_insights`. Instagram leaves this metric out
 * for accounts under 100 followers and for some account types, so `null`
 * means "no series", not a failure (see lib/reports/follower-history.ts).
 * A missing permission is the one failure that is thrown, so it can be shown.
 *
 * These are deltas: absolute counts come from anchoring on a known
 * `followers_count` and walking back.
 */
export async function getFollowerCountSeries(
  accessToken: string,
  accountId: string,
  days = FOLLOWER_WINDOW_MAX_DAYS
): Promise<FollowerCountPoint[] | null> {
  const windowDays = Math.max(1, Math.min(days, FOLLOWER_WINDOW_MAX_DAYS));
  const nowSec = Math.floor(Date.now() / 1000);
  const url = graphUrl(`${accountId}/insights`, {
    metric: "follower_count",
    period: "day",
    since: String(nowSec - (windowDays - 1) * DAY_SECONDS),
    until: String(nowSec),
    access_token: accessToken,
  });

  try {
    const { data } = await graphRequest<{
      data: Array<{ name: string; values?: Array<{ value: number; end_time?: string }> }>;
    }>(url);
    const values = data.find((metric) => metric.name === "follower_count")?.values;
    if (!values?.length) return null;
    return values.map((day) => ({
      date: (day.end_time ?? new Date().toISOString()).slice(0, 10),
      delta: day.value ?? 0,
    }));
  } catch (error) {
    if (error instanceof PermissionError) throw error;
    console.warn("[Instagram] follower_count insights unavailable:", error instanceof Error ? error.message : error);
    return null;
  }
}
