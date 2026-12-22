import type { Job } from "bullmq";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { workspaceHas } from "@/lib/entitlements";
import { getCommentThread } from "@/lib/meta/client";
import { loadRecord, publicBrief, type PublicBrief } from "@/lib/person/context";
import { openEscalation } from "@/lib/person/escalate";
import { remember } from "@/lib/person/remember";
import type { PostContext } from "@/lib/posts/brief";
import { postContextFor } from "@/lib/posts/brief-store";
import { notifyWorkspace } from "@/lib/notify";
import { BUDGET_REACHED, decideSmartReply, type SmartDecision } from "@/lib/smart/decide";
import { readAgain, sendAgain } from "@/lib/smart/read-again";
import { settledRows } from "@/lib/smart/learn";
import { pickSections, type Section } from "@/lib/smart/dm-answer";
import { loadKnowledge } from "@/lib/knowledge/sources";
import { noteWaiting } from "@/lib/smart/owner-digest";
import { pickFallback, writePublicReply } from "@/lib/smart/public-reply";
import type { ThreadLine } from "@/lib/smart/post-rules";
import { redisSmartStore } from "@/lib/smart/store";
import { recordUse } from "@/lib/smart/usage";
import { getDMQueue, type ProcessCommentJob } from "../client";
import { formatError, LOG, logKey, postInfo, readToken, type Campaign } from "./shared";

/*
 * Smart replies on comments: the model reads the comment and decides whether
 * to answer, what to say in public, and whether the DM goes.
 */

/** The model was out (every key rate limited): ask again later, nothing recorded. */
export const MODEL_OUT = "retry" as const;
export type SmartReading = SmartDecision | null | typeof MODEL_OUT;

const SMART_RETRY_MS = 15 * 60_000;
const SMART_RETRY_MAX_AGE_MS = 6 * 3600_000;

/** Try the comment again in 15 minutes, while it is under about 6 hours old. After that the owner is told and the comment sweep takes over. */
export async function scheduleSmartRetry(job: Job<ProcessCommentJob>): Promise<void> {
  const firstSeenAt = job.data.firstSeenAt ?? new Date(job.timestamp || Date.now()).toISOString();
  if (Date.now() + SMART_RETRY_MS - new Date(firstSeenAt).getTime() > SMART_RETRY_MAX_AGE_MS) {
    console.log(`${LOG} Smart reply dropped for ${job.data.commentId}: no model for 6 hours`);
    // A comment the sweep found may simply be old; it comes round again with the next sweep.
    if (job.data.source === "POLLING") return;
    const account = await prisma.instagramAccount.findUnique({ where: { instagramId: job.data.instagramAccountId }, select: { workspaceId: true } });
    if (account) await noteWaiting(account.workspaceId, "the AI that writes your replies has not answered for six hours. They are read again as soon as it is back.");
    return;
  }
  const attempt = (job.data.smartRetry ?? 0) + 1;
  await getDMQueue().add(
    "process-comment",
    { ...job.data, smartRetry: attempt, firstSeenAt },
    { delay: SMART_RETRY_MS, jobId: `comment_retry_${job.data.commentId}_${attempt}` }
  );
}

type PersonSeen = { brief: PublicBrief | null; personId: string | null; accountName: string | null };

/**
 * What a public reply may know of this commenter (lib/person/context.ts):
 * everything said in public both ways and what is remembered from it, never
 * the words of a DM. Never throws.
 */
async function personContext(campaign: Campaign, comment: ProcessCommentJob): Promise<PersonSeen> {
  try {
    const [record, account] = await Promise.all([
      loadRecord({ workspaceId: campaign.workspaceId, instagramAccountId: campaign.instagramAccountId, igsid: comment.commenterId }),
      prisma.instagramAccount.findUnique({ where: { id: campaign.instagramAccountId }, select: { name: true, username: true } }),
    ]);
    return { brief: publicBrief(record, comment.commentText, comment.commentId), personId: record.personId, accountName: account?.name ?? account?.username ?? null };
  } catch (error) {
    console.log(`${LOG} Person context not read:`, formatError(error));
    return { brief: null, personId: null, accountName: null };
  }
}

/** Passages of the account's own pages for a comment that says something: its own words first, then what its post is about. */
async function accountKnows(accountRowId: string, commentText: string, post: PostContext | null): Promise<Section[]> {
  if ((commentText.match(/[\p{L}\p{N}]+/gu) ?? []).length < 3) return [];
  const chunks = (await loadKnowledge(accountRowId).catch(() => null))?.chunks ?? [];
  const own = pickSections(chunks, commentText, 2_000);
  const about = `${commentText} ${(post?.caption ?? "").slice(0, 600)}`;
  return [...own, ...pickSections(chunks.filter((c) => !own.includes(c)), about, 3_000)];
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
  const person = await personContext(campaign, comment);
  const told = person.brief?.said ?? [];
  if (campaign.smartPublicReplyEnabled && (await workspaceHas(campaign.workspaceId, "smart_replies"))) {
    const { post, thread } = await commentSurroundings(campaign, comment);
    const written = await writePublicReply({
      username: comment.commenterName,
      commentText: comment.commentText,
      post,
      thread,
      brandVoice: campaign.instagramAccount.brandVoice,
      accountName: person.accountName,
      personBrief: person.brief?.text,
      said: told,
      used,
      onUsage: (usage) => void recordUse({ id: campaign.instagramAccountId, workspaceId: campaign.workspaceId }, "public_reply", comment.commentId, usage),
    });
    if (written) return written;
  }
  return pickFallback(pool, used, told);
}

type StoredReading = Prisma.SmartReplyGetPayload<object>;

/**
 * What earlier passes left for this comment. A keyword campaign looks at its
 * own row; the reading that covers every campaign looks at all of them, since
 * the comment is read once. `open`: there is something to decide.
 */
async function earlierReading(campaign: Campaign, comment: ProcessCommentJob, whole: boolean): Promise<{ act: StoredReading | null; open: boolean }> {
  const rows = await prisma.smartReply.findMany({
    where: { commentId: comment.commentId, ...(whole ? { instagramAccountId: campaign.instagramAccountId } : { automationId: campaign.id }) },
  });
  // Approved in the inbox: act on exactly those words. Decided but never delivered (Instagram refused, the worker stopped): send them now.
  const act = rows.find((r) => r.status === "APPROVED") ?? (await undelivered(rows)) ?? null;
  return { act, open: !act && rows.every((r) => readAgain(r, campaign)) };
}

/** Longer than one job takes, shorter than the queue's first retry (5 minutes). */
const SENDING_MS = 4 * 60_000;

async function undelivered(rows: StoredReading[]): Promise<StoredReading | null> {
  const row = rows.find((r) => sendAgain(r, SENDING_MS));
  if (!row) return null;
  const log = await prisma.dmLog.findUnique({ where: logKey(row.automationId, row.commentId) });
  const dmDone = log && log.status !== "FAILED" && log.status !== "PENDING";
  return dmDone && (log.publicReplySentAt || !row.publicReply) ? null : row;
}

/**
 * Smart replies for one comment. Returns the decision to act on now; null when
 * there is nothing to send now (ignored, waiting for approval, or already
 * handled); MODEL_OUT when the model could not be asked. `offers` are the other
 * smart campaigns on this post: the one reading covers them all, and the row is
 * kept under the campaign that answers. Every decision is stored for the inbox,
 * so a comment is decided once.
 */
export async function readSmart(campaign: Campaign, comment: ProcessCommentJob, offers: Campaign[] = []): Promise<SmartReading> {
  const { act, open } = await earlierReading(campaign, comment, offers.length > 0 || campaign.keywords.length === 0);
  if (act) {
    if (act.status === "FAILED") await prisma.smartReply.update({ where: { id: act.id }, data: { status: "SENT", note: null } });
    return {
      category: act.category as SmartDecision["category"],
      ignore: false,
      sendResource: act.sendResource,
      publicReply: act.publicReply,
      dmOpener: act.dmOpener,
      source: act.source as SmartDecision["source"],
      provider: (act.provider as SmartDecision["provider"]) ?? null,
      matchedKeyword: null,
      offerId: act.automationId,
    };
  }
  if (!open) return null;

  const recent = await recentReplies(campaign.instagramAccountId, comment.mediaId);
  const person = await personContext(campaign, comment);
  const account = campaign.instagramAccount;
  const { post, thread } = await commentSurroundings(campaign, comment);
  const knows = await accountKnows(campaign.instagramAccountId, comment.commentText, post);
  const decision = await decideSmartReply(
    {
      commentText: comment.commentText,
      mediaId: comment.originalMediaId ?? comment.mediaId,
      post,
      thread,
      commenterName: comment.commenterName,
      keywords: campaign.keywords,
      offers: offers.map((c) => ({ id: c.id, keywords: c.keywords, description: c.smartResourceDescription })),
      igUserId: account.instagramId,
      brandVoice: account.brandVoice,
      accountName: person.accountName,
      personBrief: person.brief?.text,
      said: person.brief?.said,
      knows,
      resourceDescription: campaign.smartResourceDescription,
      recentReplies: recent,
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

  const answers = offers.find((c) => c.id === decision.offerId) ?? campaign;
  const status = await smartStatus(answers, decision);
  const reading = {
    category: decision.category,
    source: decision.source,
    provider: decision.provider,
    publicReply: decision.publicReply,
    dmOpener: decision.dmOpener,
    sendResource: decision.sendResource,
    status,
    note: decision.note ?? null,
    // What the owner sees under "why" on the person's page.
    evidence: {
      why: decision.learned?.why ?? null,
      events: person.brief?.evidence.events ?? [],
      memory: person.brief?.evidence.memory ?? [],
      knowledge: knows.map((k) => k.title),
    },
  };
  await prisma.smartReply.upsert({
    where: { automationId_commentId: { automationId: answers.id, commentId: comment.commentId } },
    create: {
      workspaceId: campaign.workspaceId,
      instagramAccountId: campaign.instagramAccountId,
      automationId: answers.id,
      commentId: comment.commentId,
      mediaId: comment.mediaId,
      commenterId: comment.commenterId,
      commenterName: comment.commenterName ?? null,
      commentText: comment.commentText,
      ...reading,
    },
    update: reading,
  });
  if (decision.learned && person.personId) {
    await remember(
      { workspaceId: campaign.workspaceId, instagramAccountId: campaign.instagramAccountId, personId: person.personId },
      { channel: "public-comment", eventKey: `comment:${comment.commentId}`, text: comment.commentText },
      decision.learned.facts,
      settledRows(decision.learned.settled, person.brief?.recalled ?? [])
    );
  }
  if (decision.ownerAsk) {
    await openEscalation({
      workspaceId: campaign.workspaceId,
      account: { id: account.id, username: account.username, name: account.name, outgoingWebhookUrl: account.outgoingWebhookUrl },
      igsid: comment.commenterId,
      username: comment.commenterName ?? null,
      personId: person.personId,
      eventKey: `comment:${comment.commentId}`,
      message: comment.commentText,
      reason: "commitment",
      ownerQuestion: decision.ownerAsk,
      draft: null,
      sentMeanwhile: status === "SENT" ? decision.publicReply : null,
      context: person.brief?.evidence ?? { events: [], memory: [] },
      receivedAt: comment.firstSeenAt ? new Date(comment.firstSeenAt) : new Date(),
      channel: "comment",
    }).catch((error: unknown) => console.log(`${LOG} Escalation not opened:`, formatError(error)));
  }
  if (status === "PENDING_APPROVAL") {
    const who = comment.commenterName ? `@${comment.commenterName}` : "someone";
    await notifyWorkspace(campaign.workspaceId, "holds", { title: `A reply to ${who} is waiting for your OK`, body: comment.commentText.slice(0, 200), url: "/inbox?view=smart" }, "held-replies");
  }
  if (decision.note === BUDGET_REACHED) {
    await noteWaiting(campaign.workspaceId, `this account may write ${account.smartDailyLimit} smart replies a day and today's are used up. The rest are read tomorrow, or sooner if you raise the limit in Settings.`);
  }
  return status === "SENT" ? decision : null;
}

/** What was posted lately, newest first: under this post, then anywhere on the account. Held words nobody saw do not count. */
async function recentReplies(instagramAccountId: string, mediaId: string): Promise<string[]> {
  const read = (where: Prisma.SmartReplyWhereInput, take: number) =>
    prisma.smartReply.findMany({
      where: { instagramAccountId, publicReply: { not: null }, status: { in: ["SENT", "APPROVED"] }, ...where },
      orderBy: { createdAt: "desc" },
      take,
      select: { publicReply: true },
    });
  const [here, anywhere] = await Promise.all([read({ mediaId }, 12), read({}, 8)]);
  return [...new Set([...here, ...anywhere].map((r) => r.publicReply as string))];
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
