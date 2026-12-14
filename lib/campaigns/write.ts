/**
 * From validated campaign input to what is stored.
 *
 * Every field the schema accepts is stored as sent, except:
 *   - STORED_AS: values tidied before storage (blank text to null, tags lower-cased, …);
 *   - SWITCH_RULES: settings that only make sense while a switch is on are cleared when it is off;
 *   - the public reply list and its single-message twin, kept in sync;
 *   - tracked links, which live in their own table (see syncTrackedLink).
 * A new field that needs none of this needs no change here.
 */

import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { generateTrackedLinkSlug } from "@/lib/tracking/server";
import { generateReportShareSlug } from "@/lib/reports/share";
import type { CreateAutomationInput, UpdateAutomationInput } from "./schema";

/** Input fields that describe TrackedLink rows rather than campaign columns. */
const LINK_FIELDS = ["trackedDestinationUrl", "secondaryDestinationUrl", "secondaryButtonLabel"] as const;
type LinkField = (typeof LINK_FIELDS)[number];

/** A shallow copy without `keys`. */
function without<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...source };
  for (const key of keys) delete copy[key];
  return copy;
}

// -- value tidiers ----------------------------------------------------------

/** "" (or unset) becomes null; other text is kept as typed. */
const emptyToNull = (value: string | null | undefined) => value || null;
/** Whitespace-only (or unset) becomes null; other text is trimmed. */
const blankToNull = (value: string | null | undefined) => value?.trim() || null;
/** Tags compare case-insensitively everywhere, so they are stored lower-case. */
const lowerCased = (list: string[] | undefined) => (list ?? []).map((tag) => tag.toLowerCase());
/** Trimmed, with blank entries dropped. */
const nonBlank = (list: string[] | undefined) => (list ?? []).map((item) => item.trim()).filter(Boolean);

type Tidiers<T> = { [K in keyof T]?: (value: T[K] | undefined) => T[K] };

/** Tidied on create and on update. On update only when the field was sent. */
const STORED_AS: Tidiers<UpdateAutomationInput> = {
  refKey: emptyToNull,
  httpStepUrl: emptyToNull,
  utmCampaign: emptyToNull,
  utmContent: emptyToNull,
  paidDmMessage: blankToNull,
  addTags: lowerCased,
  removeTags: lowerCased,
  dmMessageVariants: nonBlank,
};

/** Tidied on create only; an update stores these exactly as sent. */
const STORED_AS_ON_CREATE: Tidiers<CreateAutomationInput> = {
  openingDmMessage: emptyToNull,
  openingDmButtonLabel: emptyToNull,
  linkButtonLabel: emptyToNull,
  followPromptMessage: emptyToNull,
  followPromptButtonLabel: emptyToNull,
  followUpMessage: emptyToNull,
  httpStepField: emptyToNull,
  quickReplyQuestion: blankToNull,
  leadCapturePrompt: blankToNull,
  smartResourceDescription: blankToNull,
  attachmentButtonLabel: blankToNull,
  conditionElseMessage: blankToNull,
  // Fields with no schema default get their stored default here.
  rewindPending: (on) => on ?? false,
  sendHoursStart: (hour) => hour ?? null,
  sendHoursEnd: (hour) => hour ?? null,
  sendHoursTz: (tz) => tz ?? null,
  liveCommentsEnabled: (on) => on ?? false,
  adTriggerEnabled: (on) => on ?? false,
  smartPublicReplyEnabled: (on) => on ?? false,
  adIds: (ids) => ids ?? [],
  dmCards: (cards) => cards ?? [],
  freeUntil: (date) => date ?? null,
  freeClaimsCap: (cap) => cap ?? null,
};

function tidy<T extends object>(data: T, tidiers: Tidiers<T>, onlySent: boolean): void {
  for (const key of Object.keys(tidiers) as (keyof T)[]) {
    if (onlySent && data[key] === undefined) continue;
    data[key] = tidiers[key]!(data[key]);
  }
}

// -- dependent settings -----------------------------------------------------

type Switches = Pick<
  UpdateAutomationInput,
  "matchAnyWord" | "matchAnyPost" | "pendingNextReel" | "openingDmEnabled" | "requireFollow" | "followUpEnabled" | "publicReplyEnabled"
>;

/**
 * Settings that only mean something while a switch is on, and what they become
 * when it is not. A switch counts only when it is explicitly true or false, so
 * a patch that leaves it out leaves its settings alone.
 */
const SWITCH_RULES: { applies: (s: Switches) => boolean; clears: Partial<UpdateAutomationInput> }[] = [
  { applies: (s) => s.matchAnyWord === true, clears: { keywords: [] } },
  // Any-post and next-reel campaigns carry no specific post; the cron binds a next-reel campaign once a reel is posted.
  { applies: (s) => s.matchAnyPost === true || s.pendingNextReel === true, clears: { postId: null, postUrl: null } },
  { applies: (s) => s.openingDmEnabled === false, clears: { openingDmMessage: null, openingDmButtonLabel: null } },
  { applies: (s) => s.requireFollow === false, clears: { followPromptMessage: null, followPromptButtonLabel: null } },
  { applies: (s) => s.followUpEnabled === false, clears: { followUpMessage: null, followUpDelayMinutes: 0, followUpSteps: [] } },
  { applies: (s) => s.publicReplyEnabled === false, clears: { publicReplyMessages: [], publicReplyMessage: null } },
];

/** On create the attachments of a switched-off step are dropped too; an update keeps stored attachments. */
const SWITCH_RULES_ON_CREATE: typeof SWITCH_RULES = [
  { applies: (s) => s.openingDmEnabled === false, clears: { openingDmAttachments: [] } },
  { applies: (s) => s.followUpEnabled === false, clears: { followUpAttachments: [] } },
];

function applySwitchRules(data: Switches, rules: typeof SWITCH_RULES): void {
  for (const rule of rules) if (rule.applies(data)) Object.assign(data, rule.clears);
}

// -- create -----------------------------------------------------------------

const PRIMARY_LINK_LABEL = "Primary campaign link";
const secondaryLinkLabel = (label: string | null | undefined) => label?.trim() || "Open link";

type NewTrackedLink = { workspaceId: string; slug: string; label: string; destinationUrl: string };

function newTrackedLink(workspaceId: string, label: string, destinationUrl: string): NewTrackedLink {
  return { workspaceId, slug: generateTrackedLinkSlug(), label, destinationUrl };
}

/** The Prisma create input for a new campaign on `instagramAccountId`. */
export function campaignCreateData(
  input: CreateAutomationInput,
  workspaceId: string,
  instagramAccountId: string
): Prisma.AutomationUncheckedCreateInput {
  const { trackedDestinationUrl, secondaryDestinationUrl, secondaryButtonLabel } = input;
  // The requested account is resolved by the caller and passed in as instagramAccountId.
  const { condition, publicReplyMessage, publicReplyMessages, ...fields } = without(input, [...LINK_FIELDS, "instagramAccountId"]);

  // The list wins; a lone legacy message stands in when the list is empty.
  const replies = nonBlank(publicReplyMessages.length > 0 ? publicReplyMessages : publicReplyMessage ? [publicReplyMessage] : []);
  const data = {
    ...fields,
    publicReplyMessages: replies,
    publicReplyMessage: replies[0] ?? publicReplyMessage ?? null,
  };
  tidy(data, STORED_AS as Tidiers<typeof data>, false);
  tidy(data, STORED_AS_ON_CREATE as Tidiers<typeof data>, false);
  applySwitchRules(data, [...SWITCH_RULES, ...SWITCH_RULES_ON_CREATE]);

  // The primary link's button title is the campaign's linkButtonLabel; the
  // second link keeps its own title in the link's label.
  const links: NewTrackedLink[] = [];
  if (trackedDestinationUrl) links.push(newTrackedLink(workspaceId, PRIMARY_LINK_LABEL, trackedDestinationUrl));
  if (secondaryDestinationUrl) {
    links.push(newTrackedLink(workspaceId, secondaryLinkLabel(secondaryButtonLabel), secondaryDestinationUrl));
  }

  return {
    ...data,
    ...(condition ? { condition } : {}),
    workspaceId,
    instagramAccountId,
    reportShareSlug: generateReportShareSlug(),
    ...(links.length > 0 ? { trackedLinks: { create: links } } : {}),
  };
}

// -- update -----------------------------------------------------------------

export type CampaignPatch = Omit<UpdateAutomationInput, LinkField>;

/**
 * The tidied patch, still in input shape so the caller can check it against
 * the stored campaign before writing. Pass it through toPrismaUpdate to store.
 */
export function campaignPatch(input: UpdateAutomationInput): CampaignPatch {
  const patch = without(input, LINK_FIELDS);
  tidy(patch, STORED_AS as Tidiers<CampaignPatch>, true);
  if (patch.publicReplyMessages !== undefined) {
    patch.publicReplyMessages = nonBlank(patch.publicReplyMessages);
    patch.publicReplyMessage = patch.publicReplyMessages[0] ?? null;
  }
  applySwitchRules(patch, SWITCH_RULES);
  return patch;
}

export function toPrismaUpdate(patch: CampaignPatch): Prisma.AutomationUncheckedUpdateInput {
  return {
    ...patch,
    // A Json column is cleared with Prisma.DbNull, not null.
    ...(patch.condition === null ? { condition: Prisma.DbNull } : {}),
  } as Prisma.AutomationUncheckedUpdateInput;
}

// -- tracked links on update ------------------------------------------------

/** A campaign's links in creation order: [0] is the primary link, [1] the second button. */
type LinkSlot = { position: 0 | 1; label: string; relabel: boolean };

export const primaryLinkSlot: LinkSlot = { position: 0, label: PRIMARY_LINK_LABEL, relabel: false };
export const secondaryLinkSlot = (buttonLabel: string | null | undefined): LinkSlot => ({
  position: 1,
  label: secondaryLinkLabel(buttonLabel),
  relabel: true,
});

async function linkAt(automationId: string, position: 0 | 1) {
  const query = { where: { automationId }, orderBy: { createdAt: "asc" as const } };
  if (position === 0) return prisma.trackedLink.findFirst(query);
  return (await prisma.trackedLink.findMany(query))[position] ?? null;
}

/**
 * Make the link in `slot` point at `destinationUrl`: "" deletes it, a URL
 * updates it or creates it, undefined or null leaves it alone.
 */
export async function syncTrackedLink(
  workspaceId: string,
  automationId: string,
  slot: LinkSlot,
  destinationUrl: string | null | undefined
): Promise<void> {
  if (destinationUrl === undefined || destinationUrl === null) return;
  const link = await linkAt(automationId, slot.position);

  if (destinationUrl === "") {
    if (link) await prisma.trackedLink.delete({ where: { id: link.id } });
  } else if (link) {
    await prisma.trackedLink.update({
      where: { id: link.id },
      data: { destinationUrl, ...(slot.relabel ? { label: slot.label } : {}) },
    });
  } else {
    await prisma.trackedLink.create({
      data: { automationId, ...newTrackedLink(workspaceId, slot.label, destinationUrl) },
    });
  }
}
