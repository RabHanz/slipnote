import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { activity, dailyTotals, totals, totalsBy } from "@/lib/spine/read";
import { calculateCtr } from "@/lib/tracking/analytics";

/**
 * The numbers behind Today. Every count comes from the event spine through
 * lib/spine/read.ts, the same definitions the Keywords list, the Funnel and
 * the Delivery log use, so the screens agree. A button tap is a tap here,
 * never a comment.
 */
export async function GET(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;
  const userId = ctx.userId;

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const fortnightStart = new Date(todayStart);
  fortnightStart.setDate(fortnightStart.getDate() - 13);
  // Today and the six days before it: the "this week" the home page reports.
  const sevenDayStart = new Date(todayStart);
  sevenDayStart.setDate(sevenDayStart.getDate() - 6);

  const requested = input["instagramAccountId"] ?? null;
  const selectedAccountId = requested && requested !== "all" ? requested : null;
  const accountFilter = selectedAccountId ? { instagramAccountId: selectedAccountId } : {};
  const scope = { workspaceId, instagramAccountId: selectedAccountId };

  const [workspace, instagramAccounts, totalAutomations, activeAutomations, user, people, pendingApprovals, all, month, today, days, byKeyword, threads] =
    await Promise.all([
      prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true, dmsSentThisPeriod: true } }),
      prisma.instagramAccount.findMany({
        where: { workspaceId },
        orderBy: { connectedAt: "desc" },
        select: { id: true, username: true, instagramId: true, name: true, tokenExpiresAt: true, webhookSubscribed: true },
      }),
      prisma.automation.count({ where: { workspaceId, deletedAt: null, ...accountFilter } }),
      prisma.automation.count({ where: { workspaceId, isActive: true, deletedAt: null, ...accountFilter } }),
      userId ? prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } }) : Promise.resolve(null),
      prisma.journeyEvent.findMany({
        where: { workspaceId, personId: { not: null }, ...accountFilter },
        distinct: ["personId"],
        select: { personId: true },
      }),
      prisma.smartReply.count({ where: { workspaceId, status: "PENDING_APPROVAL", ...accountFilter } }),
      totals(scope),
      totals({ ...scope, since: monthStart }),
      totals({ ...scope, since: todayStart }),
      dailyTotals({ ...scope, since: fortnightStart }, 14),
      totalsBy("keyword", scope),
      activity({ workspaceId, instagramAccountId: selectedAccountId, limit: 12, only: input["only"] === "comments" ? "comments" : null }),
    ]);

  const lastWeek = days.slice(7);
  const sum = (field: "matched" | "sent" | "failed" | "clicks" | "leads") => lastWeek.reduce((n, d) => n + d[field], 0);
  const topKeywords = [...byKeyword.entries()]
    .map(([keyword, t]) => ({ keyword: keyword.toUpperCase(), count: t.sent }))
    .filter((k) => k.count > 0)
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword))
    .slice(0, 10);
  const firstName = user?.name?.trim().split(/\s+/)[0] || user?.email?.split("@")[0] || null;

  return json({
    success: true,
    data: {
      userName: firstName,
      contactsCount: people.length,
      workspace,
      instagramAccount: instagramAccounts[0] ?? null,
      instagramAccounts,
      selectedInstagramAccountId: selectedAccountId,
      totalAutomations,
      activeAutomations,
      dmsSentToday: today.sent,
      dmsSentWeek: sum("sent"),
      dmsSentMonth: month.sent,
      dmsSkippedMonth: month.skipped,
      dmsFailedMonth: month.failed,
      totalDMs: all.sent,
      clicksThisMonth: month.clicks,
      totalClicks: all.clicks,
      ctrThisMonth: calculateCtr(month.clicks, month.sent),
      topKeywords,
      dailyDMs: lastWeek.map((d) => ({ date: new Date(d.date).toLocaleDateString("en-US", { weekday: "short" }), count: d.sent })),
      days: days.map((d) => ({ date: d.date, sent: d.sent, failed: d.failed, matched: d.matched })),
      week: { matched: sum("matched"), sent: sum("sent"), failed: sum("failed"), clicks: sum("clicks"), leads: sum("leads") },
      pendingApprovals,
      // What happened lately, as threads: the comment or message that started it, with every step under it.
      activity: threads,
    },
  });
}
