import { totalsBy } from "@/lib/spine/read";
import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { z } from "zod";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { calculateCtr, normalizeTopKeywords } from "@/lib/tracking/analytics";
import { buildTrackedUrl } from "@/lib/tracking/message";
import { generateTrackedLinkSlug } from "@/lib/tracking/server";
import { buildReportUrl, generateReportShareSlug } from "@/lib/reports/share";
import {
  canManageWorkspace,
} from "@/lib/workspace-access";
import { attachmentListSchema } from "@/lib/media";

// This list is read-your-writes (created/imported campaigns must show up
// immediately), so never cache it at the route or CDN layer.

const followUpStep = z.object({
  delayMinutes: z.number().int().min(0).max(1440),
  message: z.string().trim().min(1).max(1000),
  attachments: attachmentListSchema.optional(),
});
const card = z.object({
  title: z.string().trim().min(1).max(80),
  subtitle: z.string().trim().max(80).optional(),
  imageUrl: z.union([z.string().url(), z.literal("")]).optional(),
  url: z.union([z.string().url(), z.literal("")]).optional(),
  buttonLabel: z.string().trim().max(20).optional(),
});
const parityFields = {
  /** Follow-ups only between these hours, in this IANA time zone ("Europe/London"). */
  sendHoursStart: z.number().int().min(0).max(23).nullable().optional(),
  sendHoursEnd: z.number().int().min(1).max(24).nullable().optional(),
  sendHoursTz: z
    .string()
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en-GB", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Not a time zone, use a name like Europe/London")
    .nullable()
    .optional(),
  liveCommentsEnabled: z.boolean().optional(),
  refKey: z
    .union([z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, "A link name uses letters, numbers, - and _"), z.literal("")])
    .optional()
    .nullable(),
  adTriggerEnabled: z.boolean().optional(),
  adIds: z.array(z.string().trim().regex(/^\d{5,30}$/, "An ad id is a number from Ads Manager")).max(20).optional(),
  addTags: z.array(z.string().trim().min(1).max(50)).max(10).optional(),
  removeTags: z.array(z.string().trim().min(1).max(50)).max(10).optional(),
  dmMessageVariants: z.array(z.string().max(1000)).max(4).optional(),
  dmCards: z.array(card).max(10).optional(),
  condition: z
    .object({ type: z.enum(["tag", "field"]), key: z.string().trim().min(1).max(50), value: z.string().trim().max(200).optional() })
    .nullable()
    .optional(),
  conditionElseMessage: z.string().max(1000).nullable().optional(),
  freeUntil: z.coerce.date().nullable().optional(),
  freeClaimsCap: z.number().int().min(1).max(1_000_000).nullable().optional(),
  paidDmMessage: z.string().max(1000).nullable().optional(),
  httpStepUrl: z.union([z.string().url().startsWith("https://"), z.literal("")]).nullable().optional(),
  smartPublicReplyEnabled: z.boolean().optional(),
  httpStepField: z.string().trim().regex(/^[\w-]{0,40}$/).nullable().optional(),
};
const quickReply = z.object({
  title: z.string().trim().min(1).max(20),
  reply: z.string().trim().min(1).max(1000),
  // Start another campaign of the same account when tapped.
  campaignId: z.string().min(1).max(64).optional(),
});

// Every follow-up has to land inside Instagram's 24-hour window, which opens
// when they last wrote; keep a margin for queue delay.
const MAX_SEQUENCE_MINUTES = 23 * 60 + 30;
function sequenceFits(first: number | undefined, steps: { delayMinutes: number }[] | undefined) {
  return (first ?? 0) + (steps ?? []).reduce((t, s) => t + s.delayMinutes, 0) <= MAX_SEQUENCE_MINUTES;
}

export const createAutomationSchema = z
  .object({
    name: z.string().min(1).max(100),
    goal: z.string().min(1).max(120).optional().nullable(),
    instagramAccountId: z.string().min(1).optional().nullable(),
    postId: z.string().min(1).optional().nullable(),
    postUrl: z.string().url().optional().nullable(),
    pendingNextReel: z.boolean().optional().default(false),
    matchAnyPost: z.boolean().optional().default(false),
    keywords: z.array(z.string().min(1).max(50)).max(10).optional().default([]),
    matchAnyWord: z.boolean().optional().default(false),
    dmTriggerEnabled: z.boolean().optional().default(false),
    storyReplyTriggerEnabled: z.boolean().optional().default(false),
    storyMentionTriggerEnabled: z.boolean().optional().default(false),
    dmMessage: z.string().min(1).max(1000),
    openingDmEnabled: z.boolean().optional().default(false),
    openingDmMessage: z.string().max(1000).optional().nullable(),
    openingDmButtonLabel: z.string().max(64).optional().nullable(),
    linkButtonLabel: z.string().max(20).optional().nullable(),
    requireFollow: z.boolean().optional().default(false),
    followPromptMessage: z.string().max(1000).optional().nullable(),
    followPromptButtonLabel: z.string().max(20).optional().nullable(),
    followUpEnabled: z.boolean().optional().default(false),
    followUpMessage: z.string().max(1000).optional().nullable(),
    // Minutes to wait before the follow-up. Capped at 24h so it stays inside
    // Instagram's messaging window.
    followUpDelayMinutes: z.number().int().min(0).max(1440).optional().default(0),
    publicReplyEnabled: z.boolean().optional().default(false),
    publicReplyMessage: z.string().max(1000).optional().nullable(),
    publicReplyMessages: z
      .array(z.string().max(1000))
      .max(10)
      .optional()
      .default([]),
    // Empty string means "no tracked link"; a URL sets one.
    trackedDestinationUrl: z
      .union([z.string().url(), z.literal("")])
      .optional()
      .nullable(),
    // Optional second tracked link, rendered as a second DM button.
    secondaryDestinationUrl: z
      .union([z.string().url(), z.literal("")])
      .optional()
      .nullable(),
    secondaryButtonLabel: z.string().max(20).optional().nullable(),
    isActive: z.boolean().optional().default(true),
    wholeWordMatch: z.boolean().optional().default(true),
    followUpSteps: z.array(followUpStep).max(5).optional().default([]),
    followUpStopOnReply: z.boolean().optional().default(true),
    quickReplyQuestion: z.string().max(640).optional().nullable(),
    quickReplies: z.array(quickReply).max(13).optional().default([]),
    leadCaptureEnabled: z.boolean().optional().default(false),
    leadCaptureType: z.enum(["email", "phone", "answer"]).optional().default("email"),
    leadCapturePrompt: z.string().max(640).optional().nullable(),
    smartRepliesEnabled: z.boolean().optional().default(false),
    smartResourceDescription: z.string().max(500).optional().nullable(),
    smartApprovalFirstN: z.number().int().min(0).max(1000).optional().default(10),
    dmAttachments: attachmentListSchema.optional().default([]),
    openingDmAttachments: attachmentListSchema.optional().default([]),
    followUpAttachments: attachmentListSchema.optional().default([]),
    attachmentButtonLabel: z.string().max(20).optional().nullable(),
    ...parityFields,
  })
  .refine((d) => sequenceFits(d.followUpDelayMinutes, d.followUpSteps), {
    message: "All follow-ups together must go out within 23½ hours, to stay inside Instagram's 24-hour window",
    path: ["followUpSteps"],
  })
  // A campaign must target a specific post, any post, or the next reel.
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
  // And it must match either specific words or any word.
  .refine((d) => d.matchAnyWord || d.keywords.length >= 1, {
    message: "Add at least one keyword, or match any word",
    path: ["keywords"],
  })
  // An opening DM needs both a message and a button label.
  .refine(
    (d) =>
      !d.openingDmEnabled ||
      (Boolean(d.openingDmMessage?.trim()) &&
        Boolean(d.openingDmButtonLabel?.trim())),
    { message: "Opening DM needs a message and a button label", path: ["openingDmMessage"] }
  );

export const updateAutomationSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  goal: z.string().min(1).max(120).optional().nullable(),
  postId: z.string().min(1).optional().nullable(),
  postUrl: z.string().url().optional().nullable(),
  pendingNextReel: z.boolean().optional(),
  matchAnyPost: z.boolean().optional(),
  keywords: z.array(z.string().min(1).max(50)).max(10).optional(),
  matchAnyWord: z.boolean().optional(),
  dmTriggerEnabled: z.boolean().optional(),
  storyReplyTriggerEnabled: z.boolean().optional(),
  storyMentionTriggerEnabled: z.boolean().optional(),
  dmMessage: z.string().min(1).max(1000).optional(),
  openingDmEnabled: z.boolean().optional(),
  openingDmMessage: z.string().max(1000).optional().nullable(),
  openingDmButtonLabel: z.string().max(64).optional().nullable(),
  linkButtonLabel: z.string().max(20).optional().nullable(),
  requireFollow: z.boolean().optional(),
  followPromptMessage: z.string().max(1000).optional().nullable(),
  followPromptButtonLabel: z.string().max(20).optional().nullable(),
  followUpEnabled: z.boolean().optional(),
  followUpMessage: z.string().max(1000).optional().nullable(),
  followUpDelayMinutes: z.number().int().min(0).max(1440).optional(),
  publicReplyEnabled: z.boolean().optional(),
  publicReplyMessage: z.string().max(1000).optional().nullable(),
  publicReplyMessages: z.array(z.string().max(1000)).max(10).optional(),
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
  attachmentButtonLabel: z.string().max(20).optional().nullable(),
  ...parityFields,
  reportShareEnabled: z.boolean().optional(),
  // Empty string clears the tracked link; a URL updates/creates it; undefined
  // leaves it unchanged.
  trackedDestinationUrl: z
    .union([z.string().url(), z.literal("")])
    .optional()
    .nullable(),
  // Same semantics for the optional second tracked link / DM button.
  secondaryDestinationUrl: z
    .union([z.string().url(), z.literal("")])
    .optional()
    .nullable(),
  secondaryButtonLabel: z.string().max(20).optional().nullable(),
});

export async function GET(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;
  const instagramAccountId =
    (input["instagramAccountId"] ?? null);
  const accountFilter =
    instagramAccountId && instagramAccountId !== "all"
      ? { instagramAccountId }
      : {};

  const automations = await prisma.automation.findMany({
    where: { workspaceId, deletedAt: null, ...accountFilter },
    include: {
      instagramAccount: {
        select: { username: true, instagramId: true },
      },
      _count: {
        select: { dmLogs: true },
      },
      trackedLinks: {
        select: {
          id: true,
          slug: true,
          label: true,
          destinationUrl: true,
          _count: { select: { clicks: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  const automationsWithReports = await Promise.all(
    automations.map(async (automation) => {
      if (automation.reportShareSlug) return automation;

      const updated = await prisma.automation.update({
        where: { id: automation.id },
        data: { reportShareSlug: generateReportShareSlug() },
        select: { reportShareSlug: true },
      });

      return {
        ...automation,
        reportShareSlug: updated.reportShareSlug,
      };
    })
  );

  // Sent, skipped, failed, clicks and runs come from the spine: the same numbers Today and the Funnel show.
  const [spineTotals, keywordCounts, variantCounts] = await Promise.all([
    totalsBy("automationId", { workspaceId }),
    prisma.dmLog.groupBy({
      by: ["automationId", "matchedKeyword"],
      where: { workspaceId, matchedKeyword: { not: null } },
      _count: { _all: true },
    }),
    prisma.dmLog.groupBy({
      by: ["automationId", "variant"],
      where: { workspaceId, status: "SENT", variant: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const analytics = new Map<
    string,
    {
      sent: number;
      skipped: number;
      failed: number;
      clicks: number;
      topKeywords: { keyword: string; count: number }[];
    }
  >();

  for (const automation of automationsWithReports) {
    analytics.set(automation.id, {
      sent: 0,
      skipped: 0,
      failed: 0,
      clicks: 0,
      topKeywords: [],
    });
  }

  for (const [automationId, t] of spineTotals) {
    const item = analytics.get(automationId);
    if (!item) continue;
    item.sent = t.sent;
    item.failed = t.failed;
    item.skipped = t.skipped;
    item.clicks = t.clicks;
  }

  for (const automation of automationsWithReports) {
    const item = analytics.get(automation.id);
    if (!item) continue;
    item.topKeywords = normalizeTopKeywords(
      keywordCounts
        .filter((row) => row.automationId === automation.id)
        .map((row) => ({
          matchedKeyword: row.matchedKeyword,
          _count: row._count._all,
        })),
      3
    );
  }

  return json(
    {
    success: true,
    data: automationsWithReports.map((automation) => {
      const item = analytics.get(automation.id) ?? {
        sent: 0,
        skipped: 0,
        failed: 0,
        clicks: 0,
        topKeywords: [],
      };

      return {
        ...automation,
        trackedLinks: automation.trackedLinks.map((link) => ({
          ...link,
          trackedUrl: buildTrackedUrl(link.slug),
        })),
        reportUrl: automation.reportShareSlug
          ? buildReportUrl(automation.reportShareSlug)
          : null,
        analytics: {
          ...item,
          // Comments and messages this keyword answered. A button tap is not a run.
          runs: spineTotals.get(automation.id)?.matched ?? 0,
          ctr: calculateCtr(item.clicks, item.sent),
          // A/B: how many got each version of the DM (0 = the main one).
          variants: variantCounts
            .filter((row) => row.automationId === automation.id)
            .map((row) => ({ variant: row.variant as number, sent: row._count._all }))
            .sort((a, b) => a.variant - b.variant),
        },
      };
    }),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(ctx: CapabilityContext, input: Input) {
  const context = ctx;

  if (!canManageWorkspace(context.role)) {
    return json(
      { success: false, error: "Only owners and admins can create campaigns" },
      { status: 403 }
    );
  }

  const workspaceId = context.workspaceId;

  const body = input;
  const parsed = createAutomationSchema.safeParse(body);

  if (!parsed.success) {
    return json(
      {
        success: false,
        error: "Invalid input",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const requestedInstagramAccountId =
    parsed.data.instagramAccountId && parsed.data.instagramAccountId !== "all"
      ? parsed.data.instagramAccountId
      : null;

  const [workspace, instagramAccount] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    }),
    requestedInstagramAccountId
      ? prisma.instagramAccount.findFirst({
          where: { id: requestedInstagramAccountId, workspaceId },
        })
      : prisma.instagramAccount.findFirst({
          where: { workspaceId },
          orderBy: { connectedAt: "desc" },
        }),
  ]);

  if (!workspace) {
    return json(
      { success: false, error: "Workspace not found" },
      { status: 404 }
    );
  }

  if (!instagramAccount) {
    return json(
      { success: false, error: "Connect Instagram before creating campaigns" },
      { status: 400 }
    );
  }

  const { trackedDestinationUrl, secondaryDestinationUrl, secondaryButtonLabel } =
    parsed.data;

  // The primary link's button title comes from `linkButtonLabel`; the second
  // link stores its own button title in the tracked link's `label` field.
  const linkCreates: {
    workspaceId: string;
    slug: string;
    label: string;
    destinationUrl: string;
  }[] = [];
  if (trackedDestinationUrl) {
    linkCreates.push({
      workspaceId,
      slug: generateTrackedLinkSlug(),
      label: "Primary campaign link",
      destinationUrl: trackedDestinationUrl,
    });
  }
  if (secondaryDestinationUrl) {
    linkCreates.push({
      workspaceId,
      slug: generateTrackedLinkSlug(),
      label: secondaryButtonLabel?.trim() || "Open link",
      destinationUrl: secondaryDestinationUrl,
    });
  }

  const { pendingNextReel, matchAnyPost, matchAnyWord, openingDmEnabled } =
    parsed.data;
  // A post is only stored for the "specific post" trigger.
  const isSpecificPost = !pendingNextReel && !matchAnyPost;
  const publicReplyList = (
    parsed.data.publicReplyMessages.length > 0
      ? parsed.data.publicReplyMessages
      : parsed.data.publicReplyMessage
        ? [parsed.data.publicReplyMessage]
        : []
  )
    .map((m) => m.trim())
    .filter(Boolean);

  const automation = await prisma.automation.create({
    data: {
      name: parsed.data.name,
      goal: parsed.data.goal,
      // A next-reel campaign has no post yet; the cron binds it once a reel is posted.
      postId: isSpecificPost ? parsed.data.postId : null,
      postUrl: isSpecificPost ? parsed.data.postUrl : null,
      pendingNextReel,
      matchAnyPost,
      keywords: matchAnyWord ? [] : parsed.data.keywords,
      matchAnyWord,
      dmTriggerEnabled: parsed.data.dmTriggerEnabled,
      storyReplyTriggerEnabled: parsed.data.storyReplyTriggerEnabled,
      storyMentionTriggerEnabled: parsed.data.storyMentionTriggerEnabled,
      dmMessage: parsed.data.dmMessage,
      openingDmEnabled,
      openingDmMessage: openingDmEnabled
        ? parsed.data.openingDmMessage || null
        : null,
      openingDmButtonLabel: openingDmEnabled
        ? parsed.data.openingDmButtonLabel || null
        : null,
      linkButtonLabel: parsed.data.linkButtonLabel || null,
      requireFollow: parsed.data.requireFollow,
      followPromptMessage: parsed.data.requireFollow
        ? parsed.data.followPromptMessage || null
        : null,
      followPromptButtonLabel: parsed.data.requireFollow
        ? parsed.data.followPromptButtonLabel || null
        : null,
      followUpEnabled: parsed.data.followUpEnabled,
      followUpMessage: parsed.data.followUpEnabled
        ? parsed.data.followUpMessage || null
        : null,
      followUpDelayMinutes: parsed.data.followUpEnabled
        ? parsed.data.followUpDelayMinutes
        : 0,
      publicReplyEnabled: parsed.data.publicReplyEnabled,
      publicReplyMessages: parsed.data.publicReplyEnabled
        ? publicReplyList
        : [],
      publicReplyMessage: parsed.data.publicReplyEnabled
        ? publicReplyList[0] ?? parsed.data.publicReplyMessage ?? null
        : null,
      isActive: parsed.data.isActive,
      wholeWordMatch: parsed.data.wholeWordMatch,
      followUpSteps: parsed.data.followUpEnabled ? parsed.data.followUpSteps : [],
      followUpStopOnReply: parsed.data.followUpStopOnReply,
      quickReplyQuestion: parsed.data.quickReplyQuestion?.trim() || null,
      quickReplies: parsed.data.quickReplies,
      leadCaptureEnabled: parsed.data.leadCaptureEnabled,
      leadCaptureType: parsed.data.leadCaptureType,
      leadCapturePrompt: parsed.data.leadCapturePrompt?.trim() || null,
      smartRepliesEnabled: parsed.data.smartRepliesEnabled,
      smartResourceDescription: parsed.data.smartResourceDescription?.trim() || null,
      smartApprovalFirstN: parsed.data.smartApprovalFirstN,
      dmAttachments: parsed.data.dmAttachments,
      openingDmAttachments: parsed.data.openingDmEnabled ? parsed.data.openingDmAttachments : [],
      followUpAttachments: parsed.data.followUpEnabled ? parsed.data.followUpAttachments : [],
      attachmentButtonLabel: parsed.data.attachmentButtonLabel?.trim() || null,
      sendHoursStart: parsed.data.sendHoursStart ?? null,
      sendHoursEnd: parsed.data.sendHoursEnd ?? null,
      sendHoursTz: parsed.data.sendHoursTz ?? null,
      liveCommentsEnabled: parsed.data.liveCommentsEnabled ?? false,
      refKey: parsed.data.refKey || null,
      adTriggerEnabled: parsed.data.adTriggerEnabled ?? false,
      adIds: parsed.data.adIds ?? [],
      addTags: (parsed.data.addTags ?? []).map((t) => t.toLowerCase()),
      removeTags: (parsed.data.removeTags ?? []).map((t) => t.toLowerCase()),
      dmMessageVariants: (parsed.data.dmMessageVariants ?? []).map((v) => v.trim()).filter(Boolean),
      dmCards: parsed.data.dmCards ?? [],
      ...(parsed.data.condition ? { condition: parsed.data.condition } : {}),
      conditionElseMessage: parsed.data.conditionElseMessage?.trim() || null,
      freeUntil: parsed.data.freeUntil ?? null,
      freeClaimsCap: parsed.data.freeClaimsCap ?? null,
      paidDmMessage: parsed.data.paidDmMessage?.trim() || null,
      httpStepUrl: parsed.data.httpStepUrl || null,
      httpStepField: parsed.data.httpStepField || null,
      smartPublicReplyEnabled: parsed.data.smartPublicReplyEnabled ?? false,
      workspaceId,
      instagramAccountId: instagramAccount.id,
      reportShareSlug: generateReportShareSlug(),
      ...(linkCreates.length > 0
        ? { trackedLinks: { create: linkCreates } }
        : {}),
    },
    include: {
      trackedLinks: true,
    },
  });

  return json(
    { success: true, data: automation },
    { status: 201 }
  );
}

export async function PATCH(ctx: CapabilityContext, input: Input) {
  const context = ctx;

  if (!canManageWorkspace(context.role)) {
    return json(
      { success: false, error: "Only owners and admins can update campaigns" },
      { status: 403 }
    );
  }

  const workspaceId = context.workspaceId;

  const automationId = (input["id"] ?? null);
  if (!automationId) {
    return json(
      { success: false, error: "Missing campaign ID" },
      { status: 400 }
    );
  }

  const body = input;
  const parsed = updateAutomationSchema.safeParse(body);

  if (!parsed.success) {
    return json(
      {
        success: false,
        error: "Invalid input",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const existing = await prisma.automation.findFirst({
    where: { id: automationId, workspaceId, deletedAt: null },
  });

  if (!existing) {
    return json(
      { success: false, error: "Campaign not found" },
      { status: 404 }
    );
  }

  const {
    trackedDestinationUrl,
    secondaryDestinationUrl,
    secondaryButtonLabel,
    ...automationData
  } = parsed.data;

  // Keep dependent fields consistent: any-word clears keywords; a disabled
  // opening DM clears its message and button.
  if (automationData.matchAnyWord === true) automationData.keywords = [];
  if (automationData.openingDmEnabled === false) {
    automationData.openingDmMessage = null;
    automationData.openingDmButtonLabel = null;
  }
  if (automationData.requireFollow === false) {
    automationData.followPromptMessage = null;
    automationData.followPromptButtonLabel = null;
  }
  if (automationData.followUpEnabled === false) {
    automationData.followUpMessage = null;
    automationData.followUpDelayMinutes = 0;
    automationData.followUpSteps = [];
  }
  if (
    !sequenceFits(
      automationData.followUpDelayMinutes ?? existing.followUpDelayMinutes,
      automationData.followUpSteps ??
        (existing.followUpSteps as { delayMinutes: number }[])
    )
  ) {
    return json(
      {
        success: false,
        error:
          "All follow-ups together must go out within 23½ hours, to stay inside Instagram's 24-hour window",
      },
      { status: 400 }
    );
  }
  // Any-post / next-reel campaigns carry no specific post.
  if (automationData.matchAnyPost === true || automationData.pendingNextReel === true) {
    automationData.postId = null;
    automationData.postUrl = null;
  }
  // Keep the public-reply variations list and the legacy single field in sync.
  if (automationData.refKey === "") automationData.refKey = null;
  if (automationData.httpStepUrl === "") automationData.httpStepUrl = null;
  if (automationData.paidDmMessage !== undefined) automationData.paidDmMessage = automationData.paidDmMessage?.trim() || null;
  if (automationData.addTags) automationData.addTags = automationData.addTags.map((t) => t.toLowerCase());
  if (automationData.removeTags) automationData.removeTags = automationData.removeTags.map((t) => t.toLowerCase());
  if (automationData.dmMessageVariants) {
    automationData.dmMessageVariants = automationData.dmMessageVariants.map((v) => v.trim()).filter(Boolean);
  }
  if (automationData.publicReplyMessages !== undefined) {
    const list = automationData.publicReplyMessages
      .map((m) => m.trim())
      .filter(Boolean);
    automationData.publicReplyMessages = list;
    automationData.publicReplyMessage = list[0] ?? null;
  }
  if (automationData.publicReplyEnabled === false) {
    automationData.publicReplyMessages = [];
    automationData.publicReplyMessage = null;
  }

  const updated = await prisma.automation.update({
    where: { id: automationId },
    data: {
      ...automationData,
      // Json columns take Prisma.DbNull, not null, to clear.
      ...(automationData.condition === null ? { condition: Prisma.DbNull } : {}),
    } as Prisma.AutomationUncheckedUpdateInput,
  });

  // Update, create, or clear the campaign's primary tracked link when a
  // destination URL was supplied. `undefined` means "leave it alone".
  if (trackedDestinationUrl !== undefined && trackedDestinationUrl !== null) {
    const primaryLink = await prisma.trackedLink.findFirst({
      where: { automationId },
      orderBy: { createdAt: "asc" },
    });

    if (trackedDestinationUrl === "") {
      if (primaryLink) {
        await prisma.trackedLink.delete({ where: { id: primaryLink.id } });
      }
    } else if (primaryLink) {
      await prisma.trackedLink.update({
        where: { id: primaryLink.id },
        data: { destinationUrl: trackedDestinationUrl },
      });
    } else {
      await prisma.trackedLink.create({
        data: {
          workspaceId,
          automationId,
          slug: generateTrackedLinkSlug(),
          label: "Primary campaign link",
          destinationUrl: trackedDestinationUrl,
        },
      });
    }
  }

  // Update, create, or clear the campaign's second tracked link. It is always
  // the link at index [1] (ordered by createdAt), and its `label` holds the
  // second button's title.
  if (secondaryDestinationUrl !== undefined && secondaryDestinationUrl !== null) {
    const links = await prisma.trackedLink.findMany({
      where: { automationId },
      orderBy: { createdAt: "asc" },
    });
    const secondaryLink = links[1];
    const secondaryLabel = secondaryButtonLabel?.trim() || "Open link";

    if (secondaryDestinationUrl === "") {
      if (secondaryLink) {
        await prisma.trackedLink.delete({ where: { id: secondaryLink.id } });
      }
    } else if (secondaryLink) {
      await prisma.trackedLink.update({
        where: { id: secondaryLink.id },
        data: { destinationUrl: secondaryDestinationUrl, label: secondaryLabel },
      });
    } else {
      await prisma.trackedLink.create({
        data: {
          workspaceId,
          automationId,
          slug: generateTrackedLinkSlug(),
          label: secondaryLabel,
          destinationUrl: secondaryDestinationUrl,
        },
      });
    }
  }

  return json({ success: true, data: updated });
}

export async function DELETE(ctx: CapabilityContext, input: Input) {
  const context = ctx;

  if (!canManageWorkspace(context.role)) {
    return json(
      { success: false, error: "Only owners and admins can delete campaigns" },
      { status: 403 }
    );
  }

  const workspaceId = context.workspaceId;

  const automationId = (input["id"] ?? null);
  if (!automationId) {
    return json(
      { success: false, error: "Missing campaign ID" },
      { status: 400 }
    );
  }

  const existing = await prisma.automation.findFirst({
    where: { id: automationId, workspaceId, deletedAt: null },
  });

  if (!existing) {
    return json(
      { success: false, error: "Campaign not found" },
      { status: 404 }
    );
  }

  // Recently deleted: paused and hidden for 30 days (restore_automation), then purged by cron.
  await prisma.automation.update({
    where: { id: automationId },
    data: { deletedAt: new Date(), isActive: false },
  });

  return json({ success: true, data: { deleted: true, id: automationId, restorable_until: new Date(Date.now() + 30 * 86_400_000).toISOString() } });
}
