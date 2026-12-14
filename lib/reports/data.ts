/**
 * The public report for a campaign whose owner turned sharing on. Anyone with
 * the link can read it, so it carries totals only: no commenter, message or
 * log row leaves this function.
 */

import { prisma } from "@/lib/db/client";
import { buildReportUrl, isReportBranded } from "@/lib/reports/share";
import { calculateCtr, normalizeTopKeywords, summarizeDmStatuses } from "@/lib/tracking/analytics";

const DAYS_SHOWN = 7;

/** "example.com" for a link's destination (www. dropped); the raw text if it isn't a URL. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The server's calendar days, oldest first, ending today: [start, next day's start). */
function lastDays(count: number): Array<{ start: Date; end: Date }> {
  const today = new Date();
  return Array.from({ length: count }, (_, i) => {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1 - i));
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { start, end };
  });
}

/** The shared report for this link, or null when there is no such link or sharing was turned off. */
export async function getCampaignReportBySlug(shareSlug: string) {
  const campaign = await prisma.automation.findFirst({
    where: { reportShareSlug: shareSlug, reportShareEnabled: true, deletedAt: null },
    select: {
      id: true,
      workspaceId: true,
      name: true,
      goal: true,
      postUrl: true,
      keywords: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      reportShareSlug: true,
      workspace: { select: { name: true } },
      instagramAccount: { select: { username: true } },
      trackedLinks: {
        select: { id: true, slug: true, destinationUrl: true, _count: { select: { clicks: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!campaign?.reportShareSlug) return null;

  // Every count below is scoped to this campaign in its own workspace.
  const own = { workspaceId: campaign.workspaceId, automationId: campaign.id };

  const [byStatus, clicks, byKeyword, lastSent] = await Promise.all([
    prisma.dmLog.groupBy({ by: ["status"], where: own, _count: { _all: true } }),
    prisma.linkClick.count({ where: own }),
    prisma.dmLog.groupBy({
      by: ["matchedKeyword"],
      where: { ...own, matchedKeyword: { not: null } },
      _count: { _all: true },
    }),
    prisma.dmLog.findFirst({
      where: { ...own, status: "SENT" },
      orderBy: { dmSentAt: "desc" },
      select: { dmSentAt: true, createdAt: true },
    }),
  ]);

  const statuses = summarizeDmStatuses(byStatus.map((row) => ({ status: row.status, _count: row._count._all })));
  const topKeywords = normalizeTopKeywords(
    byKeyword.map((row) => ({ matchedKeyword: row.matchedKeyword, _count: row._count._all }))
  );

  const daily = await Promise.all(
    lastDays(DAYS_SHOWN).map(async ({ start, end }) => {
      const that = { createdAt: { gte: start, lt: end } };
      const [sent, dayClicks] = await Promise.all([
        prisma.dmLog.count({ where: { ...own, status: "SENT", ...that } }),
        prisma.linkClick.count({ where: { ...own, ...that } }),
      ]);
      return { date: start.toLocaleDateString("en-US", { month: "short", day: "numeric" }), sent, clicks: dayClicks };
    })
  );

  return {
    shareSlug: campaign.reportShareSlug,
    reportUrl: buildReportUrl(campaign.reportShareSlug),
    generatedAt: new Date(),
    branded: isReportBranded(),
    workspace: { name: campaign.workspace.name },
    campaign: {
      name: campaign.name,
      goal: campaign.goal,
      postUrl: campaign.postUrl,
      keywords: campaign.keywords,
      isActive: campaign.isActive,
      createdAt: campaign.createdAt,
      updatedAt: campaign.updatedAt,
      instagramUsername: campaign.instagramAccount.username,
    },
    metrics: {
      sent: statuses.sent,
      skipped: statuses.skipped,
      failed: statuses.failed,
      clicks,
      ctr: calculateCtr(clicks, statuses.sent),
      // Older logs have no send time; their creation time is the closest thing.
      latestSentAt: lastSent?.dmSentAt ?? lastSent?.createdAt ?? null,
    },
    topKeywords,
    daily,
    trackedLinks: campaign.trackedLinks.map((link) => ({
      slug: link.slug,
      destinationHost: hostOf(link.destinationUrl),
      clicks: link._count.clicks,
    })),
  };
}
