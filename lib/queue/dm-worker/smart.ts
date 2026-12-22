import type { Job } from "bullmq";
import { prisma } from "@/lib/db/client";
import { workspaceHas } from "@/lib/entitlements";
import { getCommentThread } from "@/lib/meta/client";
import { briefFor, loadRecord } from "@/lib/person/context";
import type { PostContext } from "@/lib/posts/brief";
import { postContextFor } from "@/lib/posts/brief-store";
import { decideSmartReply, type SmartDecision } from "@/lib/smart/decide";
import { pickFallback, writePublicReply } from "@/lib/smart/public-reply";
import type { ThreadLine } from "@/lib/smart/post-rules";
import { redisSmartStore } from "@/lib/smart/store";
import { recordUse } from "@/lib/smart/usage";
import { getDMQueue, type ProcessCommentJob } from "../client";
import { formatError, LOG, postInfo, readToken, type Campaign } from "./shared";

/*
 * Smart replies on comments: the model reads the comment and decides whether
 * to answer, what to say in public, and whether the DM goes.
 */

/** The model was out (every key rate limited): ask again later, nothing recorded. */
export const MODEL_OUT = "retry" as const;
export type SmartReading = SmartDecision | null | typeof MODEL_OUT;

const SMART_RETRY_MS = 15 * 60_000;
const SMART_RETRY_MAX_AGE_MS = 6 * 3600_000;

/** Try the comment again in 15 minutes, while it is under about 6 hours old. */
export async function scheduleSmartRetry(job: Job<ProcessCommentJob>): Promise<void> {
  const firstSeenAt = job.data.firstSeenAt ?? new Date(job.timestamp || Date.now()).toISOString();
  if (Date.now() + SMART_RETRY_MS - new Date(firstSeenAt).getTime() > SMART_RETRY_MAX_AGE_MS) {
    console.log(`${LOG} Smart reply dropped for ${job.data.commentId}: no model for 6 hours`);
    return;
  }
  const attempt = (job.data.smartRetry ?? 0) + 1;
  await getDMQueue().add(
    "process-comment",
    { ...job.data, smartRetry: attempt, firstSeenAt },
    { delay: SMART_RETRY_MS, jobId: `comment_retry_${job.data.commentId}_${attempt}` }
  );
}

/**
 * The person record for a comment reply or a DM opener (lib/person/context.ts):
 * what this account already knows and did with this commenter. Never throws.
 */
async function personContext(
  workspaceId: string,
  accountRowId: string,
  igsid: string
): Promise<{ brief: string; accountName: string | null }> {
  try {
    const [record, account] = await Promise.all([
      loadRecord({ workspaceId, instagramAccountId: accountRowId, igsid }),
      prisma.instagramAccount.findUnique({ where: { id: accountRowId }, select: { name: true, username: true } }),
    ]);
    return { brief: briefFor(record), accountName: account?.name ?? account?.username ?? null };
  } catch (error) {
    console.log(`${LOG} Person context not read:`, formatError(error));
    return { brief: "", accountName: null };
  }
}

const THREAD_WAIT_MS = 4_000;

/**
 * What the comment is under: the post, and the thread when it is a reply.
 * Both come from what is at hand; a post not read yet, or a thread Meta does
 * not return, leaves the reply as it would be without it. Never throws.
 */
async function commentSurroundings(campaign: Campaign, comment: ProcessCommentJob): Promise<{ post: PostContext | null; thread: ThreadLine[] | null }> {
  const account = campaign.instagramAccount;
  const token = readToken(account.accessToken);
  if (!token) return { post: null, thread: null };
  // An ad's comment carries the ad's id; the brief belongs to the post the ad was made from.
  const mediaId = comment.originalMediaId ?? comment.mediaId;
  const { caption } = await postInfo(token, mediaId);
  // A Live is only readable while it runs: there is nothing to look at.
  const post = comment.live
    ? { caption }
    : await postContextFor({ id: campaign.instagramAccountId, workspaceId: campaign.workspaceId, accessToken: account.accessToken }, mediaId, caption);
  if (!comment.parentId) return { post, thread: null };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), THREAD_WAIT_MS);
  });
  const lines = await Promise.race([getCommentThread(token, comment.parentId, comment.commentId).catch(() => null), late]);
  clearTimeout(timer);
  const isUs = (l: { fromId?: string; username?: string }) => l.fromId === account.instagramId || l.username === account.username;
  const thread = lines?.slice(-8).map((l) => ({ from: isUs(l) ? "us" : (l.username ?? "someone"), text: l.text.slice(0, 300) }));
  return { post, thread: thread ?? null };
}

/**
 * The public reply for this comment when no smart decision wrote one: a
 * model-written reply when the campaign asks for it and the plan has it, else
 * the rotation, never repeating what this campaign already said.
 */
export async function choosePublicReply(
  campaign: Campaign,
  pool: string[],
  comment: ProcessCommentJob
): Promise<string | null> {
  const said = await prisma.dmLog.findMany({
    where: { automationId: campaign.id, publicReplyText: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 40,
    select: { publicReplyText: true },
  });
  const used = said.map((row) => row.publicReplyText as string);
  if (campaign.smartPublicReplyEnabled && (await workspaceHas(campaign.workspaceId, "smart_replies"))) {
    const person = await personContext(campaign.workspaceId, campaign.instagramAccountId, comment.commenterId);
    const { post, thread } = await commentSurroundings(campaign, comment);
    const written = await writePublicReply({
      username: comment.commenterName,
      commentText: comment.commentText,
      post,
      thread,
      brandVoice: campaign.instagramAccount.brandVoice,
      accountName: person.accountName,
      personBrief: person.brief,
      used,
      onUsage: (usage) => void recordUse({ id: campaign.instagramAccountId, workspaceId: campaign.workspaceId }, "public_reply", comment.commentId, usage),
    });
    if (written) return written;
  }
  return pickFallback(pool, used);
}

/**
 * Smart replies for one campaign and one comment. Returns the decision to act
 * on now; null when there is nothing to send now (ignored, waiting for
 * approval, or already handled); MODEL_OUT when the model could not be asked.
 * Every decision is stored for the inbox, so a comment is decided once.
 */
export async function readSmart(campaign: Campaign, comment: ProcessCommentJob): Promise<SmartReading> {
  const key = { automationId_commentId: { automationId: campaign.id, commentId: comment.commentId } };
  const existing = await prisma.smartReply.findUnique({ where: key });
  if (existing) {
    // Approved in the inbox: act on exactly what was approved.
    if (existing.status !== "APPROVED") return null;
    return {
      category: existing.category as SmartDecision["category"],
      ignore: false,
      sendResource: existing.sendResource,
      publicReply: existing.publicReply,
      dmOpener: existing.dmOpener,
      source: existing.source as SmartDecision["source"],
      provider: (existing.provider as SmartDecision["provider"]) ?? null,
      matchedKeyword: null,
    };
  }

  const recent = await prisma.smartReply.findMany({
    where: { instagramAccountId: campaign.instagramAccountId, publicReply: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { publicReply: true },
  });
  const person = await personContext(campaign.workspaceId, campaign.instagramAccountId, comment.commenterId);
  const account = campaign.instagramAccount;
  const { post, thread } = await commentSurroundings(campaign, comment);
  const decision = await decideSmartReply(
    {
      commentText: comment.commentText,
      mediaId: comment.originalMediaId ?? comment.mediaId,
      post,
      thread,
      commenterName: comment.commenterName,
      keywords: campaign.keywords,
      igUserId: account.instagramId,
      brandVoice: account.brandVoice,
      accountName: person.accountName,
      personBrief: person.brief,
      resourceDescription: campaign.smartResourceDescription,
      recentReplies: recent.map((r) => r.publicReply as string),
      provider: account.smartProvider,
      dailyLimit: account.smartDailyLimit,
      onUsage: (usage) => void recordUse({ id: campaign.instagramAccountId, workspaceId: campaign.workspaceId }, "comment", comment.commentId, usage),
    },
    redisSmartStore
  );

  // Every model key is out (429s): a comment with no keyword gets nothing
  // canned. Nothing is recorded, so the retry asks the model afresh.
  if (decision.source === "fallback" && decision.note?.startsWith("model unavailable") && !decision.sendResource) {
    return MODEL_OUT;
  }

  const status = await smartStatus(campaign, decision);
  await prisma.smartReply.create({
    data: {
      workspaceId: campaign.workspaceId,
      instagramAccountId: campaign.instagramAccountId,
      automationId: campaign.id,
      commentId: comment.commentId,
      mediaId: comment.mediaId,
      commenterId: comment.commenterId,
      commenterName: comment.commenterName ?? null,
      commentText: comment.commentText,
      category: decision.category,
      source: decision.source,
      provider: decision.provider,
      publicReply: decision.publicReply,
      dmOpener: decision.dmOpener,
      sendResource: decision.sendResource,
      status,
      note: decision.note ?? null,
    },
  });
  return status === "SENT" ? decision : null;
}

/**
 * Only words the model wrote need a human's yes, and only until the campaign's
 * first N approvals; the keyword-alone and fallback paths are the campaign's
 * own approved templates.
 */
async function smartStatus(
  campaign: Campaign,
  decision: SmartDecision
): Promise<"IGNORED" | "PENDING_APPROVAL" | "SENT"> {
  if (decision.ignore) return "IGNORED";
  const modelWritten = decision.source === "model" || decision.source === "cache";
  if (!(modelWritten && campaign.smartApprovalFirstN > 0)) return "SENT";
  const approved = await prisma.smartReply.count({
    where: { automationId: campaign.id, approvedAt: { not: null } },
  });
  return approved < campaign.smartApprovalFirstN ? "PENDING_APPROVAL" : "SENT";
}
