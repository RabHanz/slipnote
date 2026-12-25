import { CONTENT_LABEL, type MessageContent } from "@/lib/messaging/content";

/** What the link under it says; nothing to open for the rest. */
const OPEN: Partial<Record<MessageContent["kind"], string>> = {
  reel: "Open the reel",
  post: "Open the post",
  photo: "Open the photo",
  video: "Open the video",
  file: "Open the file",
};
const PICTURES: ReadonlySet<MessageContent["kind"]> = new Set(["photo", "gif", "story_reply", "story_mention", "card"]);

/**
 * Instagram's picture addresses run out; a picture that no longer loads leaves its line of words.
 * Their fixed height keeps the newest message in view while they arrive.
 */
const hide = (e: { currentTarget: HTMLElement }) => {
  e.currentTarget.style.display = "none";
};

/**
 * Everything in a message that is not its own words: a line saying what it is,
 * then the picture, player, caption, buttons or link that goes with it.
 */
export default function MessageContentView({ content, handle }: { content: MessageContent; handle: string | null }) {
  const { kind, title, url, image, buttons } = content;
  return (
    <div className="space-y-2">
      {/* A card's own words say what it is. */}
      {!(kind === "card" && title) && <p className="font-medium">{CONTENT_LABEL[kind]}</p>}
      {image && PICTURES.has(kind) && (
        // eslint-disable-next-line @next/next/no-img-element -- a signed address on Instagram's servers, gone in days
        <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={hide} className="h-48 max-w-full rounded-sm object-contain object-left" />
      )}
      {kind === "video" && url && (
        <video src={url} poster={image} controls preload="none" onError={hide} aria-label="Video" className="h-48 max-w-full rounded-sm bg-foreground" />
      )}
      {kind === "voice" && url && <audio src={url} controls preload="none" aria-label="Voice message" className="w-60 max-w-full" />}
      {title && <p className={`whitespace-pre-wrap break-words ${kind === "card" ? "" : "line-clamp-4 opacity-80"}`}>{title}</p>}
      {buttons && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Buttons in this message">
          {buttons.map((label, i) => (
            <li key={i} className="rounded-sm border border-current px-2 py-0.5 text-xs opacity-80">
              {label}
            </li>
          ))}
        </ul>
      )}
      {url && OPEN[kind] && (
        <a href={url} target="_blank" rel="noopener noreferrer" className="inline-block py-1.5 underline underline-offset-2">
          {OPEN[kind]}
        </a>
      )}
      {kind === "unavailable" && handle && (
        <a
          href={`https://ig.me/m/${encodeURIComponent(handle)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block py-1.5 underline underline-offset-2"
        >
          Read it on Instagram
        </a>
      )}
    </div>
  );
}
