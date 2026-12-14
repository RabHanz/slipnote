"use client";

import { Fragment, useState, type MouseEvent, type SyntheticEvent } from "react";
import {
  campaignBadges,
  campaignHeadline,
  campaignStats,
  type BadgeTone,
  type CampaignListItem,
} from "@/lib/campaigns/list-view";
import type { PlayingReel } from "./reel-lightbox";

const BADGE_CLASS: Record<BadgeTone, string> = {
  live: "text-xs px-2 py-0.5 rounded-full font-medium bg-success/10 text-success",
  paused: "text-xs px-2 py-0.5 rounded-full font-medium bg-zinc-500/10 text-muted",
  waiting: "shrink-0 rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-warning",
  feature: "shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent",
};

/** Runs and CTR lead the stats line. */
const EMPHASISED_STATS = 2;

const stopClick = (event: MouseEvent) => event.stopPropagation();
const hideBrokenImage = (event: SyntheticEvent<HTMLImageElement>) => {
  event.currentTarget.style.display = "none";
};

export interface CampaignRowProps {
  campaign: CampaignListItem;
  thumbnail?: string;
  videoUrl?: string;
  copied: boolean;
  onOpen: () => void;
  onPlay: (reel: PlayingReel) => void;
  onToggle: () => void;
  onCopyPostUrl: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** One campaign: its post, its words as the headline, what it sends, its numbers, and its controls. */
export function CampaignRow(props: CampaignRowProps) {
  const { campaign, onOpen } = props;
  return (
    <div
      onClick={onOpen}
      className="cursor-pointer border-b border-border px-2 py-5 transition-colors hover:bg-surface/70 sm:px-3"
    >
      {/* Wraps rather than squeezing: on a phone the controls drop to their own line. */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <PostThumbnail {...props} />
        <CampaignSummary campaign={campaign} />
        <RowControls {...props} />
      </div>
    </div>
  );
}

/** A reel plays in place; any other post opens on Instagram. */
function PostThumbnail({ campaign, thumbnail, videoUrl, onPlay }: CampaignRowProps) {
  if (!thumbnail) return null;
  if (videoUrl) {
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onPlay({ url: videoUrl, postUrl: campaign.postUrl });
        }}
        aria-label="Play reel preview"
        className="shrink-0"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- Instagram's expiring CDN URLs */}
        <img
          src={thumbnail}
          alt="Campaign reel"
          className="w-12 h-12 rounded object-cover border border-border hover:border-border-hover"
          onError={hideBrokenImage}
        />
      </button>
    );
  }
  return (
    <a href={campaign.postUrl ?? "#"} target="_blank" rel="noreferrer" onClick={stopClick} className="shrink-0">
      {/* eslint-disable-next-line @next/next/no-img-element -- Instagram's expiring CDN URLs */}
      <img
        src={thumbnail}
        alt="Campaign post"
        className="w-12 h-12 rounded object-cover border border-border"
        onError={hideBrokenImage}
      />
    </a>
  );
}

function CampaignSummary({ campaign }: { campaign: CampaignListItem }) {
  const trackedUrl = campaign.trackedLinks[0]?.trackedUrl;
  return (
    <div className="min-w-[12rem] flex-1">
      <p className="mb-1 font-display text-3xl leading-tight text-foreground">{campaignHeadline(campaign)}</p>
      {campaign.provenance && <p className="mb-1 text-xs text-muted">{campaign.provenance.label}</p>}
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <h3 className="text-sm text-muted truncate">{campaign.name}</h3>
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted">
          @{campaign.instagramAccount.username}
        </span>
        {campaignBadges(campaign).map((badge) => (
          <span key={badge.label} className={BADGE_CLASS[badge.tone]}>
            {badge.label}
          </span>
        ))}
      </div>

      <p className="text-sm text-muted truncate">&ldquo;{campaign.dmMessage}&rdquo;</p>
      {trackedUrl && <p className="mt-2 truncate font-mono text-xs text-zinc-500">{trackedUrl}</p>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 text-xs text-zinc-500">
        {campaignStats(campaign.analytics).map((stat, index) => (
          <Fragment key={index}>
            {index > 0 && <span>·</span>}
            <span className={index < EMPHASISED_STATS ? "font-medium text-foreground" : undefined}>{stat}</span>
          </Fragment>
        ))}
      </div>

      {campaign.analytics.topKeywords.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {campaign.analytics.topKeywords.map(({ keyword, count }) => (
            <span key={keyword} className="rounded-md border border-border bg-surface px-2 py-1 text-xs text-muted">
              {keyword}: {count}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Copy URL, the on/off switch, and a menu with Duplicate and Delete. Clicks here never open the campaign. */
function RowControls({ campaign, copied, onToggle, onCopyPostUrl, onDuplicate, onDelete }: CampaignRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const fromMenu = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };
  return (
    <div className="ml-auto flex items-center gap-2" onClick={stopClick}>
      {campaign.postUrl && (
        <button
          onClick={onCopyPostUrl}
          className="shrink-0 rounded-full border border-border px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-border-hover hover:text-foreground"
        >
          {copied ? "Copied!" : "Copy URL"}
        </button>
      )}
      <button
        onClick={onToggle}
        className={`relative w-11 h-6 rounded-full transition-colors ${campaign.isActive ? "bg-accent" : "bg-zinc-300"}`}
      >
        <span
          className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-transform shadow-sm ${
            campaign.isActive ? "left-6" : "left-1"
          }`}
        />
      </button>

      <div className="relative">
        <button
          onClick={() => setMenuOpen((open) => !open)}
          aria-label="More actions"
          className="px-2 py-1 rounded text-lg leading-none text-muted hover:text-foreground"
        >
          ⋯
        </button>
        {menuOpen && (
          <>
            {/* Catches the click outside the menu that closes it. */}
            <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
            <div className="absolute right-0 z-20 mt-1 w-36 overflow-hidden rounded-lg border border-border bg-surface shadow-lg">
              <button
                onClick={fromMenu(onDuplicate)}
                className="block w-full px-3 py-2 text-left text-sm text-foreground hover:bg-surface-hover"
              >
                Duplicate
              </button>
              <button
                onClick={fromMenu(onDelete)}
                className="block w-full px-3 py-2 text-left text-sm text-error hover:bg-surface-hover"
              >
                Delete
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
