import type { Job } from "bullmq";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { releaseWorkspaceDMReservation, reserveWorkspaceDMSend } from "@/lib/billing/usage";
import { getAwaitingLead, isAutomationPaused, recordInbound } from "@/lib/contacts";
import { prepareForContact } from "@/lib/flow-steps";
import { windowFromLastInbound } from "@/lib/messaging/window";
import { sendDirectMessage, sendDirectMessageWithButton } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { recordEvent } from "@/lib/spine/record";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import type { ProcessMessageJob } from "../client";
import { afterSent, versionToSend } from "./campaign";
import { sendDefaultReply, sendSmartDmAnswer, sendWelcome } from "./dm-answers";
import { checkFollow } from "./follow-gate";
import { handleLeadAnswer } from "./lead";
import { followPrompt } from "./messages";
import { deliverOrAskForLead, quickReplyOptions } from "./reveal";
import { CAMPAIGN_INCLUDE, formatError, knownName, LOG, logKey, readToken, type Campaign } from "./shared";

/*
 * A message to the account: a DM, a reply to or a mention in a story, an
 * ig.me link with a ref, or a click-to-DM ad. In order: record it, answer a
 * quick-reply tap or an awaited lead, run every campaign the message triggers,
 * and when none took a DM or story reply, let the account answer it itself.
 */

type MessageKind = NonNullable<ProcessMessageJob["kind"]>;

/** Kinds that are the trigger in themselves: there are no words to match. */
const TRIGGER_ONLY: ReadonlySet<MessageKind> = new Set(["story_mention", "referral", "ad"]);

export async function processMessage(job: Job<ProcessMessageJob>): Promise<void> {
  const { instagramAccountId, messageId, messageText, senderId } = job.data;
  const kind: MessageKind = job.data.kind ?? "dm";

  await recordReceived(job, kind);

  const { firstContact } = await recordInbound(instagramAccountId, senderId);
  if (await isAutomationPaused(instagramAccountId, senderId)) return;

  // A tap on one of our quick-reply buttons is answered, never keyword-matched on its title.
  if (job.data.quickReplyPayload?.startsWith("qr:")) {
    await handleQuickReply(instagramAccountId, senderId, job.data.quickReplyPayload);
    return;
  }

  // We asked them for an email or phone and the window is still open: this is the answer.
  if (kind === "dm") {
    const awaiting = await getAwaitingLead(instagramAccountId, senderId);
    if (awaiting && windowFromLastInbound(awaiting.since).open) {
      await handleLeadAnswer(instagramAccountId, senderId, messageText, awaiting);
      return;
    }
  }

  const campaigns = await prisma.automation.findMany({
    where: { ...triggerFilter(job.data, kind), isActive: true, instagramAccount: { instagramId: instagramAccountId } },
    include: CAMPAIGN_INCLUDE,
    orderBy: { createdAt: "asc" },
  });

  // An ad no campaign claims is still a message: run it again as a plain DM.
  if (kind === "ad" && campaigns.length === 0 && messageText) {
    await processMessage({ ...job, data: { ...job.data, kind: "dm" } } as Job<ProcessMessageJob>);
    return;
  }

  let matchedAny = false;
  for (const campaign of campaigns) {
    const { automation: version, variant } = await versionToSend(campaign);
    const match = TRIGGER_ONLY.has(kind) || version.matchAnyWord
      ? { matched: true, matchedKeyword: null }
      : matchKeywords(messageText, version.keywords, version.wholeWordMatch);
    if (!match.matched) continue;
    matchedAny = true;

    const prepared = await prepareForContact(version, senderId);
    if (prepared) await answerWithCampaign(job, kind, prepared, variant, match.matchedKeyword);
  }

  if (!matchedAny && (kind === "dm" || kind === "story_reply") && !job.data.quickReplyPayload) {
    if (await sendSmartDmAnswer(instagramAccountId, senderId, messageText, messageId, (id) => handOver(job, kind, id))) return;
    if (kind !== "dm") return;
    if (firstContact) await sendWelcome(instagramAccountId, senderId);
    else await sendDefaultReply(instagramAccountId, senderId);
  }
}

/**
 * What they asked for in the chat, sent there: the campaign's own DM, with its
 * follow gate, limits and log. Never throws: the answer already went, and a
 * retried job would say it twice.
 */
async function handOver(job: Job<ProcessMessageJob>, kind: MessageKind, campaignId: string): Promise<void> {
  try {
    const campaign = await prisma.automation.findFirst({
      where: { id: campaignId, isActive: true, instagramAccount: { instagramId: job.data.instagramAccountId } },
      include: CAMPAIGN_INCLUDE,
    });
    if (!campaign) return;
    const { automation: version, variant } = await versionToSend(campaign);
    const prepared = await prepareForContact(version, job.data.senderId);
    if (prepared) await answerWithCampaign(job, kind, prepared, variant, null);
  } catch (error) {
    console.log(`${LOG} Resource not handed over in the chat:`, formatError(error));
  }
}

/** The message on the event spine, when the account is ours. */
async function recordReceived(job: Job<ProcessMessageJob>, kind: MessageKind): Promise<void> {
  const { instagramAccountId, messageId, messageText, senderId, ref, adId, quickReplyPayload } = job.data;
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { id: true, workspaceId: true },
  });
  if (!account) return;
  await recordEvent({
    workspaceId: account.workspaceId,
    type: "message.received",
    key: `msg:${messageId}`,
    occurredAt: new Date(job.timestamp ?? Date.now()),
    actor: "person",
    origin: "meta.webhook",
    instagramAccountId: account.id,
    igsid: senderId,
    mediaKind: kind === "story_reply" || kind === "story_mention" ? "story" : null,
    // An ig.me link's ref names who sent them: a collab partner, a placement.
    partner: kind === "referral" || kind === "ad" ? (ref ?? null) : null,
    data: {
      kind,
      message_id: messageId,
      ...(messageText ? { text: messageText.slice(0, 2000) } : {}),
      ...(adId ? { ad_id: adId } : {}),
      ...(quickReplyPayload ? { quick_reply: true } : {}),
    },
  });
}

/**
 * Which campaigns this kind of message can trigger; each kind has its own switch.
 * A ref link names its campaign. An ad matches a campaign with that ref, a
 * campaign listing that ad, or one taking any ad (an empty list).
 */
function triggerFilter(data: ProcessMessageJob, kind: MessageKind): Prisma.AutomationWhereInput {
  switch (kind) {
    case "story_mention":
      return { storyMentionTriggerEnabled: true };
    case "story_reply":
      return { storyReplyTriggerEnabled: true };
    case "referral":
      return { refKey: data.ref ?? "" };
    case "ad":
      return {
        OR: [
          ...(data.ref ? [{ refKey: data.ref }] : []),
          { adTriggerEnabled: true, adIds: { isEmpty: true } },
          ...(data.adId ? [{ adTriggerEnabled: true, adIds: { has: data.adId } }] : []),
        ],
      };
    default:
      return { dmTriggerEnabled: true };
  }
}

/** How the message reads in the delivery log; kinds without text get a description. */
function loggedText(data: ProcessMessageJob, kind: MessageKind): string {
  switch (kind) {
    case "referral":
      return `(opened ig.me link, ref ${data.ref})`;
    case "ad":
      return `(from ad ${data.adId ?? ""}) ${data.messageText}`.trim();
    case "story_mention":
      return "(mentioned you in their story)";
    case "story_reply":
      return `(story reply) ${data.messageText}`;
    default:
      return data.messageText;
  }
}

/**
 * One campaign's answer to the message, logged once per campaign and message:
 * a retried job never sends a second DM, and a send that failed throws so the
 * job retries.
 */
async function answerWithCampaign(
  job: Job<ProcessMessageJob>,
  kind: MessageKind,
  campaign: Campaign,
  variant: number,
  matchedKeyword: string | null
): Promise<void> {
  const { senderId, messageId } = job.data;
  const key = logKey(campaign.id, `dm:${messageId}`);

  const existing = await prisma.dmLog.findUnique({ where: key });
  if (existing?.status === "SENT" || existing?.status === "SKIPPED_PLAN_LIMIT") return;

  const logBase = {
    workspaceId: campaign.workspaceId,
    automationId: campaign.id,
    instagramAccountId: campaign.instagramAccountId,
    commenterId: senderId,
    commentText: loggedText(job.data, kind),
    commentId: key.automationId_commentId.commentId,
    matchedKeyword,
  };
  /** Records why nothing went out. */
  const settle = (outcome: { status: "FAILED" | "SKIPPED_PLAN_LIMIT"; errorMessage: string }) =>
    prisma.dmLog.upsert({ where: key, create: { ...logBase, ...outcome }, update: outcome });

  if (!campaign.instagramAccount.accessToken) {
    await settle({ status: "FAILED", errorMessage: "No Instagram access token available" });
    return;
  }
  const accessToken = readToken(campaign.instagramAccount.accessToken);
  if (!accessToken) {
    await settle({ status: "FAILED", errorMessage: "Failed to decrypt Instagram access token" });
    return;
  }

  // The messages webhook carries only the sender's id; a name from an earlier
  // interaction keeps {username} rendering.
  const commenterName = await knownName(campaign.id, senderId);

  // Follow gate, fail-closed: anyone not confirmed as a follower, including when
  // Instagram cannot say, gets the prompt instead of the link. This is first
  // contact, like a comment. Only a button tap, where the person already claims
  // to follow, may fail open.
  const promptToFollow = campaign.requireFollow && (await checkFollow(campaign, accessToken, senderId)) !== true;

  const usage = await reserveWorkspaceDMSend(campaign.workspaceId);
  if (!usage.allowed) {
    await settle({ status: "SKIPPED_PLAN_LIMIT", errorMessage: `Monthly DM limit reached (${usage.limit})` });
    return;
  }

  try {
    if (promptToFollow) {
      const prompt = followPrompt(campaign, commenterName, "dm");
      await sendDirectMessageWithButton(
        accessToken,
        campaign.instagramAccount.instagramId,
        senderId,
        prompt.text,
        prompt.button,
        prompt.payload
      );
    } else {
      // The link (or the lead question), then quick replies and follow-ups.
      await deliverOrAskForLead(accessToken, campaign, senderId, commenterName, "message trigger");
    }
    const now = new Date();
    await prisma.dmLog.upsert({
      where: key,
      create: { ...logBase, commenterName, status: "SENT", dmSentAt: now, variant },
      update: { status: "SENT", dmSentAt: now, errorMessage: null, variant },
    });
    await afterSent(campaign, senderId);
  } catch (error) {
    await releaseWorkspaceDMReservation(campaign.workspaceId, usage.periodStart);
    const failure = { status: "FAILED" as const, attempts: job.attemptsMade + 1, errorMessage: formatError(error) };
    await prisma.dmLog.upsert({ where: key, create: { ...logBase, commenterName, ...failure }, update: failure });
    throw error;
  }
}

/**
 * A tap on a quick-reply option (payload `qr:<campaign>:<index>`): the option's
 * reply goes back, and an option that starts another campaign runs that
 * campaign's DM in this open conversation. False when the tap matches nothing.
 */
export async function handleQuickReply(instagramAccountId: string, senderId: string, payload: string): Promise<boolean> {
  const [, campaignId, index] = payload.split(":");
  const campaign = await prisma.automation.findFirst({
    where: { id: campaignId, isActive: true },
    include: { instagramAccount: true },
  });
  const option = campaign ? quickReplyOptions(campaign)[Number(index)] : undefined;
  if (!campaign?.instagramAccount.accessToken || campaign.instagramAccount.instagramId !== instagramAccountId || !option?.reply) {
    return false;
  }
  const accessToken = decryptToken(campaign.instagramAccount.accessToken);
  await sendDirectMessage(accessToken, instagramAccountId, senderId, option.reply);

  if (!option.campaignId) return true;
  const next = await prisma.automation.findFirst({
    where: { id: option.campaignId, isActive: true, instagramAccountId: campaign.instagramAccountId },
    include: CAMPAIGN_INCLUDE,
  });
  if (next) {
    const prepared = await prepareForContact((await versionToSend(next)).automation, senderId);
    if (prepared) await deliverOrAskForLead(accessToken, prepared, senderId, null, "quick reply chain");
    await afterSent(next, senderId);
  }
  return true;
}
