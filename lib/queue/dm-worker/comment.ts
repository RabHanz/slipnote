import type { Job } from "bullmq";
import { prisma } from "@/lib/db/client";
import { decryptToken } from "@/lib/meta/oauth";
import { isAutomationPaused } from "@/lib/contacts";
import { earliestHit, keywordHitAt } from "@/lib/smart/one-answer";
import { recordEvent } from "@/lib/spine/record";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import type { ProcessCommentJob } from "../client";
import { isEngagement, postFitsCampaign, versionToSend } from "./campaign";
import { answerComment, type CommentReading } from "./comment-answer";
import { MODEL_OUT, readSmart, scheduleSmartRetry } from "./smart";
import { CAMPAIGN_INCLUDE, isExcludedPost, LOG, mediaKindOf, postInfo, type Campaign } from "./shared";

/** A campaign that may answer the comment, in the version this send uses, and where its keyword first appears. */
type Candidate = { picked: Campaign; variant: number; hitAt: number | null };

/**
 * A comment on one of the account's posts (or its Live): record it, then let
 * one campaign answer it: the one whose keyword it carries, else the one a
 * single smart reading picks.
 */
export async function processComment(job: Job<ProcessCommentJob>): Promise<void> {
  const comment = job.data;
  await recordCommentSeen(job);

  // The owner is talking to this person by hand: stay out of it.
  if (await isAutomationPaused(comment.instagramAccountId, comment.commenterId)) return;
  if (await isOnExcludedPost(comment)) return;

  const answering = await chooseAnswering(job, await campaignsFor(comment));
  if (answering) await answerComment(job, answering.picked, answering.variant, answering.reading);
}

/** Every comment is recorded with its post, matched or not: it is the top of the funnel. */
async function recordCommentSeen(job: Job<ProcessCommentJob>): Promise<void> {
  const { instagramAccountId, commentId, commentText, commenterId, commenterName, mediaId, originalMediaId } = job.data;
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { id: true, workspaceId: true, accessToken: true },
  });
  if (!account) return;
  const unknownPost = { caption: "", permalink: "", timestamp: "" };
  // A token that cannot be decrypted fails the job here: every campaign of the account would fail on it too.
  const post = account.accessToken
    ? await postInfo(decryptToken(account.accessToken), mediaId).catch(() => unknownPost)
    : unknownPost;
  await recordEvent({
    workspaceId: account.workspaceId,
    type: "comment.received",
    key: `comment:${commentId}`,
    occurredAt: job.data.firstSeenAt ? new Date(job.data.firstSeenAt) : new Date(job.timestamp ?? Date.now()),
    actor: "person",
    origin: job.data.source === "POLLING" ? "meta.poll" : "meta.webhook",
    instagramAccountId: account.id,
    igsid: commenterId,
    username: commenterName ?? null,
    mediaId: originalMediaId ?? mediaId,
    mediaKind: mediaKindOf(post.permalink, job.data.live),
    mediaPermalink: post.permalink || null,
    data: { comment_id: commentId, comment_text: commentText, ...(originalMediaId ? { ad_media_id: mediaId } : {}) },
  });
}

/** Posts the owner answers by hand are never touched, whatever campaign would match. */
async function isOnExcludedPost(comment: ProcessCommentJob): Promise<boolean> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: comment.instagramAccountId },
    select: { accessToken: true, excludedPostCodes: true },
  });
  if (!account?.excludedPostCodes?.length || !account.accessToken) return false;
  const { permalink } = await postInfo(decryptToken(account.accessToken), comment.mediaId);
  if (isExcludedPost(permalink, account.excludedPostCodes)) return true;
  if (!permalink) console.log(`${LOG} Could not read the permalink of ${comment.mediaId}; exclusions not checked`);
  return false;
}

/**
 * The account's active campaigns for this comment, oldest first, the
 * engagement campaign last. A comment on an ad carries the ad's own media id
 * while the campaign is bound to the post the ad was made from, so both ids
 * count. A Live has no post to bind to ahead of time: Live campaigns take any Live.
 */
async function campaignsFor(comment: ProcessCommentJob): Promise<Campaign[]> {
  const onPost = comment.live
    ? { liveCommentsEnabled: true }
    : {
        OR: [
          { postId: comment.mediaId },
          ...(comment.originalMediaId ? [{ postId: comment.originalMediaId }] : []),
          { matchAnyPost: true },
        ],
      };
  const campaigns = await prisma.automation.findMany({
    where: { ...onPost, isActive: true, instagramAccount: { instagramId: comment.instagramAccountId } },
    include: CAMPAIGN_INCLUDE,
    orderBy: { createdAt: "asc" },
  });
  return campaigns.sort((a, b) => Number(isEngagement(a)) - Number(isEngagement(b)));
}

/**
 * Which campaign answers the comment, and why (lib/smart/one-answer.ts): the
 * keyword campaign whose keyword appears earliest; with no keyword hit, one
 * smart reading covers the engagement campaign and every smart keyword
 * campaign at once, so a comment costs one model call and gets one row. Null:
 * nothing to do now, or the model was out and a retry is queued.
 */
async function chooseAnswering(
  job: Job<ProcessCommentJob>,
  campaigns: Campaign[]
): Promise<{ picked: Campaign; variant: number; reading: CommentReading } | null> {
  const { mediaId, commentText, commentId } = job.data;
  const fitting: Candidate[] = [];
  for (const campaign of campaigns) {
    if (!(await postFitsCampaign(campaign, mediaId))) continue;
    const { automation: picked, variant } = await versionToSend(campaign);
    fitting.push({ picked, variant, hitAt: isEngagement(picked) ? null : keywordHitAt(commentText, picked) });
  }

  const hit = earliestHit(fitting.map((c) => c.hitAt));
  if (hit !== -1) {
    const winner = fitting[hit];
    for (const c of fitting) {
      if (c !== winner && c.hitAt !== null) {
        console.log(`${LOG} Comment ${commentId}: campaign ${c.picked.id} matched too; ${winner.picked.id} answers it`);
      }
    }
    const reading = await readComment(job, winner.picked);
    return reading && { ...winner, reading };
  }

  const asked = fitting.filter((c) => !isEngagement(c.picked) && c.picked.smartRepliesEnabled);
  const reader = fitting.find((c) => isEngagement(c.picked)) ?? asked[0];
  if (!reader) return null;
  const smart = await readSmart(reader.picked, job.data, asked.filter((c) => c !== reader).map((c) => c.picked));
  if (smart === MODEL_OUT) {
    await scheduleSmartRetry(job);
    return null;
  }
  if (!smart) return null;
  const answers = asked.find((c) => c.picked.id === smart.offerId) ?? reader;
  return { ...answers, reading: { matchedKeyword: smart.matchedKeyword, smart } };
}

/**
 * Whether the campaign whose keyword was hit acts on the comment, and why.
 * "Any word" campaigns act on every comment; smart ones on their decision; the
 * rest need a keyword. Null: nothing to do now, or the model was out and a
 * retry is queued.
 */
async function readComment(
  job: Job<ProcessCommentJob>,
  campaign: Campaign
): Promise<CommentReading | null> {
  const match = campaign.matchAnyWord
    ? { matched: true, matchedKeyword: null }
    : matchKeywords(job.data.commentText, campaign.keywords, campaign.wholeWordMatch);

  if (!campaign.smartRepliesEnabled || campaign.matchAnyWord) {
    return match.matched ? { matchedKeyword: match.matchedKeyword, smart: null } : null;
  }
  const smart = await readSmart(campaign, job.data);
  if (smart === MODEL_OUT) {
    await scheduleSmartRetry(job);
    return null;
  }
  if (!smart) return null;
  return { matchedKeyword: smart.matchedKeyword || match.matchedKeyword, smart };
}
