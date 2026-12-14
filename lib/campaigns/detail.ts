/**
 * What the read-only campaign page derives from a saved campaign: the summary
 * labels, the headline numbers, the A/B breakdown and the preview content.
 */

import {
  DEFAULT_FOLLOW_BUTTON_LABEL,
  DEFAULT_LINK_LABEL,
  savedPublicReplies,
  triggerScopeOf,
  type PreviewContent,
  type SavedCampaign,
  type TriggerScope,
} from "./types";

export interface VariantStats {
  /** 0 is the main DM, 1.. the alternative versions in order. */
  variant: number;
  sent: number;
  /** Different people who got this version, and how many of them then clicked. */
  people?: number;
  clicked?: number;
}

export interface AbWinner {
  variant: number;
  /** Share of people who clicked, 0..1. */
  rate: number;
  runnerUpRate: number;
  lift: number;
}

export interface CampaignAnalytics {
  sent: number;
  skipped: number;
  failed: number;
  clicks: number;
  /** Click-through rate, already a percentage. */
  ctr: number;
  variants?: VariantStats[];
  abWinner?: AbWinner | null;
}

export interface CampaignWithStats extends SavedCampaign {
  instagramAccount: { username: string };
  analytics: CampaignAnalytics;
}

const TRIGGER_LABELS: Record<TriggerScope, string> = {
  any: "Any post or reel",
  next: "Your next reel",
  specific: "A specific post or reel",
};

export function triggerLabel(c: CampaignWithStats): string {
  return TRIGGER_LABELS[triggerScopeOf(c)];
}

/** The placeholder shown where the post thumbnail would be. */
export function thumbPlaceholder(c: CampaignWithStats): string {
  return triggerScopeOf(c) === "specific" ? "Post" : "Any";
}

export function matchSummary(c: CampaignWithStats): string {
  if (c.matchAnyWord) return "Any comment";
  return c.keywords.join(", ") || "No keywords";
}

export function hasMainLink(c: CampaignWithStats): boolean {
  return Boolean(c.trackedLinks?.[0]?.destinationUrl);
}

export function hasSecondLink(c: CampaignWithStats): boolean {
  return Boolean(c.trackedLinks?.[1]?.destinationUrl);
}

/** The links actually sent, skipping empty slots. */
export function sentLinks(c: CampaignWithStats) {
  return (c.trackedLinks ?? []).filter((link) => link.destinationUrl);
}

export function followUpTimingText(c: CampaignWithStats): string {
  return c.followUpDelayMinutes && c.followUpDelayMinutes > 0
    ? `Sent ${c.followUpDelayMinutes} min after the link.`
    : "Sent right after the link.";
}

export interface Metric {
  label: string;
  value: number | string;
}

export function campaignMetrics(a: CampaignAnalytics): Metric[] {
  return [
    { label: "Sends", value: a.sent },
    { label: "Clicks", value: a.clicks },
    { label: "CTR", value: `${a.ctr}%` },
    { label: "Failed", value: a.failed },
  ];
}

export function variantLabel(variant: number): string {
  return variant === 0 ? "Main" : `Version ${variant + 1}`;
}

export interface VariantRow extends VariantStats {
  label: string;
}

/** The per-version rows, or null when there is nothing to compare (0 or 1 version). */
export function abVariantRows(a: CampaignAnalytics): VariantRow[] | null {
  if (!a.variants || a.variants.length < 2) return null;
  return a.variants.map((v) => ({ ...v, label: variantLabel(v.variant) }));
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** The share of a version's people who clicked ("40%"), or null before it reached anyone. */
export function variantClicks(v: VariantStats): { share: string; people: number } | null {
  return v.people ? { share: percent((v.clicked ?? 0) / v.people), people: v.people } : null;
}

/** The A/B verdict under the versions: the winner, or why there is none yet. */
export function abVerdict(a: CampaignAnalytics): string {
  const w = a.abWinner;
  // 30 is MIN_PEOPLE in lib/spine/ab.ts, which this client-side file cannot import (it reads the database).
  if (!w) return "No winner yet: each version needs at least 30 people and a gap bigger than chance.";
  return `${variantLabel(w.variant)} wins: ${percent(w.rate)} clicked against ${percent(w.runnerUpRate)}, a gap too big to be luck. Keep it and drop the others.`;
}

/**
 * The preview for a saved campaign. A sample comment stands in for the
 * keyword ("nice!" when any word matches, "LINK" when there is no keyword),
 * and the link shown is the tracked one the follower would really get.
 */
export function detailPreviewContent(c: CampaignWithStats): PreviewContent {
  const [mainLink, secondLink] = c.trackedLinks ?? [];
  return {
    sampleComment: c.matchAnyWord ? "nice!" : (c.keywords[0] ?? "LINK"),
    dmTriggerEnabled: c.dmTriggerEnabled,
    publicReplyEnabled: c.publicReplyEnabled,
    publicReplyMessage: savedPublicReplies(c)[0] ?? "",
    openingDmEnabled: c.openingDmEnabled,
    openingDmMessage: c.openingDmMessage ?? "",
    openingDmButtonLabel: c.openingDmButtonLabel ?? "",
    revealMessage: c.dmMessage,
    hasLink: hasMainLink(c),
    linkButtonLabel: c.linkButtonLabel ?? DEFAULT_LINK_LABEL,
    linkUrl: mainLink?.trackedUrl ?? mainLink?.destinationUrl,
    hasSecondLink: hasSecondLink(c),
    secondLinkButtonLabel: secondLink?.label ?? DEFAULT_LINK_LABEL,
    requireFollow: c.requireFollow,
    followPromptMessage: c.followPromptMessage ?? "",
    followPromptButtonLabel: c.followPromptButtonLabel ?? DEFAULT_FOLLOW_BUTTON_LABEL,
    followUpEnabled: c.followUpEnabled ?? false,
    followUpMessage: c.followUpMessage ?? "",
    followUpDelayMinutes: c.followUpDelayMinutes ?? 0,
  };
}
