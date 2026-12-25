/**
 * The campaign builder's form as plain data: its default values, how it is
 * filled from a saved campaign or an imported/drafted row, how it is checked
 * before saving, and the exact body sent to /api/automations.
 *
 * Kept free of React so every rule here is unit tested. To add a setting to
 * the builder: add the field to CampaignForm and EMPTY_FORM, read it in
 * formFromCampaign, send it in buildCampaignPayload, and render it in one of
 * the section components.
 */

import type { CampaignExtras } from "@/components/campaign-extras";
import type { ImportRow } from "@/lib/import-queue";
import { sendHoursOf, type SendHours } from "@/lib/messaging/send-hours";
import {
  DEFAULT_FOLLOW_BUTTON_LABEL,
  DEFAULT_LINK_LABEL,
  savedPublicReplies,
  triggerScopeOf,
  type MatchMode,
  type SavedCampaign,
  type TriggerScope,
} from "./types";

/** Instagram's messaging window: a follow-up must go out within 24 hours. */
export const MAX_FOLLOW_UP_DELAY_MINUTES = 24 * 60;

/** How many alternative public replies one campaign may rotate through. */
export const MAX_PUBLIC_REPLIES = 10;

export interface CampaignForm {
  name: string;
  instagramAccountId: string;
  isActive: boolean;

  triggerScope: TriggerScope;
  // The chosen post. Thumbnail and caption only feed the preview and the
  // summary sentence; they are never saved.
  postId: string | null;
  postUrl: string | null;
  postThumb: string | null;
  postCaption: string;

  matchMode: MatchMode;
  /** Comma-separated, kept raw while typing; see parseKeywords. */
  keywordText: string;
  dmTriggerEnabled: boolean;
  /** Also answer the matching comments already on the post (last 7 days). */
  rewind: boolean;

  publicReplyEnabled: boolean;
  publicReplyMessages: string[];

  openingDmEnabled: boolean;
  openingDmMessage: string;
  openingDmButtonLabel: string;

  dmMessage: string;
  // linkOpen / secondLinkOpen: whether the link inputs are shown. The second
  // link only counts in the preview while its inputs are open.
  linkOpen: boolean;
  trackedDestinationUrl: string;
  linkButtonLabel: string;
  secondLinkOpen: boolean;
  secondaryDestinationUrl: string;
  secondaryButtonLabel: string;

  requireFollow: boolean;
  followPromptMessage: string;
  followPromptButtonLabel: string;

  followUpEnabled: boolean;
  followUpMessage: string;
  followUpDelayMinutes: number;
  /** Follow-ups only between these hours; null = any time. */
  sendHours: SendHours | null;
}

export const EMPTY_FORM: CampaignForm = {
  name: "",
  instagramAccountId: "",
  isActive: true,
  triggerScope: "specific",
  postId: null,
  postUrl: null,
  postThumb: null,
  postCaption: "",
  matchMode: "specific",
  keywordText: "",
  dmTriggerEnabled: false,
  rewind: false,
  publicReplyEnabled: false,
  publicReplyMessages: [""],
  openingDmEnabled: false,
  openingDmMessage: "",
  openingDmButtonLabel: "",
  dmMessage: "",
  linkOpen: false,
  trackedDestinationUrl: "",
  linkButtonLabel: DEFAULT_LINK_LABEL,
  secondLinkOpen: false,
  secondaryDestinationUrl: "",
  secondaryButtonLabel: DEFAULT_LINK_LABEL,
  requireFollow: false,
  followPromptMessage: "",
  followPromptButtonLabel: DEFAULT_FOLLOW_BUTTON_LABEL,
  followUpEnabled: false,
  followUpMessage: "",
  followUpDelayMinutes: 0,
  sendHours: null,
};

/** Keywords typed as "a, b ,,c" become ["a", "b", "c"]. */
export function parseKeywords(text: string): string[] {
  return text
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

/** Appends the {link} placeholder to the DM unless it is already there. */
export function withLinkToken(dmMessage: string): string {
  return dmMessage.includes("{link}") ? dmMessage : `${dmMessage.trim()} {link}`.trim();
}

/** The follow-up delay input's raw text as whole minutes within 0..24h. */
/** Send hours when the owner first switches them on: 9 to 21 in the browser's own zone. */
export function defaultSendHours(browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone): SendHours {
  return { start: 9, end: 21, tz: browserZone || "UTC" };
}

/** A typed hour, whole and inside min..max; anything unreadable becomes min. */
export function clampHour(raw: string, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(Number(raw) || min)));
}

export function clampFollowUpDelay(raw: string): number {
  const minutes = Math.floor(Number(raw) || 0);
  return Math.max(0, Math.min(MAX_FOLLOW_UP_DELAY_MINUTES, minutes));
}

/**
 * Loads a saved campaign into the form for editing. The post thumbnail and
 * caption are kept from `current`: the picker supplies them once it loads.
 */
export function formFromCampaign(c: SavedCampaign, current: CampaignForm): CampaignForm {
  const [mainLink, secondLink] = c.trackedLinks ?? [];
  const destination = mainLink?.destinationUrl ?? "";
  const publicReplies = savedPublicReplies(c);
  return {
    ...current,
    name: c.name,
    instagramAccountId: c.instagramAccountId,
    isActive: c.isActive,
    triggerScope: triggerScopeOf(c),
    postId: c.postId,
    postUrl: c.postUrl,
    matchMode: c.matchAnyWord ? "any" : "specific",
    keywordText: c.keywords.join(", "),
    dmTriggerEnabled: c.dmTriggerEnabled ?? false,
    rewind: c.rewindPending ?? false,
    publicReplyEnabled: c.publicReplyEnabled,
    // The editor always shows at least one (possibly empty) reply input.
    publicReplyMessages: publicReplies.length ? publicReplies : [""],
    openingDmEnabled: c.openingDmEnabled,
    openingDmMessage: c.openingDmMessage ?? "",
    openingDmButtonLabel: c.openingDmButtonLabel ?? "",
    dmMessage: c.dmMessage,
    linkOpen: Boolean(destination),
    trackedDestinationUrl: destination,
    linkButtonLabel: c.linkButtonLabel ?? DEFAULT_LINK_LABEL,
    secondLinkOpen: Boolean(secondLink?.destinationUrl),
    secondaryDestinationUrl: secondLink?.destinationUrl ?? "",
    secondaryButtonLabel: secondLink?.label ?? DEFAULT_LINK_LABEL,
    requireFollow: c.requireFollow ?? false,
    followPromptMessage: c.followPromptMessage ?? "",
    followPromptButtonLabel: c.followPromptButtonLabel ?? DEFAULT_FOLLOW_BUTTON_LABEL,
    followUpEnabled: c.followUpEnabled ?? false,
    followUpMessage: c.followUpMessage ?? "",
    followUpDelayMinutes: c.followUpDelayMinutes ?? 0,
    sendHours: sendHoursOf({
      sendHoursStart: c.sendHoursStart ?? null,
      sendHoursEnd: c.sendHoursEnd ?? null,
      sendHoursTz: c.sendHoursTz ?? null,
    }),
  };
}

/**
 * Fills the form from one CSV import row or an AI draft. The post is cleared
 * so the owner picks it for each row; settings the row does not carry
 * (account, follow gate, follow-up, second link, status) are left as they are.
 * Rows come from localStorage or the network, so any field may be missing.
 */
export function formFromImportRow(row: Partial<ImportRow>, current: CampaignForm): CampaignForm {
  const hasOpening = Boolean(row.openingDmMessage);
  const link = row.trackedUrl ?? "";
  return {
    ...current,
    name: row.name ?? "",
    triggerScope: "specific",
    postId: null,
    postUrl: null,
    postThumb: null,
    postCaption: "",
    matchMode: "specific",
    keywordText: (row.keywords ?? []).join(", "),
    dmMessage: row.dmMessage ?? "",
    publicReplyEnabled: Boolean(row.publicReply),
    publicReplyMessages: row.publicReply ? [row.publicReply] : [""],
    openingDmEnabled: hasOpening,
    openingDmMessage: row.openingDmMessage ?? "",
    openingDmButtonLabel: row.openingDmButtonLabel || (hasOpening ? "Send link" : ""),
    trackedDestinationUrl: link,
    linkOpen: Boolean(link),
  };
}

/** The extra settings that can start a campaign without a chosen post. */
type OtherTriggers = Pick<CampaignExtras, "liveCommentsEnabled" | "refKey" | "adTriggerEnabled">;

/**
 * The first problem that blocks saving, phrased for the owner, or null when
 * the form can be saved. Checked in the order the fields appear on screen.
 */
export function validateCampaignForm(form: CampaignForm, extras: OtherTriggers): string | null {
  if (!form.instagramAccountId) return "Choose the Instagram account this keyword is for. If none is listed, connect one in Settings.";

  const hasOtherTrigger = extras.liveCommentsEnabled || Boolean(extras.refKey.trim()) || extras.adTriggerEnabled;
  if (form.triggerScope === "specific" && !form.postId && !hasOtherTrigger)
    return "Pick a post or reel to trigger the campaign.";

  if (form.matchMode === "specific" && parseKeywords(form.keywordText).length === 0)
    return "Add at least one keyword, or switch to any word.";

  if (!form.dmMessage.trim()) return "Add the DM with the link.";

  if (form.openingDmEnabled && (!form.openingDmMessage.trim() || !form.openingDmButtonLabel.trim()))
    return "Your opening DM needs a message and a button label.";

  return null;
}

interface PayloadOptions {
  /** The account's handle, used to name an unnamed campaign. */
  username: string;
  /** The status to save; Pause / Start listening override the form's own. */
  isActive: boolean;
  /** The extra settings, already passed through cleanExtras. */
  extras: CampaignExtras;
}

/**
 * The JSON body for POST /api/automations (create) and PATCH (edit). Settings
 * that are switched off are sent blank rather than omitted, so turning one
 * off clears it on the server.
 */
export function buildCampaignPayload(form: CampaignForm, { username, isActive, extras }: PayloadOptions) {
  const specificPost = form.triggerScope === "specific";
  const anyWord = form.matchMode === "any";
  return {
    name: form.name.trim() || `Campaign for @${username}`,
    instagramAccountId: form.instagramAccountId,
    postId: specificPost ? form.postId : null,
    postUrl: specificPost ? form.postUrl : null,
    matchAnyPost: form.triggerScope === "any",
    pendingNextReel: form.triggerScope === "next",
    matchAnyWord: anyWord,
    keywords: anyWord ? [] : parseKeywords(form.keywordText),
    dmTriggerEnabled: form.dmTriggerEnabled,
    dmMessage: form.dmMessage,
    openingDmEnabled: form.openingDmEnabled,
    openingDmMessage: form.openingDmEnabled ? form.openingDmMessage : null,
    openingDmButtonLabel: form.openingDmEnabled ? form.openingDmButtonLabel : null,
    publicReplyEnabled: form.publicReplyEnabled,
    rewindPending: form.rewind,
    publicReplyMessages: form.publicReplyEnabled
      ? form.publicReplyMessages.map((m) => m.trim()).filter(Boolean)
      : [],
    trackedDestinationUrl: form.trackedDestinationUrl.trim(),
    linkButtonLabel: form.linkButtonLabel.trim() || DEFAULT_LINK_LABEL,
    secondaryDestinationUrl: form.secondaryDestinationUrl.trim(),
    secondaryButtonLabel: form.secondaryButtonLabel.trim() || DEFAULT_LINK_LABEL,
    requireFollow: form.requireFollow,
    followPromptMessage: form.requireFollow ? form.followPromptMessage.trim() : "",
    followPromptButtonLabel: form.requireFollow
      ? form.followPromptButtonLabel.trim() || DEFAULT_FOLLOW_BUTTON_LABEL
      : "",
    followUpEnabled: form.followUpEnabled,
    followUpMessage: form.followUpEnabled ? form.followUpMessage.trim() : "",
    followUpDelayMinutes: form.followUpEnabled ? form.followUpDelayMinutes : 0,
    sendHoursStart: form.sendHours?.start ?? null,
    sendHoursEnd: form.sendHours?.end ?? null,
    sendHoursTz: form.sendHours?.tz ?? null,
    isActive,
    ...extras,
  };
}

export type CampaignPayload = ReturnType<typeof buildCampaignPayload>;

interface SaveFailure {
  error?: string;
  details?: { fieldErrors?: Record<string, string[]> };
}

/**
 * The message for a rejected save: the first field the server's validation
 * named ("keywords: Too long") when there is one, otherwise its error text.
 */
export function saveErrorMessage(response: SaveFailure): string {
  const fieldErrors = response.details?.fieldErrors;
  const firstField = fieldErrors && Object.keys(fieldErrors)[0];
  if (firstField) return `${firstField}: ${fieldErrors[firstField][0]}`;
  return response.error ?? "Failed to save campaign";
}
