import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { getMediaInfo, MetaApiError } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";

/** Every worker log line starts with this, so the lines can be grepped as one stream. */
export const LOG = "[DM Worker]";

/** An error as one line for a log row or the console; Meta errors keep their code. */
export function formatError(error: unknown): string {
  if (error instanceof MetaApiError) return `Meta API Error ${error.code}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return "Unknown error";
}

/** The plain access token, or null when the stored one cannot be decrypted. */
export function readToken(encrypted: string): string | null {
  try {
    return decryptToken(encrypted);
  } catch {
    return null;
  }
}

/** A campaign as every send path loads it: its account, workspace and links in creation order. */
export const CAMPAIGN_INCLUDE = {
  instagramAccount: true,
  workspace: true,
  trackedLinks: {
    select: { slug: true, label: true, destinationUrl: true },
    orderBy: { createdAt: "asc" as const },
  },
} satisfies Prisma.AutomationInclude;

export type Campaign = Prisma.AutomationGetPayload<{ include: typeof CAMPAIGN_INCLUDE }>;
export type TrackedLink = Campaign["trackedLinks"][number];

/** The unique key of one delivery-log row: a campaign and the comment, message or tap it answered. */
export function logKey(automationId: string, commentId: string) {
  return { automationId_commentId: { automationId, commentId } };
}

/**
 * The name this person gave on an earlier interaction with the campaign, so
 * {username} still renders where the webhook carries only their IGSID.
 */
export async function knownName(automationId: string, igsid: string): Promise<string | null> {
  const earlier = await prisma.dmLog.findFirst({
    where: { automationId, commenterId: igsid },
    select: { commenterName: true },
  });
  return earlier?.commenterName ?? null;
}

// ─── Posts ─────────────────────────────────────────────────────────────────────

export type PostInfo = { caption: string; permalink: string; timestamp: string };
const UNKNOWN_POST: PostInfo = { caption: "", permalink: "", timestamp: "" };

// Captions and permalinks change rarely: one read per post an hour is enough, and an edited caption is seen within it.
const POST_INFO_MS = 3600_000;
const posts = new Map<string, { info: PostInfo; at: number }>();

/** A post's caption, permalink and time; blank (and not cached, so read again next time) when Meta does not answer. */
export async function postInfo(accessToken: string, mediaId: string): Promise<PostInfo> {
  const cached = posts.get(mediaId);
  if (cached && Date.now() - cached.at < POST_INFO_MS) return cached.info;
  const info = await getMediaInfo(accessToken, mediaId).catch(() => null);
  if (!info) return cached?.info ?? { ...UNKNOWN_POST };
  posts.set(mediaId, { info, at: Date.now() });
  return info;
}

/** What kind of post a permalink points at; a Live has none. */
export function mediaKindOf(permalink: string, live?: boolean): string | null {
  if (live) return "live";
  if (/\/reels?\//.test(permalink)) return "reel";
  if (/\/p\//.test(permalink)) return "post";
  if (/\/tv\//.test(permalink)) return "video";
  return null;
}

/** The owner answers comments on these posts by hand; no campaign touches them. */
export function isExcludedPost(permalink: string, codes: string[]): boolean {
  return codes.some((code) => code && permalink.includes(`/${code}`));
}
