import type { Job } from "bullmq";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import {
  sendCommentReply,
  sendPrivateReply,
  sendPrivateReplyWithButton,
  sendPrivateReplyWithLinkButton,
  type LinkButton,
} from "@/lib/meta/client";
import { releaseWorkspaceDMReservation, reserveWorkspaceDMSend } from "@/lib/billing/usage";
import { setAwaitingLead } from "@/lib/contacts";
import { prepareForContact } from "@/lib/flow-steps";
import { notifyWorkspace } from "@/lib/notify";
import type { SmartDecision } from "@/lib/smart/decide";
import { renderMessageWithTracking } from "@/lib/tracking/message";
import { reserveDMSlot } from "@/lib/utils/rate-limiter";
import { getDMQueue, type ProcessCommentJob } from "../client";
import { afterSent } from "./campaign";
import { checkFollow } from "./follow-gate";
import {
  filesButton,
  followCheckPayload,
  followPrompt,
  leadQuestion,
  linkMessage,
  MAX_BUTTONS,
  revealPayload,
  sendButtonsOrInline,
  withOpener,
} from "./messages";
import { choosePublicReply } from "./smart";
import { formatError, LOG, logKey, readToken, type Campaign } from "./shared";

/** Why a campaign answers this comment: the keyword it matched, and the smart decision when it has one. */
export type CommentReading = { matchedKeyword: string | null; smart: SmartDecision | null };

/**
 * One campaign answers one comment: the public reply, then the one private
 * reply Instagram allows per comment. The delivery log row (keyed on campaign
 * and comment) makes every retry of the job idempotent: a sent DM is never
 * sent again, a posted public reply never posted again.
 */
export async function answerComment(
  job: Job<ProcessCommentJob>,
  picked: Campaign,
  variant: number,
  { matchedKeyword, smart }: CommentReading
): Promise<void> {
  const comment = job.data;
  const { commentId, commenterId } = comment;

  // Condition, HTTP step and {field.x}/{bot.x} for this person.
  const campaign = await prepareForContact(picked, commenterId);
  if (!campaign) return;

  const where = logKey(campaign.id, commentId);
  const setLog = (data: Prisma.DmLogUpdateInput) => prisma.dmLog.update({ where, data });
  const existing = await prisma.dmLog.findUnique({ where });

  // Skip only when there is genuinely nothing left to do. A comment whose DM
  // already sent but whose public reply never posted (e.g. it hit a rate
  // limit) must still come back so the public reply can be retried.
  if (existing?.status === "SKIPPED_PLAN_LIMIT") return;
  const dmSent = existing?.status === "SENT";
  if (dmSent && (existing?.publicReplySentAt || !campaign.publicReplyEnabled)) return;

  const row = {
    workspaceId: campaign.workspaceId,
    automationId: campaign.id,
    instagramAccountId: campaign.instagramAccountId,
    commenterId,
    commenterName: comment.commenterName,
    commentText: comment.commentText,
    commentId,
    matchedKeyword,
  };

  const storedToken = campaign.instagramAccount.accessToken;
  const accessToken = storedToken ? readToken(storedToken) : null;
  if (accessToken === null) {
    const errorMessage = storedToken ? "Failed to decrypt Instagram access token" : "No Instagram access token available";
    await prisma.dmLog.upsert({
      where,
      create: { ...row, status: "FAILED", errorMessage },
      update: { status: "FAILED", errorMessage },
    });
    return;
  }

  // The row must exist before the public reply leg updates it. PENDING is
  // (re)set only when the DM will be attempted, so a SENT row is never
  // clobbered on a pass that only retries the public reply.
  const attempts = job.attemptsMade + 1;
  if (!existing) {
    await prisma.dmLog.create({ data: { ...row, status: "PENDING", attempts } });
  } else if (!dmSent) {
    await setLog({ status: "PENDING", attempts, matchedKeyword, errorMessage: null });
  }

  // Posted first and apart from the DM, so a DM failure (e.g. a non-follower
  // whose messaging is restricted) never suppresses it.
  if (!existing?.publicReplySentAt) await postPublicReply(campaign, smart, accessToken, comment, setLog);

  // The DM went on an earlier pass; this pass only had the public reply to retry.
  if (dmSent) return;

  // A smart reply to a question or a comment with no keyword is public only.
  if (smart && !smart.sendResource) {
    await setLog({ status: "SKIPPED_NO_MATCH", errorMessage: `Smart reply (${smart.category}): public reply only, no DM` });
    return;
  }

  // Meta allows exactly ONE private reply per comment, ever, across every
  // campaign; a second fails with "The comment is invalid for a private
  // reply". Skip it explicitly rather than burn an API call and log a failure
  // the owner can do nothing about. The public reply above still goes per campaign.
  const usedBy = await prisma.dmLog.findFirst({
    where: { commentId, status: "SENT", automationId: { not: campaign.id } },
    select: { automation: { select: { name: true } } },
  });
  if (usedBy) {
    await setLog({
      status: "SKIPPED_DEDUP",
      matchedKeyword,
      errorMessage: `Another campaign (${usedBy.automation?.name ?? "unknown"}) already sent the one private reply Instagram allows for this comment`,
    });
    return;
  }

  const usage = await reserveWorkspaceDMSend(campaign.workspaceId);
  if (!usage.allowed) {
    await setLog({ status: "SKIPPED_PLAN_LIMIT", matchedKeyword, errorMessage: `Monthly DM limit reached (${usage.limit})` });
    return;
  }
  const releaseUsage = () => releaseWorkspaceDMReservation(campaign.workspaceId, usage.periodStart);
  const fail = async (error: unknown) => {
    await releaseUsage();
    await setLog({ status: "FAILED", attempts, errorMessage: formatError(error) });
  };

  const requeueAttempt = comment.requeueAttempt ?? 0;
  let slot: Awaited<ReturnType<typeof reserveDMSlot>>;
  try {
    slot = await reserveDMSlot(comment.instagramAccountId, requeueAttempt);
  } catch (error) {
    await fail(error);
    throw error;
  }
  if (!slot.allowed) {
    await releaseUsage();
    if (slot.shouldSkip) {
      await setLog({ status: "SKIPPED_RATE_LIMIT", matchedKeyword, errorMessage: "Hourly Instagram DM rate limit reached" });
      return;
    }
    if (slot.shouldRequeue) {
      await setLog({ status: "PENDING", matchedKeyword, errorMessage: "Hourly rate limit hit; retry scheduled" });
      const next = requeueAttempt + 1;
      await getDMQueue().add(
        "process-comment",
        { ...comment, requeueAttempt: next },
        { delay: slot.requeueDelayMs, jobId: `comment_${comment.instagramAccountId}_${commentId}_retry_${next}` }
      );
      return;
    }
    // shortcut: the limiter always asks to skip or requeue when it refuses; a refusal with neither sends anyway, as it always has.
  }

  // Follow-gating without an opening DM is checked now: confirmed followers
  // get the link, everyone else (unverifiable too) the "follow first" prompt,
  // re-checked on its button's tap. With an opening DM the check waits for
  // that DM's tap. Outside the send's try: a failed check is not a failed send.
  const hasOpeningDm =
    campaign.openingDmEnabled && Boolean(campaign.openingDmMessage) && Boolean(campaign.openingDmButtonLabel);
  const promptFollow =
    campaign.requireFollow && !hasOpeningDm ? (await checkFollow(campaign, accessToken, commenterId)) !== true : false;

  try {
    await sendPrivateAnswer(accessToken, campaign, comment, smart?.dmOpener, { hasOpeningDm, promptFollow });
    await setLog({ status: "SENT", dmSentAt: new Date(), errorMessage: null, variant });
    await afterSent(campaign, commenterId);
  } catch (error) {
    await fail(error);
    throw error;
  }
}

/** The public reply leg: the smart decision's words, else the campaign's (model-written or rotated). Never throws. */
async function postPublicReply(
  campaign: Campaign,
  smart: SmartDecision | null,
  accessToken: string,
  comment: ProcessCommentJob,
  setLog: (data: Prisma.DmLogUpdateInput) => Promise<unknown>
): Promise<void> {
  const pool =
    campaign.publicReplyMessages.length > 0
      ? campaign.publicReplyMessages
      : campaign.publicReplyMessage
        ? [campaign.publicReplyMessage]
        : [];
  const wanted = (campaign.publicReplyEnabled && pool.length > 0) || Boolean(smart?.publicReply);
  if (!wanted) return;
  const { commentId, commenterName } = comment;
  try {
    const words = smart?.publicReply ?? (await choosePublicReply(campaign, pool, comment));
    if (!words) throw new Error("No public reply to send");
    const text = renderMessageWithTracking({ message: words, commenterName, trackedLinks: campaign.trackedLinks });
    await sendCommentReply(accessToken, commentId, text);
    await setLog({ publicReplySentAt: new Date(), publicReplyError: null, publicReplyText: text });
  } catch (error) {
    const reason = formatError(error);
    console.error(`${LOG} Public comment reply failed:`, reason);
    await setLog({ publicReplyError: reason }).catch(() => {});
    if (smart) {
      // The inbox says it failed, and the comment sweep posts the same words again later (lib/smart/read-again.ts).
      await prisma.smartReply
        .updateMany({ where: { automationId: campaign.id, commentId, status: { in: ["SENT", "APPROVED"] } }, data: { status: "FAILED", note: `not posted: ${reason}`.slice(0, 500) } })
        .catch(() => {});
    }
    await notifyWorkspace(
      campaign.workspaceId,
      "failures",
      { title: "A public reply did not post", body: `${commenterName ? `@${commenterName}` : "Someone"} commented and Instagram refused our reply: ${reason}`, url: "/inbox?view=smart" },
      "failures"
    );
  }
}

/**
 * The one private reply, which carries the first of these that applies:
 * - the opening DM, whose button leads to the follow check or the reveal (postback.ts);
 * - the "follow first" prompt;
 * - the lead question (the answer opens the conversation and the link follows, lead.ts);
 * - the link as buttons, plain text if Meta rejects the template;
 * - the message as text.
 * Files cannot ride a private reply, so a button fetches them (Meta's limit is 3 buttons).
 */
async function sendPrivateAnswer(
  accessToken: string,
  campaign: Campaign,
  comment: ProcessCommentJob,
  opener: string | null | undefined,
  gate: { hasOpeningDm: boolean; promptFollow: boolean }
): Promise<void> {
  const igId = campaign.instagramAccount.instagramId;
  const { commentId, commenterName } = comment;
  const reply = (text: string) => sendPrivateReply(accessToken, igId, commentId, text);
  const replyWithButton = (text: string, title: string, payload: string) =>
    sendPrivateReplyWithButton(accessToken, igId, commentId, text, title, payload);

  if (gate.hasOpeningDm) {
    const opening = renderMessageWithTracking({ message: campaign.openingDmMessage as string, commenterName, trackedLinks: [] });
    const next = campaign.requireFollow ? followCheckPayload(campaign.id) : revealPayload(campaign.id);
    await replyWithButton(withOpener(opener, opening), campaign.openingDmButtonLabel as string, next);
    return;
  }
  if (gate.promptFollow) {
    const prompt = followPrompt(campaign, commenterName, "comment");
    await replyWithButton(prompt.text, prompt.button, prompt.payload);
    return;
  }
  if (campaign.leadCaptureEnabled) {
    await reply(withOpener(opener, leadQuestion(campaign, commenterName)));
    await setAwaitingLead(campaign.instagramAccountId, comment.commenterId, campaign.id);
    return;
  }

  const files = filesButton(campaign);
  if (campaign.trackedLinks.length > 0) {
    const { body, buttons, inline } = linkMessage(campaign, commenterName, opener);
    const withFiles: LinkButton[] = files ? [...buttons.slice(0, MAX_BUTTONS - 1), files] : buttons;
    // A failed text retry reports "invalid for a private reply" whatever the
    // real problem was (the first attempt used the comment's one private
    // reply), so the button error is the one surfaced.
    await sendButtonsOrInline(
      () => sendPrivateReplyWithLinkButton(accessToken, igId, commentId, body, withFiles),
      () => reply(inline)
    );
    return;
  }

  const text = withOpener(
    opener,
    renderMessageWithTracking({ message: campaign.dmMessage, commenterName, trackedLinks: campaign.trackedLinks })
  );
  if (files) await replyWithButton(text, files.title, files.payload);
  else await reply(text);
}
