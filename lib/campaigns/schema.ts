/**
 * What a campaign accepts, for create and for update.
 *
 * Both schemas are built from the same field groups, so a field is declared
 * once. Update takes every field as optional with no defaults (a patch only
 * names what changes); create adds the defaults from CREATE_DEFAULTS and the
 * cross-field checks.
 *
 * Adding a field: declare it in the right group, give it a create default if it
 * needs one, and add a row to lib/campaigns/write.ts only if its stored value
 * differs from what was sent. Anything declared here is stored as-is otherwise.
 */

import { z } from "zod";
import { attachmentListSchema } from "@/lib/media";

/** Every follow-up must land inside the 24-hour window that opens when the person last wrote; the margin covers queue delay. */
export const MAX_SEQUENCE_MINUTES = 23 * 60 + 30;
export const SEQUENCE_TOO_LONG =
  "All follow-ups together must go out within 23½ hours, to stay inside Instagram's 24-hour window";

/** True when the first follow-up plus every later step still fits the window. */
export function sequenceFits(firstDelay: number | undefined, steps: { delayMinutes: number }[] | undefined): boolean {
  const total = (firstDelay ?? 0) + (steps ?? []).reduce((sum, step) => sum + step.delayMinutes, 0);
  return total <= MAX_SEQUENCE_MINUTES;
}

// -- building blocks --------------------------------------------------------

const message = z.string().max(1000);
const buttonLabel = z.string().max(20);
/** Instagram caps a message window at 24h, so no single delay may exceed it. */
const delayMinutes = z.number().int().min(0).max(1440);
/** A URL, or "" to clear it. */
const urlOrBlank = z.union([z.string().url(), z.literal("")]);
const wordList = z.array(z.string().trim().min(1).max(50)).max(10);
const utmValue = z.union([z.string().trim().regex(/^[\w.-]{1,60}$/), z.literal("")]);

const followUpStep = z.object({
  delayMinutes,
  message: z.string().trim().min(1).max(1000),
  attachments: attachmentListSchema.optional(),
});

const card = z.object({
  title: z.string().trim().min(1).max(80),
  subtitle: z.string().trim().max(80).optional(),
  imageUrl: urlOrBlank.optional(),
  url: urlOrBlank.optional(),
  buttonLabel: z.string().trim().max(20).optional(),
});

const quickReply = z.object({
  title: z.string().trim().min(1).max(20),
  reply: z.string().trim().min(1).max(1000),
  // Start another campaign of the same account when tapped.
  campaignId: z.string().min(1).max(64).optional(),
});

const condition = z.object({
  type: z.enum(["tag", "field"]),
  key: z.string().trim().min(1).max(50),
  value: z.string().trim().max(200).optional(),
  // The people who do not match get the DM instead.
  not: z.boolean().optional(),
});

// -- field groups, in the order tools list them -----------------------------

const nameField = z.string().min(1).max(100);
const dmMessageField = z.string().min(1).max(1000);

const identityFields = {
  goal: z.string().min(1).max(120).optional().nullable(),
};

const triggerFields = {
  postId: z.string().min(1).optional().nullable(),
  postUrl: z.string().url().optional().nullable(),
  pendingNextReel: z.boolean().optional(),
  matchAnyPost: z.boolean().optional(),
  keywords: z.array(z.string().min(1).max(50)).max(10).optional(),
  matchAnyWord: z.boolean().optional(),
  dmTriggerEnabled: z.boolean().optional(),
  storyReplyTriggerEnabled: z.boolean().optional(),
  storyMentionTriggerEnabled: z.boolean().optional(),
};

/** Messages and their switches; dmMessage itself is added per schema, since create requires it. */
const messageFields = {
  openingDmEnabled: z.boolean().optional(),
  openingDmMessage: message.optional().nullable(),
  openingDmButtonLabel: z.string().max(64).optional().nullable(),
  linkButtonLabel: buttonLabel.optional().nullable(),
  requireFollow: z.boolean().optional(),
  followPromptMessage: message.optional().nullable(),
  followPromptButtonLabel: buttonLabel.optional().nullable(),
  followUpEnabled: z.boolean().optional(),
  followUpMessage: message.optional().nullable(),
  // Minutes to wait before the first follow-up.
  followUpDelayMinutes: delayMinutes.optional(),
  publicReplyEnabled: z.boolean().optional(),
  // The single reply predates the list of variations; both are kept in sync.
  publicReplyMessage: message.optional().nullable(),
  publicReplyMessages: z.array(message).max(10).optional(),
};

/** Tracked links. "" removes the link, a URL sets it, undefined or null leaves it alone. Stored as TrackedLink rows, not on the campaign. */
const linkFields = {
  trackedDestinationUrl: urlOrBlank.optional().nullable(),
  // A second tracked link, rendered as a second DM button.
  secondaryDestinationUrl: urlOrBlank.optional().nullable(),
  secondaryButtonLabel: buttonLabel.optional().nullable(),
};

const behaviourFields = {
  isActive: z.boolean().optional(),
  wholeWordMatch: z.boolean().optional(),
  followUpSteps: z.array(followUpStep).max(5).optional(),
  followUpStopOnReply: z.boolean().optional(),
  quickReplyQuestion: z.string().max(640).optional().nullable(),
  quickReplies: z.array(quickReply).max(13).optional(),
  leadCaptureEnabled: z.boolean().optional(),
  leadCaptureType: z.enum(["email", "phone", "answer"]).optional(),
  leadCapturePrompt: z.string().max(640).optional().nullable(),
  smartRepliesEnabled: z.boolean().optional(),
  smartResourceDescription: z.string().max(500).optional().nullable(),
  smartApprovalFirstN: z.number().int().min(0).max(1000).optional(),
  dmAttachments: attachmentListSchema.optional(),
  openingDmAttachments: attachmentListSchema.optional(),
  followUpAttachments: attachmentListSchema.optional(),
  attachmentButtonLabel: buttonLabel.optional().nullable(),
};

/** Later triggers and steps. These carry no create defaults; lib/campaigns/write.ts fills them in. */
/** An IANA time zone name the runtime knows ("Europe/London"). */
function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const extendedFields = {
  /** Follow-ups only between these hours, in sendHoursTz. */
  sendHoursStart: z.number().int().min(0).max(23).nullable().optional(),
  sendHoursEnd: z.number().int().min(1).max(24).nullable().optional(),
  sendHoursTz: z.string().refine(isTimeZone, "Not a time zone, use a name like Europe/London").nullable().optional(),
  /** Also answer the matching comments already on the post (up to Meta's 7 days). */
  rewindPending: z.boolean().optional(),
  liveCommentsEnabled: z.boolean().optional(),
  refKey: z
    .union([z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, "A link name uses letters, numbers, - and _"), z.literal("")])
    .optional()
    .nullable(),
  adTriggerEnabled: z.boolean().optional(),
  adIds: z.array(z.string().trim().regex(/^\d{5,30}$/, "An ad id is a number from Ads Manager")).max(20).optional(),
  addTags: wordList.optional(),
  removeTags: wordList.optional(),
  dmMessageVariants: z.array(message).max(4).optional(),
  dmCards: z.array(card).max(10).optional(),
  condition: condition.nullable().optional(),
  conditionElseMessage: message.nullable().optional(),
  freeUntil: z.coerce.date().nullable().optional(),
  freeClaimsCap: z.number().int().min(1).max(1_000_000).nullable().optional(),
  paidDmMessage: message.nullable().optional(),
  utmCampaign: utmValue.nullable().optional(),
  utmContent: utmValue.nullable().optional(),
  httpStepUrl: z.union([z.string().url().startsWith("https://"), z.literal("")]).nullable().optional(),
  smartPublicReplyEnabled: z.boolean().optional(),
  httpStepField: z.string().trim().regex(/^[\w-]{0,40}$/).nullable().optional(),
};

// -- create -----------------------------------------------------------------

/** What an unset field becomes on create. */
const CREATE_DEFAULTS = {
  pendingNextReel: false,
  matchAnyPost: false,
  keywords: [],
  matchAnyWord: false,
  dmTriggerEnabled: false,
  storyReplyTriggerEnabled: false,
  storyMentionTriggerEnabled: false,
  openingDmEnabled: false,
  requireFollow: false,
  followUpEnabled: false,
  followUpDelayMinutes: 0,
  publicReplyEnabled: false,
  publicReplyMessages: [],
  isActive: true,
  wholeWordMatch: true,
  followUpSteps: [],
  followUpStopOnReply: true,
  quickReplies: [],
  leadCaptureEnabled: false,
  leadCaptureType: "email",
  smartRepliesEnabled: false,
  smartApprovalFirstN: 10,
  dmAttachments: [],
  openingDmAttachments: [],
  followUpAttachments: [],
} as const;

type Defaulted<S extends z.ZodRawShape, D> = { [K in keyof S]: K extends keyof D ? z.ZodDefault<S[K]> : S[K] };

/** The same shape, with a default on each field named in `defaults`. */
function withDefaults<S extends z.ZodRawShape, D extends { [K in keyof S]?: unknown }>(shape: S, defaults: D): Defaulted<S, D> {
  const entries = Object.entries(shape).map(([key, field]) =>
    key in defaults ? [key, (field as z.ZodType).default(defaults[key as keyof D] as never)] : [key, field]
  );
  return Object.fromEntries(entries) as Defaulted<S, D>;
}

export const createAutomationSchema = z
  .object(
    withDefaults(
      {
        name: nameField,
        ...identityFields,
        // Which connected account runs it; unset or "all" picks the newest.
        instagramAccountId: z.string().min(1).optional().nullable(),
        ...triggerFields,
        dmMessage: dmMessageField,
        ...messageFields,
        ...linkFields,
        ...behaviourFields,
        ...extendedFields,
      },
      CREATE_DEFAULTS
    )
  )
  .refine((d) => sequenceFits(d.followUpDelayMinutes, d.followUpSteps), {
    message: SEQUENCE_TOO_LONG,
    path: ["followUpSteps"],
  })
  .refine(
    (d) =>
      d.matchAnyPost ||
      d.pendingNextReel ||
      Boolean(d.postId) ||
      d.liveCommentsEnabled ||
      Boolean(d.refKey) ||
      d.adTriggerEnabled,
    { message: "Choose which post(s) trigger the campaign", path: ["postId"] }
  )
  .refine((d) => d.matchAnyWord || d.keywords.length >= 1, {
    message: "Add at least one keyword, or match any word",
    path: ["keywords"],
  })
  .refine((d) => !d.openingDmEnabled || (Boolean(d.openingDmMessage?.trim()) && Boolean(d.openingDmButtonLabel?.trim())), {
    message: "Opening DM needs a message and a button label",
    path: ["openingDmMessage"],
  });

// -- update -----------------------------------------------------------------

/**
 * A patch. No defaults and no cross-field checks: the stored campaign fills
 * the gaps, and the handler checks the follow-up window against it.
 */
export const updateAutomationSchema = z.object({
  name: nameField.optional(),
  ...identityFields,
  ...triggerFields,
  dmMessage: dmMessageField.optional(),
  ...messageFields,
  ...behaviourFields,
  ...extendedFields,
  reportShareEnabled: z.boolean().optional(),
  ...linkFields,
});

export type CreateAutomationInput = z.output<typeof createAutomationSchema>;
export type UpdateAutomationInput = z.output<typeof updateAutomationSchema>;
