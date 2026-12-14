import { graphRequest, graphUrl } from "./graph";

/**
 * Sending on Instagram's messaging API: private replies to comments, direct
 * messages by Instagram-scoped id, and the richer message kinds (buttons,
 * quick replies, cards, attachments, typing). Meta's length limits are applied
 * here so a caller can never have a send refused for an over-long title.
 */

/** What Meta answers for every message it accepts. */
export interface SentMessage {
  recipient_id: string;
  message_id: string;
}

/** A tappable button: a link that opens `url`, or a postback that comes back to us carrying `payload`. */
export type LinkButton = { title: string; url: string } | { title: string; payload: string };

export interface Card {
  title: string;
  subtitle?: string;
  imageUrl?: string;
  url?: string;
  buttonLabel?: string;
}

// Meta's limits.
const TEMPLATE_TEXT_MAX = 640;
const BUTTON_TITLE_MAX = 20;
const BUTTONS_MAX = 3;
const QUICK_REPLY_TEXT_MAX = 1000;
const QUICK_REPLIES_MAX = 13;
const CARDS_MAX = 10;
const CARD_TEXT_MAX = 80;

/** A private reply goes to the comment; everything else to the person's Instagram-scoped id. */
type Recipient = { comment_id: string } | { id: string };

const toComment = (commentId: string): Recipient => ({ comment_id: commentId });
const toPerson = (userId: string): Recipient => ({ id: userId });

function postToMessages<T = SentMessage>(accessToken: string, instagramAccountId: string, body: object): Promise<T> {
  return graphRequest<T>(graphUrl(`${instagramAccountId}/messages`), { method: "POST", bearer: accessToken, body });
}

function send(accessToken: string, instagramAccountId: string, recipient: Recipient, message: object) {
  return postToMessages(accessToken, instagramAccountId, { recipient, message });
}

const fitTitle = (title: string) => title.slice(0, BUTTON_TITLE_MAX);

/** Text with buttons under it: Meta's button template. */
function buttonTemplate(text: string, buttons: object[]) {
  return {
    attachment: {
      type: "template",
      payload: { template_type: "button", text: text.slice(0, TEMPLATE_TEXT_MAX), buttons },
    },
  };
}

function postbackButton(title: string, payload: string) {
  return { type: "postback", title: fitTitle(title), payload };
}

function toTemplateButtons(buttons: LinkButton[]) {
  return buttons
    .slice(0, BUTTONS_MAX)
    .map((button) =>
      "url" in button
        ? { type: "web_url", url: button.url, title: fitTitle(button.title) }
        : { type: "postback", payload: button.payload, title: fitTitle(button.title) }
    );
}

/** Plain text, privately, to the person who wrote a comment. */
export function sendPrivateReply(accessToken: string, instagramAccountId: string, commentId: string, message: string) {
  return send(accessToken, instagramAccountId, toComment(commentId), { text: message });
}

/**
 * A private reply with one postback button. Tapping it opens the chat and
 * sends us a `messaging_postbacks` webhook carrying `payload`, which is how
 * the follow-up message gets delivered.
 */
export function sendPrivateReplyWithButton(
  accessToken: string,
  instagramAccountId: string,
  commentId: string,
  text: string,
  buttonTitle: string,
  payload: string
) {
  return send(accessToken, instagramAccountId, toComment(commentId), buttonTemplate(text, [postbackButton(buttonTitle, payload)]));
}

/**
 * A private reply with up to three link or postback buttons: for campaigns
 * with no opening message, the full message goes straight to the comment.
 */
export function sendPrivateReplyWithLinkButton(
  accessToken: string,
  instagramAccountId: string,
  commentId: string,
  text: string,
  buttons: LinkButton[]
) {
  return send(accessToken, instagramAccountId, toComment(commentId), buttonTemplate(text, toTemplateButtons(buttons)));
}

/** Plain text in an open chat. */
export function sendDirectMessage(accessToken: string, instagramAccountId: string, userId: string, message: string) {
  return send(accessToken, instagramAccountId, toPerson(userId), { text: message });
}

/** A chat message with one postback button, e.g. asking again while we wait for a follow. */
export function sendDirectMessageWithButton(
  accessToken: string,
  instagramAccountId: string,
  userId: string,
  text: string,
  buttonTitle: string,
  payload: string
) {
  return send(accessToken, instagramAccountId, toPerson(userId), buttonTemplate(text, [postbackButton(buttonTitle, payload)]));
}

/** A chat message with up to three buttons: links read cleaner as buttons than as raw URLs. */
export function sendDirectMessageWithLinkButton(
  accessToken: string,
  instagramAccountId: string,
  userId: string,
  text: string,
  buttons: LinkButton[]
) {
  return send(accessToken, instagramAccountId, toPerson(userId), buttonTemplate(text, toTemplateButtons(buttons)));
}

/** A public reply under a comment, on the post itself. */
export function sendCommentReply(accessToken: string, commentId: string, message: string): Promise<{ id: string }> {
  return graphRequest(graphUrl(`${commentId}/replies`), { method: "POST", bearer: accessToken, body: { message } });
}

/**
 * One image, video, audio clip or PDF by URL. Meta fetches the file itself,
 * so the URL must be public (our /m/<token>/<name> route is).
 */
export function sendAttachment(
  accessToken: string,
  instagramAccountId: string,
  userId: string,
  attachment: { type: "image" | "video" | "audio" | "file"; url: string }
) {
  return send(accessToken, instagramAccountId, toPerson(userId), {
    attachment: { type: attachment.type, payload: { url: attachment.url } },
  });
}

/** Text with up to 13 quick-reply chips. A tap comes back as a message carrying the chip's payload. */
export function sendQuickReplies(
  accessToken: string,
  instagramAccountId: string,
  userId: string,
  text: string,
  options: { title: string; payload: string }[]
) {
  return send(accessToken, instagramAccountId, toPerson(userId), {
    text: text.slice(0, QUICK_REPLY_TEXT_MAX),
    quick_replies: options
      .slice(0, QUICK_REPLIES_MAX)
      .map((option) => ({ content_type: "text", title: fitTitle(option.title), payload: option.payload })),
  });
}

/** One card, or a swipeable gallery of up to 10 (Meta's generic template). A card with a URL opens it on tap. */
export function sendCards(accessToken: string, instagramAccountId: string, userId: string, cards: Card[]) {
  const elements = cards.slice(0, CARDS_MAX).map((card) => ({
    title: card.title.slice(0, CARD_TEXT_MAX),
    ...(card.subtitle ? { subtitle: card.subtitle.slice(0, CARD_TEXT_MAX) } : {}),
    ...(card.imageUrl ? { image_url: card.imageUrl } : {}),
    ...(card.url
      ? {
          default_action: { type: "web_url", url: card.url },
          buttons: [{ type: "web_url", url: card.url, title: fitTitle(card.buttonLabel || "Open") }],
        }
      : {}),
  }));
  return send(accessToken, instagramAccountId, toPerson(userId), {
    attachment: { type: "template", payload: { template_type: "generic", elements } },
  });
}

/** "typing…" in their chat before a message, the way a person would. */
export function sendTypingOn(accessToken: string, instagramAccountId: string, userId: string) {
  return postToMessages<{ recipient_id: string }>(accessToken, instagramAccountId, {
    recipient: toPerson(userId),
    sender_action: "typing_on",
  });
}

/**
 * Whether someone (by Instagram-scoped id) follows the account. Meta answers
 * only for people in an open conversation, e.g. after a private reply or a
 * button tap; any failure or a missing field is `null`, so the caller decides
 * what an unverifiable follow means.
 */
export async function getUserFollowStatus(accessToken: string, recipientId: string): Promise<boolean | null> {
  try {
    const profile = await graphRequest<{ is_user_follow_business?: unknown }>(
      graphUrl(recipientId, { fields: "is_user_follow_business" }),
      { bearer: accessToken }
    );
    return typeof profile.is_user_follow_business === "boolean" ? profile.is_user_follow_business : null;
  } catch {
    return null;
  }
}
