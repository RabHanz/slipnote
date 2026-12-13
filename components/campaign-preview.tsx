"use client";

/**
 * Campaign preview
 *
 * The whole exchange on one sheet, top to bottom: the post, the comment and
 * your public reply, then the note that slips into their DMs. Paper slips for
 * what happens in public, an ink slip for what arrives privately. When the DM
 * trigger is on, a switch shows the run that starts from a DM instead.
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
  // The DM keyword trigger starts from their message, and the opening DM is
  // skipped because the conversation is already open.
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

const SAMPLE_USER = "username";
const withName = (text: string) => text.replace(/\{username\}/g, SAMPLE_USER);

function delayLabel(minutes: number): string {
  if (minutes >= 1440) return `${Math.round(minutes / 1440)} d later`;
  if (minutes >= 60) return `${Math.round(minutes / 60)} h later`;
  return `${minutes} min later`;
}

function Note({
  children,
  button,
  extraButton,
}: {
  children: React.ReactNode;
  button?: string;
  extraButton?: string;
}) {
  return (
    <div className="max-w-[92%] rounded-sm bg-foreground px-4 py-3 text-background shadow-[2px_2px_0_var(--color-accent)]">
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
        {children}
      </p>
      {button && (
        <p className="mt-3 border border-background/40 px-3 py-1.5 text-center text-sm">
          {button}
        </p>
      )}
      {extraButton && (
        <p className="mt-2 border border-background/40 px-3 py-1.5 text-center text-sm">
          {extraButton}
        </p>
      )}
    </div>
  );
}

function Tap({ label }: { label: string }) {
  return (
    <p className="ml-auto w-fit rounded-full border border-foreground bg-surface px-3 py-1 text-xs text-foreground">
      they tap &ldquo;{label}&rdquo;
    </p>
  );
}

export default function CampaignPreview(props: CampaignPreviewProps) {
  const fromDm = props.dmTriggerEnabled && props.tab === "dmTrigger";
  const keyword = props.sampleComment || "KEYWORD";

  const reveal = withName(props.revealMessage);
  const cardLink = props.hasLink && reveal.includes("{link}");
  const revealText = !props.revealMessage
    ? "Write the note they get"
    : cardLink
      ? reveal.replace(/\s*\{link\}\s*/g, " ").trim()
      : reveal.replace(
          /\{link\}/g,
          props.linkUrl || (props.hasLink ? "your link" : "{link}"),
        );

  return (
    <div className="border border-border bg-surface/70 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="label-mono !text-foreground">What they see</p>
        {props.dmTriggerEnabled && (
          <div
            className="flex gap-1 text-xs"
            role="tablist"
            aria-label="Preview starts from"
          >
            {(
              [
                ["comments", "From a comment"],
                ["dmTrigger", "From a DM"],
              ] as const
            ).map(([key, label]) => {
              const on = key === "dmTrigger" ? fromDm : !fromDm;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => props.onTabChange(key)}
                  className={`rounded-full border px-2.5 py-1 ${on ? "border-foreground bg-foreground text-background" : "border-border text-muted"}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!fromDm && (
        <div className="mt-4 -rotate-[0.6deg] border border-border bg-background p-3 shadow-[0_1px_0_var(--color-border)]">
          <div className="flex gap-3">
            {props.postThumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={props.postThumb}
                alt=""
                className="h-14 w-14 shrink-0 object-cover"
              />
            ) : (
              <span className="grid h-14 w-14 shrink-0 place-items-center border border-dashed border-border-hover font-mono text-[10px] text-muted">
                POST
              </span>
            )}
            <div className="min-w-0">
              <p className="label-mono">Comment on @{props.username}</p>
              <p className="mt-1 text-sm">
                <span className="font-medium">{SAMPLE_USER}</span> {keyword}
              </p>
              {props.publicReplyEnabled && (
                <p className="mt-1.5 text-sm text-muted">
                  ↳{" "}
                  <span className="font-medium text-foreground">
                    {props.username}
                  </span>{" "}
                  {props.publicReplyMessage || "Sent you a DM"}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {fromDm && (
        <div className="mt-4 border border-border bg-background p-3">
          <p className="label-mono">They message @{props.username}</p>
          <p className="mt-1 text-sm">{keyword}</p>
        </div>
      )}

      <p className="my-3 flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-accent">
        <span className="h-px flex-1 bg-accent/40" />
        {fromDm ? "the reply" : "slips into their DMs"}
        <span className="h-px flex-1 bg-accent/40" />
      </p>

      <div className="space-y-3">
        {props.openingDmEnabled && !fromDm && (
          <>
            <Note button={props.openingDmButtonLabel || "Button label"}>
              {withName(props.openingDmMessage) || "Write the opening message"}
            </Note>
            <Tap label={props.openingDmButtonLabel || "Button label"} />
          </>
        )}
        {props.requireFollow && (
          <>
            <Note button={props.followPromptButtonLabel || "i'm following"}>
              {withName(props.followPromptMessage) ||
                "one quick thing before i send it: follow the account, then tap the button and the link is yours"}
            </Note>
            <Tap label={props.followPromptButtonLabel || "i'm following"} />
          </>
        )}
        <Note
          button={cardLink ? props.linkButtonLabel || "Open link" : undefined}
          extraButton={
            cardLink && props.hasSecondLink
              ? props.secondLinkButtonLabel || "Open link"
              : undefined
          }
        >
          {revealText}
        </Note>
        {props.followUpEnabled && (
          <>
            {(props.followUpDelayMinutes ?? 0) > 0 && (
              <p className="label-mono text-center">
                {delayLabel(props.followUpDelayMinutes ?? 0)}
              </p>
            )}
            <Note>
              {props.followUpMessage.trim()
                ? withName(props.followUpMessage)
                : "Btw just wanted to say thanks for following me, I appreciate the support 🙌"}
            </Note>
          </>
        )}
      </div>
    </div>
  );
}
