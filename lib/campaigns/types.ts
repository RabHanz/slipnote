/**
 * The shape of a campaign as GET /api/automations returns it, limited to the
 * fields the builder and the detail page read. Several booleans are typed as
 * required but older rows can still arrive without them, so readers default
 * them explicitly.
 */

export interface SavedTrackedLink {
  destinationUrl: string;
  label?: string | null;
  /** The short redirect URL actually sent in the DM. */
  trackedUrl?: string;
}

export interface SavedCampaign {
  id: string;
  name: string;
  postId: string | null;
  postUrl: string | null;
  pendingNextReel: boolean;
  matchAnyPost: boolean;
  keywords: string[];
  matchAnyWord: boolean;
  dmTriggerEnabled: boolean;
  dmMessage: string;
  openingDmEnabled: boolean;
  openingDmMessage: string | null;
  openingDmButtonLabel: string | null;
  linkButtonLabel: string | null;
  requireFollow: boolean;
  followPromptMessage: string | null;
  followPromptButtonLabel: string | null;
  followUpEnabled: boolean;
  followUpMessage: string | null;
  followUpDelayMinutes: number | null;
  sendHoursStart?: number | null;
  sendHoursEnd?: number | null;
  sendHoursTz?: string | null;
  publicReplyEnabled: boolean;
  rewindPending?: boolean;
  /** Legacy single reply, still read when the list below is empty. */
  publicReplyMessage: string | null;
  publicReplyMessages: string[];
  isActive: boolean;
  instagramAccountId: string;
  /** First entry is the main link, second the optional extra button. */
  trackedLinks?: SavedTrackedLink[];
}

/** Which posts a campaign listens on. */
export type TriggerScope = "specific" | "any" | "next";

/** Whether a comment needs one of the keywords or any text at all. */
export type MatchMode = "specific" | "any";

export const DEFAULT_LINK_LABEL = "Open link";
export const DEFAULT_FOLLOW_BUTTON_LABEL = "i'm following";
export const DEFAULT_FOLLOW_PROMPT =
  "one quick thing before i send it: follow the account, then tap the button and the link is yours";

export function triggerScopeOf(c: Pick<SavedCampaign, "matchAnyPost" | "pendingNextReel">): TriggerScope {
  if (c.matchAnyPost) return "any";
  if (c.pendingNextReel) return "next";
  return "specific";
}

/**
 * The public replies a saved campaign carries: the list when it has one,
 * otherwise the legacy single message, otherwise none.
 */
export function savedPublicReplies(c: Pick<SavedCampaign, "publicReplyMessages" | "publicReplyMessage">): string[] {
  if (c.publicReplyMessages?.length) return c.publicReplyMessages;
  return c.publicReplyMessage ? [c.publicReplyMessage] : [];
}

/** The reply shown first: the first one with any non-blank text. */
export function firstPublicReply(messages: string[]): string | undefined {
  return messages.find((m) => m.trim());
}

/**
 * The fields of the phone preview that come from the campaign itself (the
 * account avatar, post thumbnail and the active tab are supplied separately).
 */
export interface PreviewContent {
  sampleComment: string;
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
  followUpDelayMinutes: number;
}
