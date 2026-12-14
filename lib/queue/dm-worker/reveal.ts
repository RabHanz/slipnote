import { sendDirectMessage, sendDirectMessageWithLinkButton, sendQuickReplies, sendTypingOn } from "@/lib/meta/client";
import { setAwaitingLead } from "@/lib/contacts";
import { renderMessageWithoutLink, renderMessageWithTracking } from "@/lib/tracking/message";
import { startFollowUps } from "./follow-up";
import { leadQuestion, linkMessage, sendButtonsOrInline, sendCardsIfAny, sendFiles } from "./messages";
import { formatError, LOG, type Campaign } from "./shared";

/*
 * The reveal: a campaign's link, files and cards sent as direct messages in a
 * conversation the person already opened (a button tap, a DM, a lead answer).
 * A comment's first answer is a private reply instead (comment-answer.ts).
 */

type QuickReplyOption = { title: string; reply: string; campaignId?: string };

/** The campaign's quick-reply buttons as stored. */
export function quickReplyOptions(campaign: { quickReplies: unknown }): QuickReplyOption[] {
  return (campaign.quickReplies as QuickReplyOption[] | null) ?? [];
}

/** Deliver the campaign's message, then its files and cards, each best effort after the text. */
export async function sendReveal(
  accessToken: string,
  campaign: Campaign,
  userId: string,
  commenterName: string | null,
  context: string
): Promise<void> {
  const igId = campaign.instagramAccount.instagramId;
  await sendTypingOn(accessToken, igId, userId).catch(() => undefined);
  await sendRevealText(accessToken, campaign, userId, commenterName, context);
  await sendFiles(accessToken, igId, userId, campaign.dmAttachments, context);
  await sendCardsIfAny(accessToken, igId, userId, campaign.dmCards, context);
}

async function sendRevealText(
  accessToken: string,
  campaign: Campaign,
  userId: string,
  commenterName: string | null,
  context: string
): Promise<void> {
  const igId = campaign.instagramAccount.instagramId;
  if (campaign.trackedLinks.length === 0) {
    const text = renderMessageWithTracking({ message: campaign.dmMessage, commenterName, trackedLinks: campaign.trackedLinks });
    await sendDirectMessage(accessToken, igId, userId, text);
    return;
  }
  const { body, buttons, inline } = linkMessage(campaign, commenterName);
  await sendButtonsOrInline(
    () => sendDirectMessageWithLinkButton(accessToken, igId, userId, body, buttons),
    () => sendDirectMessage(accessToken, igId, userId, inline),
    context
  );
}

/**
 * What follows the link in an open conversation: the quick-reply question (if
 * the campaign has one), then the first follow-up as its own delayed job.
 */
export async function afterReveal(
  accessToken: string,
  campaign: Campaign,
  userId: string,
  commenterName: string | null
): Promise<void> {
  const options = quickReplyOptions(campaign);
  if (campaign.quickReplyQuestion?.trim() && options.length > 0) {
    try {
      await sendQuickReplies(
        accessToken,
        campaign.instagramAccount.instagramId,
        userId,
        renderMessageWithoutLink({ message: campaign.quickReplyQuestion, commenterName }),
        options.map((option, i) => ({ title: option.title, payload: `qr:${campaign.id}:${i}` }))
      );
    } catch (error) {
      console.log(`${LOG} Quick replies not sent:`, formatError(error));
    }
  }
  await startFollowUps(campaign, userId, commenterName);
}

/**
 * Send the campaign's link, or, when it captures leads, ask for the email or
 * phone first; the answer comes back as a DM (lead.ts).
 */
export async function deliverOrAskForLead(
  accessToken: string,
  campaign: Campaign,
  userId: string,
  commenterName: string | null,
  context: string
): Promise<void> {
  if (campaign.leadCaptureEnabled) {
    await sendDirectMessage(accessToken, campaign.instagramAccount.instagramId, userId, leadQuestion(campaign, commenterName));
    await setAwaitingLead(campaign.instagramAccountId, userId, campaign.id);
    return;
  }
  await sendReveal(accessToken, campaign, userId, commenterName, context);
  await afterReveal(accessToken, campaign, userId, commenterName);
}
