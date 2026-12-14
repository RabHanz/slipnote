/**
 * What the campaigns list shows, worked out from the list API's rows: the
 * filter, the count line, each row's headline, badges and stats, the post
 * thumbnails, and the body a "Duplicate" sends. Pure, so it is tested
 * without a browser.
 */

export interface TrackedLinkSummary {
  id: string;
  slug: string;
  label: string | null;
  destinationUrl: string;
  trackedUrl: string;
  _count: { clicks: number };
}

/** A row of GET /api/automations. */
export interface CampaignListItem {
  id: string;
  /** Set when an agent made or last changed it: "Added by Claude through Claude Code: …" */
  provenance?: { label: string } | null;
  name: string;
  goal: string | null;
  postId: string | null;
  postUrl: string | null;
  pendingNextReel: boolean;
  matchAnyPost: boolean;
  keywords: string[];
  matchAnyWord: boolean;
  dmMessage: string;
  openingDmEnabled: boolean;
  openingDmMessage: string | null;
  openingDmButtonLabel: string | null;
  publicReplyEnabled: boolean;
  publicReplyMessage: string | null;
  publicReplyMessages: string[];
  requireFollow: boolean;
  followPromptMessage: string | null;
  followPromptButtonLabel: string | null;
  isActive: boolean;
  wholeWordMatch: boolean;
  instagramAccountId: string;
  instagramAccount: { username: string; instagramId: string };
  reportShareSlug: string | null;
  reportShareEnabled: boolean;
  reportUrl: string | null;
  createdAt: string;
  _count: { dmLogs: number };
  trackedLinks: TrackedLinkSummary[];
  analytics: {
    runs: number;
    sent: number;
    skipped: number;
    failed: number;
    clicks: number;
    ctr: number;
    topKeywords: { keyword: string; count: number }[];
  };
}

export type StatusFilter = "all" | "active" | "paused";
export const STATUS_FILTERS: readonly StatusFilter[] = ["all", "active", "paused"];

/** The list endpoint, narrowed to one account unless "all" is picked. */
export function campaignsUrl(accountId: string): string {
  if (accountId === "all") return "/api/automations";
  return `/api/automations?${new URLSearchParams({ instagramAccountId: accountId })}`;
}

/** Status first, then a case-insensitive search over the name, the words and the message. */
export function filterCampaigns(campaigns: CampaignListItem[], status: StatusFilter, search: string): CampaignListItem[] {
  const needle = search.trim().toLowerCase();
  const has = (text: string) => text.toLowerCase().includes(needle);
  return campaigns.filter((campaign) => {
    if (status === "active" && !campaign.isActive) return false;
    if (status === "paused" && campaign.isActive) return false;
    return !needle || has(campaign.name) || campaign.keywords.some(has) || has(campaign.dmMessage);
  });
}

/** "3 of 5 keywords, 2 listening": the "of" only while a filter hides some. */
export function listSummary(shown: number, total: number, listening: number): string {
  const of = shown === total ? "" : ` of ${total}`;
  return `${shown}${of} keyword${total === 1 ? "" : "s"}, ${listening} listening`;
}

/** The row's headline: the words people comment. */
export function campaignHeadline(campaign: Pick<CampaignListItem, "matchAnyWord" | "keywords">): string {
  return campaign.matchAnyWord ? "Any comment" : campaign.keywords.join(" · ");
}

export type BadgeTone = "live" | "paused" | "waiting" | "feature";

/** The small labels beside a row's name, in display order. */
export function campaignBadges(campaign: CampaignListItem): { label: string; tone: BadgeTone }[] {
  const badges: { label: string; tone: BadgeTone }[] = [
    campaign.isActive ? { label: "Active", tone: "live" } : { label: "Paused", tone: "paused" },
  ];
  if (campaign.pendingNextReel) badges.push({ label: "Waiting for next reel", tone: "waiting" });
  if (campaign.requireFollow) badges.push({ label: "Follow gate", tone: "feature" });
  if (campaign.trackedLinks.length >= 2) badges.push({ label: "2 links", tone: "feature" });
  return badges;
}

/** The stats line under a row, in display order. The first two are emphasised. */
export function campaignStats(analytics: CampaignListItem["analytics"]): string[] {
  return [
    `${analytics.runs} runs`,
    `${analytics.ctr}% CTR`,
    `${analytics.sent} sent`,
    `${analytics.skipped} skipped`,
    `${analytics.failed} failed`,
    `${analytics.clicks} clicks`,
  ];
}

/**
 * A paused copy of `campaign`, as a create body. Only a campaign tied to one
 * post keeps its post; "any post" and "next reel" copies keep their mode.
 */
export function duplicateBody(campaign: CampaignListItem) {
  const onePost = !campaign.matchAnyPost && !campaign.pendingNextReel;
  const [mainLink, secondLink] = campaign.trackedLinks;
  return {
    name: `${campaign.name} copy`,
    instagramAccountId: campaign.instagramAccountId,
    postId: onePost ? campaign.postId : null,
    postUrl: onePost ? campaign.postUrl : null,
    matchAnyPost: campaign.matchAnyPost,
    pendingNextReel: campaign.pendingNextReel,
    matchAnyWord: campaign.matchAnyWord,
    keywords: campaign.keywords,
    dmMessage: campaign.dmMessage,
    openingDmEnabled: campaign.openingDmEnabled,
    openingDmMessage: campaign.openingDmMessage,
    openingDmButtonLabel: campaign.openingDmButtonLabel,
    publicReplyEnabled: campaign.publicReplyEnabled,
    publicReplyMessages: campaign.publicReplyMessages,
    trackedDestinationUrl: mainLink?.destinationUrl ?? "",
    secondaryDestinationUrl: secondLink?.destinationUrl ?? "",
    secondaryButtonLabel: secondLink?.label ?? "Open link",
    requireFollow: campaign.requireFollow,
    followPromptMessage: campaign.followPromptMessage,
    followPromptButtonLabel: campaign.followPromptButtonLabel,
    wholeWordMatch: campaign.wholeWordMatch,
    isActive: false,
  };
}

/** A post as GET /api/instagram/posts returns it, trimmed to what a thumbnail needs. */
export interface PostMedia {
  id: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
}

/** Post id → image to show, and post id → video for reels that can play in place. */
export interface PostMediaLookup {
  thumbs: Record<string, string>;
  videos: Record<string, string>;
}

/** Instagram's media URLs expire, so thumbnails are cached briefly and never stored on a campaign. */
export const POST_MEDIA_CACHE_MS = 15 * 60 * 1000;

/** The accounts whose posts the list needs, sorted so the cache key is stable. */
export function mediaAccountIds(campaigns: Pick<CampaignListItem, "instagramAccountId">[]): string[] {
  return [...new Set(campaigns.map((campaign) => campaign.instagramAccountId))].sort();
}

export function postMediaCacheKey(accountIds: string[]): string {
  return `ig-media:${accountIds.join(",")}`;
}

export function postsUrl(accountId: string): string {
  return `/api/instagram/posts?instagramAccountId=${accountId}&limit=50`;
}

/** Merge each account's posts into one lookup. A video's thumbnail wins over its media URL. */
export function buildPostMediaLookup(postLists: PostMedia[][]): PostMediaLookup {
  const lookup: PostMediaLookup = { thumbs: {}, videos: {} };
  for (const post of postLists.flat()) {
    const image = post.thumbnail_url ?? post.media_url;
    if (image) lookup.thumbs[post.id] = image;
    if (post.media_type === "VIDEO" && post.media_url) lookup.videos[post.id] = post.media_url;
  }
  return lookup;
}
