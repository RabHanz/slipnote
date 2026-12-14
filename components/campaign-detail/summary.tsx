/** The read-only run-through of a campaign's settings on its detail page. */

import {
  followUpTimingText,
  hasMainLink,
  hasSecondLink,
  matchSummary,
  sentLinks,
  thumbPlaceholder,
  triggerLabel,
  type CampaignWithStats,
} from "@/lib/campaigns/detail";
import {
  DEFAULT_FOLLOW_BUTTON_LABEL,
  DEFAULT_FOLLOW_PROMPT,
  DEFAULT_LINK_LABEL,
  savedPublicReplies,
} from "@/lib/campaigns/types";

function Summary({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h2 className="label-mono !text-foreground">{title}</h2>
      {children}
    </div>
  );
}

/** A saved value drawn like the input it was typed into. */
function FieldBox({ children }: { children: React.ReactNode }) {
  return <div className="rounded border border-border bg-surface px-3 py-2 text-sm text-foreground">{children}</div>;
}

export function CampaignSummary({ campaign, postThumb }: { campaign: CampaignWithStats; postThumb: string | null }) {
  const publicReplies = savedPublicReplies(campaign);
  const showLinks = hasMainLink(campaign);

  return (
    <>
      <Summary title="When someone comments on">
        <div className="flex items-center gap-3">
          {postThumb ? (
            // eslint-disable-next-line @next/next/no-img-element -- a remote Instagram thumbnail
            <img src={postThumb} alt="Post" className="h-14 w-14 rounded object-cover" />
          ) : (
            <div className="grid h-14 w-14 place-items-center rounded bg-surface-hover text-[10px] text-muted">
              {thumbPlaceholder(campaign)}
            </div>
          )}
          <span className="text-sm text-foreground">{triggerLabel(campaign)}</span>
        </div>
      </Summary>

      <Summary title="And this comment has">
        <FieldBox>{matchSummary(campaign)}</FieldBox>
        {campaign.dmTriggerEnabled && (
          <p className="text-xs text-muted">
            Also replies when someone DMs {campaign.matchAnyWord ? "anything" : "these words"}.
          </p>
        )}
        {publicReplies.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-muted">Public reply under the post</p>
            {publicReplies.map((reply, i) => (
              <FieldBox key={i}>{reply}</FieldBox>
            ))}
          </div>
        )}
      </Summary>

      {campaign.openingDmEnabled && (
        <Summary title="They will get an opening DM">
          <FieldBox>{campaign.openingDmMessage || "Opening message"}</FieldBox>
          <FieldBox>{campaign.openingDmButtonLabel || "Button"}</FieldBox>
        </Summary>
      )}

      {campaign.requireFollow && (
        <Summary title="They must follow first">
          <FieldBox>{campaign.followPromptMessage || DEFAULT_FOLLOW_PROMPT}</FieldBox>
          <FieldBox>{campaign.followPromptButtonLabel || DEFAULT_FOLLOW_BUTTON_LABEL}</FieldBox>
        </Summary>
      )}

      <Summary title="And then, they will get a DM">
        <FieldBox>{campaign.dmMessage}</FieldBox>
        {showLinks && <FieldBox>{campaign.linkButtonLabel || DEFAULT_LINK_LABEL}</FieldBox>}
        {hasSecondLink(campaign) && <FieldBox>{campaign.trackedLinks?.[1]?.label || DEFAULT_LINK_LABEL}</FieldBox>}
      </Summary>

      {showLinks && (
        <Summary title="The exact link sent">
          {sentLinks(campaign).map((link, i) => (
            <div key={i} className="space-y-1">
              <div className="rounded border border-border bg-surface px-3 py-2">
                <p className="select-all break-all font-mono text-xs text-foreground">
                  {link.trackedUrl ?? link.destinationUrl}
                </p>
              </div>
              <p className="text-xs text-muted">
                {link.label ? `${link.label} · ` : ""}redirects to <span className="break-all">{link.destinationUrl}</span>
              </p>
            </div>
          ))}
        </Summary>
      )}

      {campaign.followUpEnabled && campaign.followUpMessage && (
        <Summary title="Then a follow-up message">
          <FieldBox>{campaign.followUpMessage}</FieldBox>
          <p className="text-xs text-muted">{followUpTimingText(campaign)}</p>
        </Summary>
      )}
    </>
  );
}
