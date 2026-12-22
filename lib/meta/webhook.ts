/**
 * Instagram webhook intake: signature verification and parsing of the raw
 * payload into the events the route queues.
 *
 * Every parser that leads to an answer drops anything the connected account did
 * itself (its own comments, echoes, self-messages): acting on those would make
 * the account reply to itself. parseTouchEvents reads exactly those, for the
 * person's timeline only; nothing is ever sent because of one.
 *
 * Adding a new signal is one small parser: map `feedChanges(payload, fields)`
 * (for `changes`) or `inboundMessaging(payload)` (for `messaging` items sent by
 * someone else) through `collect`, returning an event or nothing per item, then
 * call it from the route.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

// ---------------------------------------------------------------------------
// Signature
// ---------------------------------------------------------------------------

/**
 * The secrets a webhook may be signed with. Instagram-Login apps sign with the
 * Instagram app secret and Facebook-Login apps with the Facebook one. Both belong
 * to the same app, so a match on either is accepted rather than guessing which
 * one Meta used for this app type.
 */
function signingSecrets(): string[] {
  const configured = [process.env.FACEBOOK_APP_SECRET, process.env.INSTAGRAM_APP_SECRET].filter(
    (secret): secret is string => Boolean(secret)
  );
  if (!configured.length) {
    throw new Error("FACEBOOK_APP_SECRET or INSTAGRAM_APP_SECRET is required to verify webhooks");
  }
  return configured;
}

/** `sha256=<hex HMAC of the body>`, the format of Meta's X-Hub-Signature-256 header. */
function expectedSignature(body: string, secret: string): Buffer {
  return Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
}

/**
 * Check Meta's signature header against the raw request body. A missing or
 * wrong signature is false; only a deployment with no app secret throws, since
 * that is a configuration error rather than a bad request.
 */
export function verifyWebhookSignature(payload: string, signature: string | null): boolean {
  if (!signature) return false;

  const received = Buffer.from(signature);
  return signingSecrets().some((secret) => {
    const expected = expectedSignature(payload, secret);
    // The expected length is public (a fixed-size digest), so checking it first
    // leaks nothing; timingSafeEqual itself demands equal lengths.
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
}

// ---------------------------------------------------------------------------
// Payload shape: only the fields we read
// ---------------------------------------------------------------------------

type Party = { id?: string };

/** How a thread was opened from outside: an ig.me `?ref=` link, or an ad (source "ADS"). */
type Referral = { ref?: string; source?: string; type?: string; ad_id?: string };

/** The value of a `comments` or `live_comments` feed change. */
type CommentValue = {
  id?: string;
  /** Older deliveries name the comment id this way. */
  comment_id?: string;
  text?: string;
  /** On a reply inside a thread: the comment it answers. */
  parent_id?: string;
  from?: Party & { username?: string };
  media?: Party & {
    /**
     * Sent when media_product_type is "AD": the ad copy has a media id of its
     * own, and this names the organic post it was boosted from.
     */
    original_media_id?: string;
    ad_id?: string;
    media_product_type?: string;
  };
  /** Older deliveries name the media id this way. */
  media_id?: string;
};

/** Message flags for things we never act on. */
const IGNORED_MESSAGE_FLAGS = ["is_echo", "is_deleted", "is_unsupported"] as const;

type InboundMessage = Partial<Record<(typeof IGNORED_MESSAGE_FLAGS)[number], boolean>> & {
  mid?: string;
  text?: string;
  attachments?: { type?: string; payload?: { url?: string; title?: string; generic?: { elements?: { title?: string; subtitle?: string }[] } } }[];
  /** Present on a reply to one of the account's stories. */
  reply_to?: { mid?: string; story?: Party & { url?: string } };
  /** Present when the person tapped one of our quick-reply buttons. */
  quick_reply?: { payload?: string };
  /** Present on the first message after a Click-to-Instagram-Direct ad. */
  referral?: Referral;
};

/** One `messaging` item; which keys are set says what happened. */
type MessagingItem = {
  sender?: Party;
  recipient?: Party;
  timestamp?: number;
  message?: InboundMessage;
  /** A tap on a button of a message we sent. */
  postback?: { mid?: string; title?: string; payload?: string };
  /** An ig.me link with `?ref=` opened a thread that already existed. */
  referral?: Referral;
  /** A read receipt. */
  read?: { watermark?: number; seq?: number };
};

type Entry = {
  /** The connected Instagram account this entry is for. */
  id: string;
  time: number;
  changes?: { field: string; value: CommentValue }[];
  messaging?: MessagingItem[];
};

type WebhookPayload = { object: string; entry: Entry[] };

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** Every event names the connected account it arrived for. */
interface AccountEvent {
  instagramAccountId: string;
}

export interface WebhookCommentEvent extends AccountEvent {
  commentId: string;
  commentText: string;
  commenterId: string;
  commenterName?: string;
  mediaId: string;
  /**
   * Only for a comment on an ad: the organic post the ad was made from.
   * Campaigns point at that post, so matching checks it alongside mediaId.
   */
  originalMediaId?: string;
  /** On a reply inside a thread: the comment it answers. */
  parentId?: string;
  /** A comment during an Instagram Live (field live_comments). */
  live?: boolean;
}

/** What kind of inbound message this is; each kind has its own trigger. */
export type MessageKind = "dm" | "story_reply" | "story_mention" | "referral" | "ad";

export interface WebhookMessageEvent extends AccountEvent {
  messageId: string;
  messageText: string;
  senderId: string;
  kind: MessageKind;
  quickReplyPayload?: string;
  ref?: string;
  adId?: string;
}

/**
 * Something said that needs no answer but belongs on the person's timeline: the
 * account's own reply under a comment (`reply`) or DM (`sent`), typed by hand or
 * by us; a photo or a shared reel with no words from them (`received`); a
 * message they took back (`unsent`).
 */
export interface WebhookTouchEvent extends AccountEvent {
  kind: "reply" | "sent" | "received" | "unsent";
  /** The comment's or the message's id. */
  id: string;
  text: string;
  /** What was sent when it was not plain words: ig_reel, image, template... */
  attachment?: string;
  /** The other side of the DM, by IGSID. */
  personIgsid?: string;
  /** A reply: the comment it answers, and the post. */
  parentId?: string;
  mediaId?: string;
  at: number;
}

/** An event about one person (by IGSID) in the account's DMs. */
interface PersonEvent extends AccountEvent {
  userId: string;
}

export interface WebhookPostbackEvent extends PersonEvent {
  payload: string;
  mid?: string;
}

export interface WebhookReadEvent extends PersonEvent {
  watermark?: number;
}

// ---------------------------------------------------------------------------
// Traversal shared by every parser
// ---------------------------------------------------------------------------

/** The entries of an Instagram payload; none for any other object type. */
function instagramEntries(payload: WebhookPayload): Entry[] {
  return payload.object === "instagram" ? (payload.entry ?? []) : [];
}

/** Feed changes of the given fields, with the account they belong to. */
function* feedChanges(payload: WebhookPayload, fields: ReadonlySet<string>) {
  for (const entry of instagramEntries(payload)) {
    for (const change of entry.changes ?? []) {
      if (fields.has(change.field)) yield { entry, field: change.field, value: change.value };
    }
  }
}

/**
 * Messaging items that have a sender and an account (the entry id, or the
 * recipient when the entry carries none) and were not sent by the account to
 * itself, which also covers echoes of its own actions.
 */
function* inboundMessaging(payload: WebhookPayload) {
  for (const entry of instagramEntries(payload)) {
    for (const item of entry.messaging ?? []) {
      const instagramAccountId = entry.id ?? item.recipient?.id;
      const senderId = item.sender?.id;
      if (instagramAccountId && senderId && senderId !== instagramAccountId) {
        yield { entry, item, instagramAccountId, senderId };
      }
    }
  }
}

/** Map each item to at most one event, in payload order. */
function collect<T, E>(items: Iterable<T>, toEvent: (item: T) => E | undefined): E[] {
  const out: E[] = [];
  for (const item of items) {
    const event = toEvent(item);
    if (event) out.push(event);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

const COMMENT_FIELDS: ReadonlySet<string> = new Set(["comments", "live_comments"]);
/** Every public "changes" field (docs/research/snapshots-2026-12-09/meta-webhook-fields.md). */
const KNOWN_CHANGE_FIELDS: ReadonlySet<string> = new Set([...COMMENT_FIELDS, "mentions", "story_insights"]);

/**
 * Meta's partner-only events (a follow, a share to story) arrive under field
 * names it does not document. The raw payload is kept in WebhookEvent; this
 * warning makes the first one easy to find.
 */
function warnOnUnknownFields(payload: WebhookPayload): void {
  for (const entry of instagramEntries(payload)) {
    for (const change of entry.changes ?? []) {
      if (change.field && !KNOWN_CHANGE_FIELDS.has(change.field)) {
        console.warn(`[webhook] Instagram sent a field Slipnote does not handle yet: ${change.field}`);
      }
    }
  }
}

/** Parse comments, including comments during a Live, on the account's media. */
export function parseCommentEvents(payload: WebhookPayload): WebhookCommentEvent[] {
  warnOnUnknownFields(payload);
  return collect(feedChanges(payload, COMMENT_FIELDS), ({ entry, field, value }) => {
    const instagramAccountId = entry.id;
    const commentId = value?.id ?? value?.comment_id;
    const mediaId = value?.media?.id ?? value?.media_id;
    const commenter = value?.from;
    if (!instagramAccountId || !commentId || !mediaId || !commenter?.id) return undefined;
    // Never answer the account's own comments or replies: Meta refuses a
    // private reply to yourself, so the job could only fail and retry.
    if (commenter.id === instagramAccountId) return undefined;

    // An ad's comments carry the ad's media id; keep the boosted post's id too.
    const boostedFrom = value.media?.original_media_id;

    return {
      instagramAccountId,
      commentId,
      commentText: value.text ?? "",
      commenterId: commenter.id,
      commenterName: commenter.username,
      mediaId,
      originalMediaId: boostedFrom === mediaId ? undefined : boostedFrom,
      ...(value.parent_id ? { parentId: value.parent_id } : {}),
      ...(field === "live_comments" ? { live: true } : {}),
    };
  });
}

/**
 * Parse button-tap postbacks (from an opening DM's button): who tapped, by
 * IGSID, and the payload we attached to the button.
 */
export function parsePostbackEvents(payload: WebhookPayload): WebhookPostbackEvent[] {
  return collect(inboundMessaging(payload), ({ item, instagramAccountId, senderId }) =>
    item.postback?.payload
      ? { instagramAccountId, userId: senderId, payload: item.postback.payload, mid: item.postback.mid }
      : undefined
  );
}

/**
 * Classify a message. When several markers are present the order decides: a
 * story mention, then an ad, then an ig.me ref link, then a story reply.
 */
function messageKind(message: InboundMessage, isMention: boolean): MessageKind {
  if (isMention) return "story_mention";
  if (message.referral?.source === "ADS") return "ad";
  if (message.referral?.ref) return "referral";
  if (message.reply_to?.story) return "story_reply";
  return "dm";
}

/**
 * Parse inbound DMs. They drive the keyword autoreply: someone messages the
 * account, and a campaign with `dmTriggerEnabled` whose keywords match replies.
 *
 * Dropped here so the worker never sees them: the account's own messages
 * (echoes, our autoreplies among them; one containing its own keyword would
 * otherwise trigger itself), deleted and unsupported messages, and messages
 * with no text unless they are a story mention or carry a referral.
 */
export function parseMessageEvents(payload: WebhookPayload): WebhookMessageEvent[] {
  return collect(
    inboundMessaging(payload),
    ({ entry, item, instagramAccountId, senderId }): WebhookMessageEvent | undefined => {
      const { message } = item;

      if (!message) {
        // Only a referral: an ig.me/m/<username>?ref=... link reopened a thread.
        // It has no message id, so build a stable one from who and when.
        const ref = item.referral?.ref;
        if (!ref) return undefined;
        const at = item.timestamp ?? entry.time;
        return { instagramAccountId, messageId: `ref_${senderId}_${at}`, messageText: "", senderId, kind: "referral", ref };
      }

      if (IGNORED_MESSAGE_FLAGS.some((flag) => message[flag])) return undefined;

      const messageText = message.text?.trim() ?? "";
      // Being mentioned in someone's story arrives as a DM with a story_mention
      // attachment and, usually, no text.
      const isMention = message.attachments?.some((a) => a.type === "story_mention") ?? false;
      const { mid, referral, quick_reply } = message;
      if (!mid || (!messageText && !isMention && !referral)) return undefined;

      return {
        instagramAccountId,
        messageId: mid,
        messageText,
        senderId,
        kind: messageKind(message, isMention),
        ...(quick_reply?.payload ? { quickReplyPayload: quick_reply.payload } : {}),
        ...(referral?.ref ? { ref: referral.ref } : {}),
        ...(referral?.ad_id ? { adId: referral.ad_id } : {}),
      };
    }
  );
}

/**
 * Parse DM read receipts. When someone reads an opening DM without tapping its
 * button, the route schedules the reveal after a grace period.
 */
export function parseReadEvents(payload: WebhookPayload): WebhookReadEvent[] {
  return collect(inboundMessaging(payload), ({ item, instagramAccountId, senderId }) =>
    item.read ? { instagramAccountId, userId: senderId, watermark: item.read.watermark } : undefined
  );
}

/** The words of an attachment: a template's text, or the caption of a shared post. */
function attachmentText(message: InboundMessage): string {
  const payload = message.attachments?.[0]?.payload;
  const cards = payload?.generic?.elements ?? [];
  return [payload?.title, ...cards.flatMap((c) => [c.title, c.subtitle])].filter(Boolean).join(" ").trim();
}

/** Parse what belongs on a person's timeline and is never answered (see WebhookTouchEvent). */
export function parseTouchEvents(payload: WebhookPayload): WebhookTouchEvent[] {
  const replies = collect(feedChanges(payload, COMMENT_FIELDS), ({ entry, value }): WebhookTouchEvent | undefined => {
    const id = value?.id ?? value?.comment_id;
    if (!id || !entry.id || value.from?.id !== entry.id || !value.parent_id || !value.text) return undefined;
    return { instagramAccountId: entry.id, kind: "reply", id, text: value.text, parentId: value.parent_id, mediaId: value.media?.id ?? value.media_id, at: toMs(entry.time) };
  });
  const messages = instagramEntries(payload).flatMap((entry) =>
    collect(entry.messaging ?? [], ({ message, sender, recipient, timestamp }): WebhookTouchEvent | undefined => {
      if (!message?.mid || !entry.id || !sender?.id || sender.id === recipient?.id) return undefined;
      const ours = message.is_echo === true || sender.id === entry.id;
      const personIgsid = ours ? recipient?.id : sender.id;
      if (!personIgsid || personIgsid === entry.id) return undefined;
      const base = { instagramAccountId: entry.id, id: message.mid, personIgsid, at: toMs(timestamp ?? entry.time) };
      if (message.is_deleted) return { ...base, kind: "unsent", text: "" };
      if (message.is_unsupported) return undefined;
      const attachment = message.attachments?.[0]?.type;
      const text = message.text?.trim() || attachmentText(message);
      if (ours) return text || attachment ? { ...base, kind: "sent", text, ...(attachment ? { attachment } : {}) } : undefined;
      // Their words, a story mention and an ad's first message are parseMessageEvents' to handle.
      const answered = Boolean(message.text?.trim()) || Boolean(message.referral) || message.attachments?.some((a) => a.type === "story_mention");
      return !answered && attachment ? { ...base, kind: "received", text, attachment } : undefined;
    })
  );
  return [...replies, ...messages];
}

/** Meta sends seconds on some deliveries and milliseconds on others. */
const toMs = (t: number | undefined) => (!t ? Date.now() : t < 1e12 ? t * 1000 : t);
