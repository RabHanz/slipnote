import { RateLimitError, sendAttachment, sendCards, TokenExpiredError, type Card } from "@/lib/meta/client";
import { LEAD_PROMPT_DEFAULT, leadKindOf } from "@/lib/leads";
import { attachmentsOf } from "@/lib/media";
import { buildTrackedUrl, renderMessageWithoutLink, renderMessageWithTracking } from "@/lib/tracking/message";
import { formatError, LOG, type TrackedLink } from "./shared";

/** A smart reply's opening line, set above the campaign's own words. */
export function withOpener(opener: string | null | undefined, text: string): string {
  return opener ? `${opener}\n\n${text}` : text;
}

// ─── Follow gate and lead questions ────────────────────────────────────────────

/**
 * The words of the "follow first" prompt when the campaign leaves them blank.
 * A comment's private reply and a button tap share one wording; a DM trigger
 * has its own.
 */
export const FOLLOW_PROMPT_DEFAULTS = {
  comment: {
    message: "one quick thing before i send it: follow the account, then tap the button and the link is yours",
    button: "i'm following",
  },
  dm: {
    message: "Almost there! Follow me and tap the button below to grab your link 💛",
    button: "I'm following ✅",
  },
} as const;

/** The button tapped after following; the tap re-checks the follow before revealing. */
export const followCheckPayload = (automationId: string) => `followcheck:${automationId}`;
export const revealPayload = (automationId: string) => `reveal:${automationId}`;

/** The follow prompt for this person: its text, its button title and the re-check payload. */
export function followPrompt(
  campaign: { id: string; followPromptMessage: string | null; followPromptButtonLabel: string | null },
  commenterName: string | null | undefined,
  wording: keyof typeof FOLLOW_PROMPT_DEFAULTS
): { text: string; button: string; payload: string } {
  const defaults = FOLLOW_PROMPT_DEFAULTS[wording];
  return {
    text: renderMessageWithoutLink({ message: campaign.followPromptMessage || defaults.message, commenterName }),
    button: campaign.followPromptButtonLabel || defaults.button,
    payload: followCheckPayload(campaign.id),
  };
}

/** The question asking for the email or phone, in the campaign's words or the default for its kind. */
export function leadQuestion(
  campaign: { leadCaptureType: string; leadCapturePrompt: string | null },
  commenterName: string | null | undefined
): string {
  const kind = leadKindOf(campaign.leadCaptureType);
  return renderMessageWithoutLink({ message: campaign.leadCapturePrompt || LEAD_PROMPT_DEFAULT[kind], commenterName });
}

// ─── Links ─────────────────────────────────────────────────────────────────────

/** Meta's limit on buttons in one button template. */
export const MAX_BUTTONS = 3;

/**
 * The tappable link buttons for a DM. The first link uses the campaign's
 * `linkButtonLabel`; each additional link uses its own stored `label`.
 */
export function linkButtons(links: TrackedLink[], primaryLabel: string | null): { title: string; url: string }[] {
  return links.slice(0, MAX_BUTTONS).map((link, index) => ({
    url: buildTrackedUrl(link.slug),
    title: (index === 0 ? primaryLabel : link.label) || link.label || "Open link",
  }));
}

/**
 * A DM whose links ride buttons: the text above the buttons, the buttons, and
 * the plain text to send instead when Meta rejects the button template (the
 * first link inline, any others on their own lines, so no link is lost).
 */
export function linkMessage(
  campaign: { dmMessage: string; linkButtonLabel: string | null; trackedLinks: TrackedLink[] },
  commenterName: string | null | undefined,
  opener?: string | null
): { body: string; buttons: { title: string; url: string }[]; inline: string } {
  const { dmMessage: message, trackedLinks } = campaign;
  const body = withOpener(opener, renderMessageWithoutLink({ message, commenterName }) || "Here's your link:");
  const firstInline = renderMessageWithTracking({ message, commenterName, trackedLinks }) || body;
  const extraUrls = trackedLinks.slice(1).map((link) => buildTrackedUrl(link.slug));
  return {
    body,
    buttons: linkButtons(trackedLinks, campaign.linkButtonLabel),
    inline: extraUrls.length > 0 ? `${firstInline}\n${extraUrls.join("\n")}` : firstInline,
  };
}

// Meta rejections that a plain-text retry cannot fix: the send was refused for
// the conversation, not for the button template. Retrying as text just burns
// the attempt and, worse, overwrites the real error with a misleading one
// ("invalid for a private reply", because the first attempt already used up the
// comment's single allowed private reply).
const CONVERSATION_REJECTIONS = [/outside of allowed window/i, /invalid for a private reply/i, /requested user cannot be found/i];

/** True when Meta refused the button template itself, so the same words as plain text may still go. */
export function isTemplateRejection(error: unknown): boolean {
  if (error instanceof TokenExpiredError || error instanceof RateLimitError) return false;
  const message = error instanceof Error ? error.message : "";
  return !CONVERSATION_REJECTIONS.some((pattern) => pattern.test(message));
}

/**
 * Send with buttons; when Meta rejects the template, send the plain text
 * instead. Any other rejection, or a failed text retry, throws the original
 * button error: it is the real reason, and the retry's error would hide it.
 */
export async function sendButtonsOrInline(
  sendButtons: () => Promise<unknown>,
  sendInline: () => Promise<unknown>,
  context?: string
): Promise<void> {
  try {
    await sendButtons();
  } catch (buttonError) {
    if (!isTemplateRejection(buttonError)) throw buttonError;
    const where = context ? ` in ${context}` : "";
    console.log(`${LOG} Button template rejected${where}, falling back to inline link:`, formatError(buttonError));
    try {
      await sendInline();
    } catch {
      throw buttonError;
    }
  }
}

// ─── Files and cards ───────────────────────────────────────────────────────────

/** Payload of the button that fetches a comment campaign's files. */
export const FILES_PAYLOAD_PREFIX = "files:";
const DEFAULT_FILES_BUTTON = "Send it here";

/**
 * A private reply carries text only, so a campaign with files or cards gets a
 * button that fetches them once tapped (the tap opens the conversation).
 */
export function filesButton(campaign: {
  id: string;
  dmAttachments?: unknown;
  dmCards?: unknown;
  attachmentButtonLabel?: string | null;
}): { title: string; payload: string } | null {
  const hasCards = Array.isArray(campaign.dmCards) && campaign.dmCards.length > 0;
  if (attachmentsOf(campaign.dmAttachments).length === 0 && !hasCards) return null;
  return {
    title: campaign.attachmentButtonLabel?.trim() || DEFAULT_FILES_BUTTON,
    payload: `${FILES_PAYLOAD_PREFIX}${campaign.id}`,
  };
}

/**
 * Send a message's files, one message each, in an open conversation. A file
 * that fails is logged and skipped: the text before it already went, and a
 * retry of the whole job would send that text twice. Returns how many went.
 */
export async function sendFiles(
  accessToken: string,
  instagramAccountId: string,
  userId: string,
  files: unknown,
  context: string
): Promise<number> {
  let sent = 0;
  for (const file of attachmentsOf(files)) {
    try {
      await sendAttachment(accessToken, instagramAccountId, userId, file);
      sent += 1;
    } catch (error) {
      console.log(`${LOG} File not sent in ${context} (${file.type} ${file.url}):`, formatError(error));
    }
  }
  return sent;
}

/** A card or gallery after the link; best effort, like files. True when it went. */
export async function sendCardsIfAny(
  accessToken: string,
  instagramAccountId: string,
  userId: string,
  cards: unknown,
  context: string
): Promise<boolean> {
  const titled = (Array.isArray(cards) ? (cards as Card[]) : []).filter((card) => card?.title?.trim());
  if (titled.length === 0) return false;
  try {
    await sendCards(accessToken, instagramAccountId, userId, titled);
    return true;
  } catch (error) {
    console.log(`${LOG} Cards not sent in ${context}:`, formatError(error));
    return false;
  }
}
