/**
 * The comment sweep: a polling safety net under the comment webhooks.
 *
 * Instagram does not deliver every comment as a webhook. Comments behind "load
 * more", from accounts it scores as low-signal, or caught by its own filters
 * simply never arrive, so nobody answers them. Every few minutes the worker runs
 * this sweep to find them.
 *
 * It stays narrow on purpose, because the comment API is rate limited hard
 * (Meta error 368). Per active campaign it reads only that campaign's media and
 * only recent comments, and it queues a comment only when:
 *   1. the comment matches the campaign's keywords (or the campaign takes any word),
 *   2. it is not the account's own comment,
 *   3. the account has not replied to it on Instagram already, and
 *   4. this campaign has not finished handling it already (see `unhandled`).
 * Each campaign queues at most MAX_QUEUED_PER_SWEEP comments per sweep, oldest
 * first, so a busy post drains over several sweeps instead of in one burst.
 *
 * Queued comments go through the worker's normal comment job, so matching, rate
 * limits and logging are identical to a webhook-delivered comment.
 *
 * Comments hidden by the account's Hidden Words or spam filter may not be
 * returned by the Graph API at all; turning that filter off widens what the
 * sweep can see.
 */

import { prisma } from "@/lib/db/client";
import { getDMQueue, type ProcessCommentJob } from "@/lib/queue/client";
import { getRecentMediaComments, getUserMedia, MetaApiError, type InstagramComment } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { matchKeywords } from "@/lib/utils/keyword-matcher";

const HOUR_MS = 60 * 60 * 1000;

/** How far back to read comments. Older ones are past the private-reply window, so a DM would fail anyway. */
const LOOKBACK_HOURS = Number(process.env.COMMENT_POLL_LOOKBACK_HOURS ?? 72);
/** Most comments one campaign may queue in one sweep. */
const MAX_QUEUED_PER_SWEEP = Number(process.env.COMMENT_POLL_MAX_PER_SWEEP ?? 30);
/**
 * Rewind reads back to Meta's 7-day private-reply limit, less half a day so a
 * comment cannot age out between the sweep and the send.
 */
export const REWIND_HOURS = 7 * 24 - 12;
/** For an any-post campaign: how many of the account's latest posts to read. */
const RECENT_MEDIA_LIMIT = 10;

const campaignSelect = {
  id: true,
  name: true,
  postId: true,
  matchAnyPost: true,
  matchAnyWord: true,
  keywords: true,
  wholeWordMatch: true,
  publicReplyEnabled: true,
  rewindPending: true,
  workspaceId: true,
  instagramAccount: { select: { id: true, instagramId: true, username: true, accessToken: true } },
} as const;

interface SweptAccount {
  id: string;
  instagramId: string;
  username: string;
  accessToken: string;
}

interface SweptCampaign {
  id: string;
  name: string;
  postId: string | null;
  matchAnyPost: boolean;
  matchAnyWord: boolean;
  keywords: string[];
  wholeWordMatch: boolean;
  publicReplyEnabled: boolean;
  rewindPending: boolean;
  instagramAccount: SweptAccount;
}

/** What one campaign's sweep did; recorded as an operational event. */
interface SweepStat {
  campaign: string;
  keywords: string;
  matched: number;
  alreadyReplied: number;
  enqueued: number;
  errors: string[];
}

function describeError(error: unknown): string {
  if (error instanceof MetaApiError) return `Meta ${error.code}: ${error.message}`;
  return error instanceof Error ? error.message : "Unknown error";
}

function emptyStat(campaign: SweptCampaign, keywords: string): SweepStat {
  return { campaign: campaign.name, keywords, matched: 0, alreadyReplied: 0, enqueued: 0, errors: [] };
}

/** Where this campaign's sweep starts reading: further back while a rewind is pending. */
export function lookbackSince(nowMs: number, rewindPending: boolean): number {
  return nowMs - (rewindPending ? REWIND_HOURS : LOOKBACK_HOURS) * HOUR_MS;
}

/** A rewind is done once a sweep ran without errors and stayed under the cap, so nothing older is waiting. */
export function rewindDone(stat: Pick<SweepStat, "enqueued" | "errors">): boolean {
  return stat.errors.length === 0 && stat.enqueued < MAX_QUEUED_PER_SWEEP;
}

/** One sweep across every active campaign. A failing campaign is recorded and the rest still run. */
export async function reconcileComments(): Promise<void> {
  const campaigns = await prisma.automation.findMany({ where: { isActive: true }, select: campaignSelect });

  const nowMs = Date.now();
  const tokens = new TokenCache();

  for (const campaign of campaigns) {
    const sinceMs = lookbackSince(nowMs, campaign.rewindPending);
    const stat = await sweepCampaign(campaign, sinceMs, tokens).catch((error): SweepStat => {
      const failed = emptyStat(campaign, campaign.keywords.join(","));
      failed.errors.push(describeError(error));
      return failed;
    });
    await recordSweep(campaign.workspaceId, stat);
    if (campaign.rewindPending && rewindDone(stat)) {
      await prisma.automation.update({ where: { id: campaign.id }, data: { rewindPending: false } });
    }
  }
}

/** Decrypts each account's token once per sweep, however many campaigns share the account. */
class TokenCache {
  private readonly tokens = new Map<string, string | null>();

  get(account: SweptAccount): string | null {
    if (!this.tokens.has(account.id)) {
      let token: string | null;
      try {
        token = decryptToken(account.accessToken);
      } catch {
        token = null;
      }
      this.tokens.set(account.id, token);
    }
    return this.tokens.get(account.id) ?? null;
  }
}

async function sweepCampaign(campaign: SweptCampaign, sinceMs: number, tokens: TokenCache): Promise<SweepStat> {
  const stat = emptyStat(campaign, campaign.matchAnyWord ? "(any word)" : campaign.keywords.join(","));

  const token = tokens.get(campaign.instagramAccount);
  if (!token) {
    stat.errors.push("Failed to decrypt access token");
    return stat;
  }

  const mediaIds = await mediaToSweep(campaign, token, stat);
  if (mediaIds.length === 0) return stat;

  const queue = getDMQueue();
  for (const mediaId of mediaIds) {
    let comments: InstagramComment[];
    try {
      comments = await getRecentMediaComments(token, mediaId, sinceMs);
    } catch (error) {
      stat.errors.push(`Comments ${mediaId}: ${describeError(error)}`);
      continue;
    }

    const candidates = comments.filter((comment) => needsAnswer(comment, campaign, stat));
    if (candidates.length === 0) continue;

    const toQueue = (await unhandled(campaign, candidates))
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
      .slice(0, MAX_QUEUED_PER_SWEEP);

    for (const comment of toQueue) {
      // No fixed jobId: BullMQ keeps finished jobs, and a repeated id would make it
      // drop this add as a duplicate, so a failed comment would never be retried.
      // The guards above and the worker's own idempotence make a repeat safe.
      await queue.add("process-comment", commentJob(campaign, comment, mediaId));
      stat.enqueued += 1;
    }
  }
  return stat;
}

/** The campaign's own post plus that post's ad copies, or the account's latest posts for an any-post campaign. */
async function mediaToSweep(campaign: SweptCampaign, token: string, stat: SweepStat): Promise<string[]> {
  if (campaign.postId) return [campaign.postId, ...(await adMediaFor(campaign.postId))];
  if (!campaign.matchAnyPost) return [];
  try {
    const media = await getUserMedia(token, RECENT_MEDIA_LIMIT, campaign.instagramAccount.instagramId);
    return media.map((m) => m.id);
  } catch (error) {
    stat.errors.push(`Media list: ${describeError(error)}`);
    return [];
  }
}

/**
 * True for a comment someone else left, that matches the campaign, and that the
 * account has not replied to on Instagram. Counts matches and earlier replies
 * into the stat as it goes.
 */
function needsAnswer(comment: InstagramComment, campaign: SweptCampaign, stat: SweepStat): boolean {
  const ownId = campaign.instagramAccount.instagramId;
  const authorId = comment.from?.id;
  if (!authorId || authorId === ownId) return false;

  const matches =
    campaign.matchAnyWord || matchKeywords(comment.text ?? "", campaign.keywords, campaign.wholeWordMatch).matched;
  if (!matches) return false;
  stat.matched += 1;

  const answered = (comment.replies?.data ?? []).some((reply) => reply.from?.id === ownId);
  if (answered) stat.alreadyReplied += 1;
  return !answered;
}

/**
 * Drops comments this campaign already finished, which also covers a webhook and
 * a sweep racing for the same comment. "Finished" means the public reply landed
 * when the campaign posts one (so a comment whose DM went out but whose reply
 * failed comes back to retry the reply), and a sent DM otherwise.
 */
async function unhandled(campaign: SweptCampaign, comments: InstagramComment[]): Promise<InstagramComment[]> {
  const finished = await prisma.dmLog.findMany({
    where: {
      automationId: campaign.id,
      commentId: { in: comments.map((c) => c.id) },
      ...(campaign.publicReplyEnabled ? { publicReplySentAt: { not: null } } : { status: "SENT" }),
    },
    select: { commentId: true },
  });
  const done = new Set(finished.map((row) => row.commentId));
  return comments.filter((c) => !done.has(c.id));
}

function commentJob(campaign: SweptCampaign, comment: InstagramComment, mediaId: string): ProcessCommentJob {
  const { postId } = campaign;
  return {
    instagramAccountId: campaign.instagramAccount.instagramId,
    commentId: comment.id,
    commentText: comment.text ?? "",
    commenterId: comment.from!.id,
    commenterName: comment.from?.username,
    mediaId,
    // A comment found on an ad copy names the post the campaign is bound to.
    // Without it the worker would match no campaign and drop the comment, and
    // every later sweep would queue it again without ever answering it.
    originalMediaId: postId && mediaId !== postId ? postId : undefined,
    source: "POLLING",
  };
}

/**
 * The ad copies of a boosted post, as seen in comment webhooks already received.
 *
 * A boosted post gets a second media id: comments on the ad arrive with the ad's
 * id in `media.id` and the post's in `original_media_id`. Reading only the post
 * would miss every ad comment whose webhook was lost, and ads are where the most
 * comments come from.
 *
 * The ids come from stored webhooks rather than the ads API, which would need the
 * extra ads_management permission. So an ad becomes visible here once one of its
 * comments has arrived, which covers the failure this sweep exists for: some
 * webhooks arriving and others not. Webhooks older than 90 days are not read.
 */
export async function adMediaFor(postId: string): Promise<string[]> {
  try {
    const rows = await prisma.$queryRaw<{ mediaId: string | null }[]>`
      SELECT DISTINCT change->'value'->'media'->>'id' AS "mediaId"
      FROM "WebhookEvent" w,
           jsonb_array_elements(w.payload::jsonb->'entry') entry,
           jsonb_array_elements(entry->'changes') change
      WHERE change->>'field' = 'comments'
        AND change->'value'->'media'->>'original_media_id' = ${postId}
        AND w."createdAt" > now() - interval '90 days'
    `;
    return rows.map((row) => row.mediaId).filter((id): id is string => Boolean(id) && id !== postId);
  } catch {
    // The post itself is still swept; losing its ad copies must not stop that.
    return [];
  }
}

/** Records a campaign's sweep, but only when it queued something or hit an error. */
async function recordSweep(workspaceId: string, stat: SweepStat): Promise<void> {
  if (stat.enqueued === 0 && stat.errors.length === 0) return;
  await prisma.operationalEvent
    .create({
      data: {
        workspaceId,
        source: "SYSTEM",
        level: stat.errors.length > 0 ? "WARNING" : "INFO",
        message: `Comment sweep "${stat.campaign}" [${stat.keywords}]: ${stat.enqueued} enqueued, ${stat.matched} matched, ${stat.alreadyReplied} already replied`,
        payload: { ...stat },
      },
    })
    .catch(() => {});
}
