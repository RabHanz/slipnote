/**
 * What a DM holds when it is more than words: a shared reel, a photo, a voice
 * note, a card with buttons, a story reply. Two sources say so and neither is
 * complete: Instagram's conversations API, and the webhook that announced the
 * message. Both are read into one shape here, and a message neither of them
 * explains is named as such, never shown as an empty bubble. Pure.
 */
export type ContentKind =
  | "reel"
  | "post"
  | "story_reply"
  | "story_mention"
  | "photo"
  | "video"
  | "gif"
  | "voice"
  | "file"
  | "card"
  /** Instagram keeps it to itself (a disappearing photo, a poll, a call). */
  | "unavailable";

export interface MessageContent {
  kind: ContentKind;
  /** The caption of a shared post, a card's words, a file's name. */
  title?: string;
  /** Where it opens: the post on Instagram, or the file itself. */
  url?: string;
  /** A picture to show. These addresses are signed and run out. */
  image?: string;
  /** The words on a card's buttons. */
  buttons?: string[];
}

/** What was sent, in words. */
export const CONTENT_LABEL: Record<ContentKind, string> = {
  reel: "Shared a reel",
  post: "Shared a post",
  story_reply: "Replied to a story",
  story_mention: "Mentioned this account in a story",
  photo: "Sent a photo",
  video: "Sent a video",
  gif: "Sent a GIF or sticker",
  voice: "Sent a voice message",
  file: "Sent a file",
  card: "Sent a message with buttons",
  unavailable: "Instagram doesn't show this message here",
};

/** One line for a list: the words when there are any, otherwise what was sent. */
export function previewLine(text: string, content?: MessageContent): string {
  if (text) return text;
  if (!content) return CONTENT_LABEL.unavailable;
  if (!content.title) return CONTENT_LABEL[content.kind];
  return content.kind === "card" ? content.title : `${CONTENT_LABEL[content.kind]}: ${content.title}`;
}

type Loose = Record<string, unknown>;
const rec = (v: unknown): Loose => (v && typeof v === "object" ? (v as Loose) : {});
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/** Meta wraps some lists in {data: []} and not others. */
const rows = (v: unknown): Loose[] => {
  const list = Array.isArray(v) ? v : rec(v).data;
  return Array.isArray(list) ? list.map(rec) : [];
};
/** Only web addresses reach the page: a message is written by a stranger. */
const web = (v: unknown) => (/^https?:\/\//i.test(str(v) ?? "") ? str(v) : undefined);

const VOICE = /audio|voice|\.(m4a|aac|ogg|opus|mp3|wav)\b/i;

function card(payload: unknown): MessageContent {
  const p = rec(payload);
  const elements = rows(rec(p.generic).elements ?? p.elements);
  const words = elements.flatMap((e) => [str(e.title), str(e.subtitle)]).filter(Boolean).join("\n");
  const buttons = rows(elements[0]?.buttons ?? p.buttons).flatMap((b) => str(b.title) ?? []);
  return {
    kind: "card",
    title: words || str(p.title) || str(p.text),
    image: web(elements[0]?.image_url),
    ...(buttons.length ? { buttons } : {}),
  };
}

/** From a message of the conversations API (Meta's Message reference, read 25 Dec 2026). */
export function contentFromGraph(message: { attachments?: unknown; shares?: unknown; story?: unknown }): MessageContent | undefined {
  const story = rec(message.story);
  if (story.mention) return { kind: "story_mention", image: web(rec(story.mention).link) };
  if (story.reply_to || story.link) return { kind: "story_reply", image: web(rec(story.reply_to ?? story).link) };

  const share = rows(message.shares)[0];
  if (share?.template) return card(rec(share.template).payload);
  const shared = web(share?.url) ?? web(share?.link);
  if (share && (shared || share.name || share.type)) {
    const reel = /reel/.test(str(share.type) ?? "") || /\/reels?\//.test(shared ?? "");
    return { kind: reel ? "reel" : "post", title: str(share.description) ?? str(share.name), url: shared };
  }

  const file = rows(message.attachments)[0];
  if (!file) return undefined;
  if (file.generic_template) return card(file.generic_template);
  const video = rec(file.video_data);
  const picture = rec(file.image_data);
  const moving = web(video.animated_gif_url) ?? web(picture.animated_gif_url) ?? (picture.render_as_sticker ? web(picture.url) : undefined);
  if (moving) return { kind: "gif", url: moving, image: moving };
  if (web(video.url)) return { kind: "video", url: web(video.url), image: web(video.preview_url) };
  if (web(picture.url)) return { kind: "photo", url: web(picture.url), image: web(picture.url) };
  const url = web(file.file_url);
  if (!url) return undefined;
  const name = str(file.name);
  return VOICE.test(`${name ?? ""} ${new URL(url).pathname}`) ? { kind: "voice", url } : { kind: "file", url, title: name };
}

/** From the `message` of a stored webhook. */
export function contentFromWebhook(message: unknown): MessageContent | undefined {
  const m = rec(message);
  const story = rec(rec(m.reply_to).story);
  if (story.id || story.url) return { kind: "story_reply", image: web(story.url) };
  const first = rows(m.attachments)[0];
  if (!first) return undefined;
  const payload = rec(first.payload);
  const url = web(payload.url);
  const title = str(payload.title);
  switch (first.type) {
    case "ig_reel":
    case "reel":
      return { kind: "reel", title, url };
    case "ig_post":
    case "post":
    case "share":
      return { kind: "post", title, url };
    case "story_mention":
      return { kind: "story_mention", image: url };
    case "template":
      return card(payload);
    case "image":
      return { kind: "photo", url, image: url };
    case "video":
      return { kind: "video", url };
    case "audio":
      return { kind: "voice", url };
    default:
      return { kind: "file", url, title };
  }
}

/**
 * Both sources as one. The webhook names the kind and links the post itself;
 * Instagram's own answer is the fresher one, so its picture and file addresses win.
 */
export function mergeContent(graph?: MessageContent, webhook?: MessageContent): MessageContent | undefined {
  if (!graph || !webhook) return graph ?? webhook;
  const linksPost = /^https:\/\/(www\.)?instagram\.com\//.test(webhook.url ?? "");
  const buttons = webhook.buttons ?? graph.buttons;
  return {
    kind: webhook.kind === "file" ? graph.kind : webhook.kind,
    title: webhook.title ?? graph.title,
    url: linksPost ? webhook.url : (graph.url ?? webhook.url),
    image: graph.image ?? webhook.image,
    ...(buttons ? { buttons } : {}),
  };
}
