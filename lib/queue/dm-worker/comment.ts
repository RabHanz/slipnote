import type { Job } from "bullmq";
import { prisma } from "@/lib/db/client";
import { decryptToken } from "@/lib/meta/oauth";
import { isAutomationPaused } from "@/lib/contacts";
import type { SmartDecision } from "@/lib/smart/decide";
import { bestSmart, earliestHit, keywordHitAt } from "@/lib/smart/one-answer";
import { recordEvent } from "@/lib/spine/record";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import type { ProcessCommentJob } from "../client";
import { isEngagement, postFitsCampaign, versionToSend } from "./campaign";
import { answerComment, type CommentReading } from "./comment-answer";
import { MODEL_OUT, readSmart, scheduleSmartRetry, type SmartReading } from "./smart";
import { CAMPAIGN_INCLUDE, isExcludedPost, LOG, mediaKindOf, postInfo, type Campaign } from "./shared";

/** A campaign that may answer the comment, in the version this send uses, and where its keyword first appears. */
type Candidate = { picked: Campaign; variant: number; hitAt: number | null };

/**
 * A comment on one of the account's posts (or its Live): record it, then let
 * at most one keyword campaign answer it, and the account-wide engagement
 * campaign only when none did.
 */
export async function processComment(job: Job<ProcessCommentJob>): Promise<void> {
  const comment = job.data;
  await recordCommentSeen(job);

  // The owner is talking to this person by hand: stay out of it.
  if (await isAutomationPaused(comment.instagramAccountId, comment.commenterId)) return;
  if (await isOnExcludedPost(comment)) return;

  const answering = await chooseAnswering(job, await campaignsFor(comment));
  if (!answering) return;

  let handled = false;
  for (const { picked, variant } of answering.order) {
    // The engagement campaign stays quiet on a comment another campaign answered.
    if (handled && isEngagement(picked)) continue;
    const reading = await readComment(job, picked, answering.decided);
    if (!reading) continue;
    handled = true;
    await answerComment(job, picked, variant, reading);
  }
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
 * Which campaigns get to read the comment, in order (lib/smart/one-answer.ts):
 * the keyword campaign whose keyword appears earliest; with no keyword hit,
 * the smart campaign whose reading ranks best; then the engagement campaign.
 * Null when the model was out for every smart campaign and a retry is queued.
 */
async function chooseAnswering(
  job: Job<ProcessCommentJob>,
  campaigns: Campaign[]
): Promise<{ order: Candidate[]; decided: Map<string, SmartDecision> } | null> {
  const { mediaId, commentText, commentId } = job.data;
  const fitting: Candidate[] = [];
  for (const campaign of campaigns) {
    if (!(await postFitsCampaign(campaign, mediaId))) continue;
    const { automation: picked, variant } = await versionToSend(campaign);
    fitting.push({ picked, variant, hitAt: isEngagement(picked) ? null : keywordHitAt(commentText, picked) });
  }
  const keyword = fitting.filter((c) => !isEngagement(c.picked));
  const engagement = fitting.filter((c) => isEngagement(c.picked));
  const decided = new Map<string, SmartDecision>();

  let chosen = earliestHit(keyword.map((c) => c.hitAt));
  if (chosen === -1) {
    const asked = keyword.filter((c) => c.picked.smartRepliesEnabled && !c.picked.matchAnyWord);
    const readings: SmartReading[] = [];
    for (const c of asked) readings.push(await readSmart(c.picked, job.data));
    // The model was out for every one of them: ask again later. Out for some: the others decide.
    if (readings.length > 0 && readings.every((r) => r === MODEL_OUT)) {
      await scheduleSmartRetry(job);
      return null;
    }
    const best = bestSmart(readings.map((r) => (r === MODEL_OUT ? null : r)));
    if (best !== -1) {
      decided.set(asked[best].picked.id, readings[best] as SmartDecision);
      chosen = keyword.indexOf(asked[best]);
      // The other smart campaigns' decisions stay in the inbox, marked, so none can be approved into a second answer.
      const losers = asked.filter((_, i) => i !== best).map((c) => c.picked.id);
      if (losers.length > 0) {
        await prisma.smartReply.updateMany({
          where: { commentId, automationId: { in: losers }, status: { in: ["SENT", "PENDING_APPROVAL"] } },
          data: { status: "IGNORED", note: "another campaign answers this comment" },
        });
      }
    }
  } else {
    for (const [i, c] of keyword.entries()) {
      if (i !== chosen && c.hitAt !== null) {
        console.log(`${LOG} Comment ${commentId}: campaign ${c.picked.id} matched too; ${keyword[chosen].picked.id} answers it`);
      }
    }
  }

  return { order: [...(chosen === -1 ? [] : [keyword[chosen]]), ...engagement], decided };
}

/**
 * Whether the campaign acts on the comment, and why. "Any word" campaigns act
 * on every comment; smart ones on their decision (every comment on their
 * posts, not just exact hits); the rest need a keyword. Null: nothing to do
 * now, or the model was out and a retry is queued.
 */
async function readComment(
  job: Job<ProcessCommentJob>,
  campaign: Campaign,
  decided: Map<string, SmartDecision>
): Promise<CommentReading | null> {
  const match = campaign.matchAnyWord
    ? { matched: true, matchedKeyword: null }
    : matchKeywords(job.data.commentText, campaign.keywords, campaign.wholeWordMatch);

  if (!campaign.smartRepliesEnabled || campaign.matchAnyWord) {
    return match.matched ? { matchedKeyword: match.matchedKeyword, smart: null } : null;
  }
  const smart = decided.get(campaign.id) ?? (await readSmart(campaign, job.data));
  if (smart === MODEL_OUT) {
    await scheduleSmartRetry(job);
    return null;
  }
  if (!smart) return null;
  return { matchedKeyword: smart.matchedKeyword || match.matchedKeyword, smart };
}
