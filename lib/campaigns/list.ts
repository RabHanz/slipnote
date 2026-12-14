/**
 * The campaign list with its numbers, as list_automations and get_automation return it.
 *
 * It is read-your-writes (a campaign just created or imported must show up at
 * once), so the caller must never let it be cached.
 */

import { prisma } from "@/lib/db/client";
import { totalsBy } from "@/lib/spine/read";
import { calculateCtr, normalizeTopKeywords } from "@/lib/tracking/analytics";
import { buildTrackedUrl } from "@/lib/tracking/message";
import { buildReportUrl, generateReportShareSlug } from "@/lib/reports/share";

const TOP_KEYWORDS = 3;

type CampaignStats = {
  sent: number;
  skipped: number;
  failed: number;
  clicks: number;
  topKeywords: { keyword: string; count: number }[];
  /** Comments and messages a keyword answered. A button tap is not a run. */
  runs: number;
  ctr: number;
  /** A/B: how many got each version of the DM (0 = the main one), by version. */
  variants: { variant: number; sent: number }[];
};

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return groups;
}

/** The workspace's live campaigns, newest first; `instagramAccountId` narrows to one account. */
export async function listCampaigns(workspaceId: string, instagramAccountId?: string) {
  const campaigns = await prisma.automation.findMany({
    where: { workspaceId, deletedAt: null, ...(instagramAccountId ? { instagramAccountId } : {}) },
    include: {
      instagramAccount: { select: { username: true, instagramId: true } },
      _count: { select: { dmLogs: true } },
      trackedLinks: {
        select: { id: true, slug: true, label: true, destinationUrl: true, _count: { select: { clicks: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  // Every campaign has a shareable report; one made before reports existed gets its link now.
  const withReports = await Promise.all(
    campaigns.map(async (campaign) => {
      if (campaign.reportShareSlug) return campaign;
      const { reportShareSlug } = await prisma.automation.update({
        where: { id: campaign.id },
        data: { reportShareSlug: generateReportShareSlug() },
        select: { reportShareSlug: true },
      });
      return { ...campaign, reportShareSlug };
    })
  );

  // Sent, skipped, failed, clicks and runs come from the spine: the same numbers Today and the Funnel show.
  const [spineTotals, keywordRows, variantRows] = await Promise.all([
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
  const keywordsByCampaign = groupBy(keywordRows, (row) => row.automationId);
  const variantsByCampaign = groupBy(variantRows, (row) => row.automationId);

  function statsFor(id: string): CampaignStats {
    const totals = spineTotals.get(id);
    const sent = totals?.sent ?? 0;
    const clicks = totals?.clicks ?? 0;
    return {
      sent,
      skipped: totals?.skipped ?? 0,
      failed: totals?.failed ?? 0,
      clicks,
      topKeywords: normalizeTopKeywords(
        (keywordsByCampaign.get(id) ?? []).map((row) => ({ matchedKeyword: row.matchedKeyword, _count: row._count._all })),
        TOP_KEYWORDS
      ),
      runs: totals?.matched ?? 0,
      ctr: calculateCtr(clicks, sent),
      variants: (variantsByCampaign.get(id) ?? [])
        .map((row) => ({ variant: row.variant as number, sent: row._count._all }))
        .sort((a, b) => a.variant - b.variant),
    };
  }

  return withReports.map((campaign) => ({
    ...campaign,
    trackedLinks: campaign.trackedLinks.map((link) => ({ ...link, trackedUrl: buildTrackedUrl(link.slug) })),
    reportUrl: campaign.reportShareSlug ? buildReportUrl(campaign.reportShareSlug) : null,
    analytics: statsFor(campaign.id),
  }));
}
