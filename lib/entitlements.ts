import { prisma } from "@/lib/db/client";

/**
 * The one entitlement check for the hosted-only paid features.
 *
 * Self-hosted (the default, SLIPNOTE_HOSTED unset): every feature is on.
 * Hosted (SLIPNOTE_HOSTED=1): a feature is on when the workspace's plan lists it.
 * Plans carry no prices here; pricing lives elsewhere.
 */
export const PRO_FEATURES = [
  "smart_replies", // model-written replies and DM answers (usage-metered when hosted)
  "multiple_accounts", // more than one Instagram account per workspace
  "ab_dms", // DM versions sent at random
  "integrations", // HubSpot, Google Sheets, outgoing webhooks for Zapier/Make
  "team_seats", // inviting members beyond the owner
] as const;
export type ProFeature = (typeof PRO_FEATURES)[number];

const PLAN_FEATURES: Record<string, readonly ProFeature[]> = {
  free: [],
  pro: PRO_FEATURES,
};

export function isHosted(): boolean {
  return process.env.SLIPNOTE_HOSTED === "1" || process.env.SLIPNOTE_HOSTED === "true";
}

/** Pure form of the check, for callers that already hold the plan. Unknown plans get nothing. */
export function planAllows(plan: string | null | undefined, feature: ProFeature, hosted = isHosted()): boolean {
  if (!hosted) return true;
  return (PLAN_FEATURES[plan ?? "free"] ?? []).includes(feature);
}

export async function workspaceHas(workspaceId: string, feature: ProFeature): Promise<boolean> {
  if (!isHosted()) return true;
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { plan: true } });
  return planAllows(ws?.plan, feature, true);
}

/**
 * A campaign as the worker may run it: smart replies and A/B versions switched
 * off when the workspace's plan lacks them. The stored campaign is untouched.
 */
export async function withCampaignEntitlements<
  T extends {
    workspaceId: string;
    smartRepliesEnabled: boolean;
    smartPublicReplyEnabled?: boolean | null;
    dmMessageVariants?: string[] | null;
  },
>(campaign: T): Promise<T> {
  if (!isHosted()) return campaign;
  const [smart, ab] = await Promise.all([
    workspaceHas(campaign.workspaceId, "smart_replies"),
    workspaceHas(campaign.workspaceId, "ab_dms"),
  ]);
  return {
    ...campaign,
    ...(smart ? {} : { smartRepliesEnabled: false, smartPublicReplyEnabled: false }),
    ...(ab ? {} : { dmMessageVariants: [] }),
  };
}

export const PLAN_REQUIRED_STATUS = 402;
export function planRequiredBody(feature: ProFeature) {
  return { success: false, error: "Your plan does not include this feature.", feature };
}
