"use client";

import type { ReactNode } from "react";

/**
 * The campaign builder's live preview: the whole exchange on one sheet, top
 * to bottom. The trigger (a comment on the post and the public reply, or a DM
 * when previewing the DM trigger) on paper, then each note that slips into
 * their DMs in ink, in the order they arrive. Placeholders stand in for
 * anything not written yet, and {username} and {link} are filled in the way
 * the sent DM fills them.
 */

export type PreviewTab = "post" | "comments" | "dm" | "dmTrigger";

interface CampaignPreviewProps {
  tab: PreviewTab;
  onTabChange: (tab: PreviewTab) => void;
  username: string;
  avatarUrl: string | null;
  postThumb: string | null;
  caption: string;
  sampleComment: string;
  /** Adds the "From a DM" view: the run starts from their message, so there is no opening DM. */
  dmTriggerEnabled: boolean;
  publicReplyEnabled: boolean;
  publicReplyMessage: string;
  openingDmEnabled: boolean;
  openingDmMessage: string;
  openingDmButtonLabel: string;
  revealMessage: string;
  hasLink: boolean;
  linkButtonLabel: string;
  linkUrl?: string;
  hasSecondLink: boolean;
  secondLinkButtonLabel: string;
  requireFollow: boolean;
  followPromptMessage: string;
  followPromptButtonLabel: string;
  followUpEnabled: boolean;
  followUpMessage: string;
  followUpDelayMinutes?: number;
}

/** The commenter in the preview. */
const SAMPLE_USER = "username";
const DEFAULT_FOLLOW_BUTTON = "i'm following";
const DEFAULT_FOLLOW_PROMPT =
  "one quick thing before i send it: follow the account, then tap the button and the link is yours";
const DEFAULT_FOLLOW_UP = "Btw just wanted to say thanks for following me, I appreciate the support 🙌";

// Case-insensitive, as the sent DM is: {USERNAME} and {Link} work there too.
const withName = (text: string) => text.replace(/\{username\}/gi, SAMPLE_USER);
const LINK_TOKEN = /\{link\}/gi;

function delayLabel(minutes: number): string {
  if (minutes >= 1440) return `${Math.round(minutes / 1440)} d later`;
  if (minutes >= 60) return `${Math.round(minutes / 60)} h later`;
  return `${minutes} min later`;
}

/**
 * The note with the link. With a link and a {link} in the text, the link goes
 * out as a button under the note, so the token is dropped from the text;
 * otherwise the token shows the URL (or a stand-in) inline.
 */
function linkNote(props: CampaignPreviewProps): { text: string; asButton: boolean } {
  if (!props.revealMessage) return { text: "Write the note they get", asButton: false };
  const text = withName(props.revealMessage);
  if (props.hasLink && /\{link\}/i.test(text)) {
    return { text: text.replace(/\s*\{link\}\s*/gi, " ").trim(), asButton: true };
  }
  const inline = props.linkUrl || (props.hasLink ? "your link" : "{link}");
  return { text: text.replace(LINK_TOKEN, () => inline), asButton: false };
}

export default function CampaignPreview(props: CampaignPreviewProps) {
  const fromDm = props.dmTriggerEnabled && props.tab === "dmTrigger";
  const keyword = props.sampleComment || "KEYWORD";
  const link = linkNote(props);
  const openingButton = props.openingDmButtonLabel || "Button label";
  const followButton = props.followPromptButtonLabel || DEFAULT_FOLLOW_BUTTON;
  const delay = props.followUpDelayMinutes ?? 0;

  return (
    <div className="border border-border bg-surface/70 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="label-mono !text-foreground">What they see</p>
        {props.dmTriggerEnabled && <StartTabs fromDm={fromDm} onTabChange={props.onTabChange} />}
      </div>

      {fromDm ? (
        <div className="mt-4 border border-border bg-background p-3">
          <p className="label-mono">They message @{props.username}</p>
          <p className="mt-1 text-sm">{keyword}</p>
        </div>
      ) : (
        <CommentCard {...props} keyword={keyword} />
      )}

      <p className="my-3 flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-accent">
        <span className="h-px flex-1 bg-accent/40" />
        {fromDm ? "the reply" : "slips into their DMs"}
        <span className="h-px flex-1 bg-accent/40" />
      </p>

      <div className="space-y-3">
        {props.openingDmEnabled && !fromDm && (
          <>
            <Note button={openingButton}>{withName(props.openingDmMessage) || "Write the opening message"}</Note>
            <Tap label={openingButton} />
          </>
        )}
        {props.requireFollow && (
          <>
            <Note button={followButton}>{withName(props.followPromptMessage) || DEFAULT_FOLLOW_PROMPT}</Note>
            <Tap label={followButton} />
          </>
        )}
        <Note
          button={link.asButton ? props.linkButtonLabel || "Open link" : undefined}
          extraButton={link.asButton && props.hasSecondLink ? props.secondLinkButtonLabel || "Open link" : undefined}
        >
          {link.text}
        </Note>
        {props.followUpEnabled && (
          <>
            {delay > 0 && <p className="label-mono text-center">{delayLabel(delay)}</p>}
            <Note>{props.followUpMessage.trim() ? withName(props.followUpMessage) : DEFAULT_FOLLOW_UP}</Note>
          </>
        )}
      </div>
    </div>
  );
}

const START_TABS = [
  ["comments", "From a comment"],
  ["dmTrigger", "From a DM"],
] as const;

function StartTabs({ fromDm, onTabChange }: { fromDm: boolean; onTabChange: (tab: PreviewTab) => void }) {
  return (
    <div className="flex gap-1 text-xs" role="tablist" aria-label="Preview starts from">
      {START_TABS.map(([key, label]) => {
        const selected = (key === "dmTrigger") === fromDm;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onTabChange(key)}
            className={`rounded-full border px-2.5 py-1 ${selected ? "border-foreground bg-foreground text-background" : "border-border text-muted"}`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function CommentCard(props: CampaignPreviewProps & { keyword: string }) {
  return (
    <div className="mt-4 -rotate-[0.6deg] border border-border bg-background p-3 shadow-[0_1px_0_var(--color-border)]">
      <div className="flex gap-3">
        {props.postThumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={props.postThumb} alt="" className="h-14 w-14 shrink-0 object-cover" />
        ) : (
          <span className="grid h-14 w-14 shrink-0 place-items-center border border-dashed border-border-hover font-mono text-[10px] text-muted">
            POST
          </span>
        )}
        <div className="min-w-0">
          <p className="label-mono">Comment on @{props.username}</p>
          <p className="mt-1 text-sm">
            <span className="font-medium">{SAMPLE_USER}</span> {props.keyword}
          </p>
          {props.publicReplyEnabled && (
            <p className="mt-1.5 text-sm text-muted">
              ↳ <span className="font-medium text-foreground">{props.username}</span>{" "}
              {props.publicReplyMessage || "Sent you a DM"}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** A DM in ink, with up to two buttons under it. */
function Note({ children, button, extraButton }: { children: ReactNode; button?: string; extraButton?: string }) {
  return (
    <div className="max-w-[92%] rounded-sm bg-foreground px-4 py-3 text-background shadow-[2px_2px_0_var(--color-accent)]">
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{children}</p>
      {button && <p className="mt-3 border border-background/40 px-3 py-1.5 text-center text-sm">{button}</p>}
      {extraButton && <p className="mt-2 border border-background/40 px-3 py-1.5 text-center text-sm">{extraButton}</p>}
    </div>
  );
}

/** Their tap on a button, on their side of the thread. */
function Tap({ label }: { label: string }) {
  return (
    <p className="ml-auto w-fit rounded-full border border-foreground bg-surface px-3 py-1 text-xs text-foreground">
      they tap &ldquo;{label}&rdquo;
    </p>
  );
}
