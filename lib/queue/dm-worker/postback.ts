import type { Job } from "bullmq";
import { prisma } from "@/lib/db/client";
import { sendDirectMessage, sendDirectMessageWithButton } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { releaseWorkspaceDMReservation, reserveWorkspaceDMSend } from "@/lib/billing/usage";
import { isAutomationPaused, recordInbound } from "@/lib/contacts";
import { prepareForContact } from "@/lib/flow-steps";
import type { ProcessPostbackJob } from "../client";
import { afterSent, versionToSend } from "./campaign";
import { checkFollow } from "./follow-gate";
import { FILES_PAYLOAD_PREFIX, followPrompt, sendCardsIfAny, sendFiles } from "./messages";
import { afterReveal, deliverOrAskForLead } from "./reveal";
import { CAMPAIGN_INCLUDE, formatError, knownName, LOG, logKey, readToken, type Campaign } from "./shared";

/*
 * A button tap in a conversation, or a "read" fallback: the person read the
 * opening DM without tapping, and the webhook layer replays it as a tap.
 * Payloads: icebreaker:<i>, menu:<i>, files:<campaign>, reveal:<campaign>,
 * followcheck:<campaign>. The sender's IGSID is the same id as their comment
 * author id, so the reply is a plain DM.
 */
export async function processPostback(job: Job<ProcessPostbackJob>): Promise<void> {
  const { instagramAccountId, userId, payload, fallback } = job.data;

  // A tap is the person acting, so it opens the window; a read fallback is not.
  if (!fallback) await recordInbound(instagramAccountId, userId);
  if (await isAutomationPaused(instagramAccountId, userId)) return;

  if (payload.startsWith("icebreaker:")) {
    await answerSavedItem(instagramAccountId, userId, "iceBreakers", Number(payload.slice("icebreaker:".length)));
    return;
  }
  if (payload.startsWith("menu:")) {
    await answerSavedItem(instagramAccountId, userId, "persistentMenu", Number(payload.slice("menu:".length)));
    return;
  }
  if (payload.startsWith(FILES_PAYLOAD_PREFIX)) {
    // A read fallback has no open window to send files into.
    if (!fallback) await answerFilesTap(instagramAccountId, userId, payload.slice(FILES_PAYLOAD_PREFIX.length));
    return;
  }

  const isFollowCheck = payload.startsWith("followcheck:");
  if (!isFollowCheck && !payload.startsWith("reveal:")) return;
  const automationId = payload.slice(payload.indexOf(":") + 1);
  await revealAfterTap(job.data, automationId, isFollowCheck);
}

/** An ice breaker's or a DM menu item's saved answer, trimmed; nothing when it is blank. */
async function answerSavedItem(
  instagramAccountId: string,
  userId: string,
  list: "iceBreakers" | "persistentMenu",
  index: number
): Promise<void> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: list === "iceBreakers" ? { accessToken: true, iceBreakers: true } : { accessToken: true, persistentMenu: true },
  });
  const items = (account as Record<string, unknown> | null)?.[list] as { answer?: string }[] | undefined;
  const answer = items?.[index]?.answer?.trim();
  if (!account?.accessToken || !answer) return;
  await sendDirectMessage(decryptToken(account.accessToken), instagramAccountId, userId, answer);
}

/** The active campaign a tap names, when it belongs to the tapped account and can send. */
async function tappedCampaign(automationId: string, instagramAccountId: string): Promise<{ campaign: Campaign; accessToken: string } | null> {
  const campaign = await prisma.automation.findFirst({
    where: { id: automationId, isActive: true },
    include: CAMPAIGN_INCLUDE,
  });
  if (!campaign || campaign.instagramAccount.instagramId !== instagramAccountId || !campaign.instagramAccount.accessToken) {
    return null;
  }
  return { campaign, accessToken: campaign.instagramAccount.accessToken };
}

/**
 * The opening DM's button: deliver the campaign's link (or its lead question).
 * Every tap sends again (one log row per person, `reveal:<igsid>`); a read
 * fallback sends only when no tap already did.
 */
async function revealAfterTap(tap: ProcessPostbackJob, automationId: string, isFollowCheck: boolean): Promise<void> {
  const { instagramAccountId, userId, fallback } = tap;
  const found = await tappedCampaign(automationId, instagramAccountId);
  if (!found) return;
  const { campaign } = found;

  const where = logKey(campaign.id, `reveal:${userId}`);
  if (fallback) {
    const earlier = await prisma.dmLog.findUnique({ where });
    if (earlier?.status === "SENT") return;
  }

  // {username} from the opening DM's log row for this person, if there is one.
  const commenterName = await knownName(campaign.id, userId);
  const accessToken = readToken(found.accessToken);
  if (accessToken === null) return;

  // Follow gate before the link. A non-follower who tapped `followcheck:` gets
  // the prompt again (no quota spent); on a read fallback a non-follower is
  // skipped silently, so the gate cannot be bypassed by reading and waiting.
  // Following, or unverifiable (null), delivers: fail-open after a tap, so a
  // real follower is never trapped.
  if ((isFollowCheck || fallback) && campaign.requireFollow) {
    const follows = await checkFollow(campaign, accessToken, userId);
    if (follows === false) {
      if (!fallback) await promptToFollowAgain(accessToken, campaign, userId, commenterName);
      return;
    }
  }

  const row = {
    workspaceId: campaign.workspaceId,
    automationId: campaign.id,
    instagramAccountId: campaign.instagramAccountId,
    commenterId: userId,
    commenterName,
    commentText: "(button tap)",
    commentId: `reveal:${userId}`,
  };

  const usage = await reserveWorkspaceDMSend(campaign.workspaceId);
  if (!usage.allowed) {
    await prisma.dmLog.upsert({
      where,
      create: { ...row, status: "SKIPPED_PLAN_LIMIT", errorMessage: `Monthly DM limit reached (${usage.limit})` },
      update: { status: "SKIPPED_PLAN_LIMIT" },
    });
    return;
  }

  try {
    // The opening DM was a private reply, which carries text only; its files
    // go now that the tap has opened the conversation.
    await sendFiles(accessToken, instagramAccountId, userId, campaign.openingDmAttachments, "opening DM");
    const { automation: version, variant } = await versionToSend(campaign);
    const prepared = await prepareForContact(version, userId);
    if (prepared) await deliverOrAskForLead(accessToken, prepared, userId, commenterName, "postback");
    await afterSent(campaign, userId);
    await prisma.dmLog.upsert({
      where,
      create: { ...row, status: "SENT", dmSentAt: new Date(), variant },
      update: { status: "SENT", dmSentAt: new Date(), errorMessage: null, variant },
    });
  } catch (error) {
    await releaseWorkspaceDMReservation(campaign.workspaceId, usage.periodStart);

    // A read fallback only runs when the person read the opening DM and never
    // tapped, so they never messaged us and the 24-hour window is closed: Meta
    // rejects the send ("outside of allowed window"). That is the expected
    // outcome, not a failure the owner can act on, so it is neither logged as
    // FAILED nor retried against a window that cannot reopen on its own. It
    // still delivers when it can: the person replied by typing instead of tapping.
    if (fallback) {
      console.log(`${LOG} Read fallback not delivered (messaging window closed):`, formatError(error));
      return;
    }
    await prisma.dmLog.upsert({
      where,
      create: { ...row, status: "FAILED", errorMessage: formatError(error) },
      update: { status: "FAILED", errorMessage: formatError(error) },
    });
    throw error;
  }
}

/** The "follow first" prompt again, as a DM. Best effort: they can tap again. */
async function promptToFollowAgain(accessToken: string, campaign: Campaign, userId: string, commenterName: string | null) {
  const prompt = followPrompt(campaign, commenterName, "comment");
  try {
    await sendDirectMessageWithButton(accessToken, campaign.instagramAccount.instagramId, userId, prompt.text, prompt.button, prompt.payload);
  } catch (error) {
    console.log(`${LOG} Failed to re-send follow prompt:`, formatError(error));
  }
}

/**
 * The files button of a comment campaign's private reply: the tap opened the
 * conversation, so the files and cards go now, then the quick replies and
 * follow-ups that need an open conversation.
 */
async function answerFilesTap(instagramAccountId: string, userId: string, automationId: string): Promise<void> {
  const found = await tappedCampaign(automationId, instagramAccountId);
  if (!found) return;
  const { campaign } = found;
  const accessToken = readToken(found.accessToken);
  if (accessToken === null) return;

  const commenterName = await knownName(campaign.id, userId);
  const files = await sendFiles(accessToken, instagramAccountId, userId, campaign.dmAttachments, "files button");
  const cards = await sendCardsIfAny(accessToken, instagramAccountId, userId, campaign.dmCards, "files button");
  const sent = files + (cards ? 1 : 0) > 0;
  const outcome = { status: sent ? "SENT" : "FAILED", errorMessage: sent ? null : "No file could be sent" } as const;
  await prisma.dmLog.upsert({
    where: logKey(campaign.id, `files:${userId}`),
    create: {
      workspaceId: campaign.workspaceId,
      automationId: campaign.id,
      instagramAccountId: campaign.instagramAccountId,
      commenterId: userId,
      commenterName,
      commentText: "(files button tap)",
      commentId: `files:${userId}`,
      ...outcome,
      dmSentAt: sent ? new Date() : null,
    },
    update: { ...outcome, dmSentAt: sent ? new Date() : undefined },
  });
  await afterReveal(accessToken, campaign, userId, commenterName);
}
