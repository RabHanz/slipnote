/**
 * automations.import: creates many campaigns on one account in a single call,
 * from an export of another tool or an agent's list. A post can carry only one
 * live campaign, so rows for a post that already has one (here, or earlier in
 * the same import) are skipped and reported by row number.
 */
import { z } from "zod";
import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { generateReportShareSlug } from "@/lib/reports/share";
import { generateTrackedLinkSlug } from "@/lib/tracking/server";
import { canManageWorkspace } from "@/lib/workspace-access";

const NAME_MAX = 100;
const GOAL_MAX = 120;
const MESSAGE_MAX = 1000;

export const campaignSchema = z.object({
  postId: z.string().min(1),
  postUrl: z.string().optional().nullable(),
  keywords: z.array(z.string().min(1).max(50)).min(1).max(10),
  dmMessage: z.string().min(1).max(MESSAGE_MAX),
  name: z.string().max(NAME_MAX).optional().nullable(),
  goal: z.string().max(GOAL_MAX).optional().nullable(),
  publicReplyMessage: z.string().max(MESSAGE_MAX).optional().nullable(),
  trackedUrl: z.string().optional().nullable(),
  wholeWordMatch: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true),
});

export const importSchema = z.object({
  instagramAccountId: z.string().min(1),
  campaigns: z.array(campaignSchema).min(1).max(200),
});

type ImportedCampaign = z.infer<typeof campaignSchema>;

/** Only web links are kept; anything else (a bare path, javascript:, ftp:) is dropped. */
const webUrlOrNull = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);

/** Trimmed and cut to length; "" when there is nothing. */
const clean = (text: string | null | undefined, max: number) => (text ?? "").trim().slice(0, max);

export async function POST(ctx: CapabilityContext, input: Input) {
  if (!canManageWorkspace(ctx.role)) {
    return json({ success: false, error: "Only owners and admins can import campaigns" }, { status: 403 });
  }

  const parsed = importSchema.safeParse(input);
  if (!parsed.success) return json({ success: false, error: "Invalid import data" }, { status: 400 });

  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, parsed.data.instagramAccountId);
  if (!account) return json({ success: false, error: "Instagram account not found" }, { status: 400 });

  const live = await prisma.automation.findMany({
    where: { instagramAccountId: account.id, deletedAt: null },
    select: { postId: true },
  });
  const postsWithCampaign = new Set(live.map((a) => a.postId));

  const created: { name: string; postId: string }[] = [];
  const skipped: { row: number; reason: string }[] = [];

  for (const [index, campaign] of parsed.data.campaigns.entries()) {
    if (postsWithCampaign.has(campaign.postId)) {
      skipped.push({ row: index + 1, reason: "a campaign already exists for this post" });
      continue;
    }

    const name = clean(campaign.name, NAME_MAX) || `Imported: ${campaign.keywords[0]}`;
    await prisma.automation.create({ data: automationData(ctx.workspaceId, account.id, name, campaign) });
    postsWithCampaign.add(campaign.postId);
    created.push({ name, postId: campaign.postId });
  }

  return json({ success: true, data: { created, skipped } });
}

function automationData(workspaceId: string, instagramAccountId: string, name: string, campaign: ImportedCampaign) {
  const publicReply = clean(campaign.publicReplyMessage, MESSAGE_MAX);
  const trackedUrl = webUrlOrNull(campaign.trackedUrl);

  return {
    name,
    goal: clean(campaign.goal, GOAL_MAX) || null,
    postId: campaign.postId,
    postUrl: webUrlOrNull(campaign.postUrl),
    keywords: campaign.keywords,
    dmMessage: campaign.dmMessage.slice(0, MESSAGE_MAX),
    publicReplyEnabled: Boolean(publicReply),
    publicReplyMessage: publicReply || null,
    isActive: campaign.isActive,
    wholeWordMatch: campaign.wholeWordMatch,
    workspaceId,
    instagramAccountId,
    reportShareSlug: generateReportShareSlug(),
    ...(trackedUrl && {
      trackedLinks: {
        create: {
          workspaceId,
          slug: generateTrackedLinkSlug(),
          label: "Primary campaign link",
          destinationUrl: trackedUrl,
        },
      },
    }),
  };
}
