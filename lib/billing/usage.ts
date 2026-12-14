import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/app/generated/prisma/client";

/**
 * The per-workspace monthly DM counter. Every DM a campaign sends takes one
 * slot first and gives it back if the send fails, so the count shown on the
 * dashboard is DMs actually sent this month.
 *
 * Self-hosted: there is no plan cap, only Meta's own limits. The ceiling below
 * is "unlimited" while still fitting the Int column it is compared against.
 */
const MONTHLY_DM_LIMIT = 2_000_000_000;

export interface WorkspaceDMReservation {
  allowed: boolean;
  reserved: boolean;
  remaining: number;
  limit: number;
  /** The month the slot was counted in; pass it back to release the slot. */
  periodStart: Date | null;
}

/** Midnight on the 1st of this month, in the server's time zone. */
function currentMonthStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function refused(limit: number, periodStart: Date | null, remaining = 0): WorkspaceDMReservation {
  return { allowed: false, reserved: false, remaining, limit, periodStart };
}

/** Takes one DM slot for this month, starting a new month's count first if one has begun. */
export async function reserveWorkspaceDMSend(workspaceId: string): Promise<WorkspaceDMReservation> {
  return prisma.$transaction(async (tx) => {
    const monthStart = currentMonthStart();
    await startNewMonthIfDue(tx, workspaceId, monthStart);

    const usage = await tx.workspace.findUnique({
      where: { id: workspaceId },
      select: { usagePeriodStart: true, dmsSentThisPeriod: true },
    });
    if (!usage) return refused(0, null);

    const limit = MONTHLY_DM_LIMIT;
    if (usage.dmsSentThisPeriod >= limit) return refused(limit, usage.usagePeriodStart);

    // The guard in the where clause makes the increment atomic: a concurrent
    // reservation that took the last slot leaves nothing to update.
    const taken = await tx.workspace.updateMany({
      where: {
        id: workspaceId,
        usagePeriodStart: { gte: monthStart },
        dmsSentThisPeriod: { lt: limit },
      },
      data: { dmsSentThisPeriod: { increment: 1 } },
    });

    if (taken.count === 0) {
      const now = await tx.workspace.findUnique({
        where: { id: workspaceId },
        select: { dmsSentThisPeriod: true, usagePeriodStart: true },
      });
      return refused(
        limit,
        now?.usagePeriodStart ?? usage.usagePeriodStart,
        Math.max(0, limit - (now?.dmsSentThisPeriod ?? limit))
      );
    }

    return {
      allowed: true,
      reserved: true,
      remaining: Math.max(0, limit - usage.dmsSentThisPeriod - 1),
      limit,
      periodStart: usage.usagePeriodStart,
    };
  });
}

/** Gives back a slot taken by reserveWorkspaceDMSend. A slot from an earlier month stays counted there. */
export async function releaseWorkspaceDMReservation(workspaceId: string, periodStart: Date | null) {
  if (!periodStart) return { count: 0 };

  return prisma.workspace.updateMany({
    where: { id: workspaceId, usagePeriodStart: periodStart, dmsSentThisPeriod: { gt: 0 } },
    data: { dmsSentThisPeriod: { decrement: 1 } },
  });
}

async function startNewMonthIfDue(tx: Prisma.TransactionClient, workspaceId: string, monthStart: Date) {
  await tx.workspace.updateMany({
    where: { id: workspaceId, usagePeriodStart: { lt: monthStart } },
    data: { usagePeriodStart: monthStart, dmsSentThisPeriod: 0 },
  });
}
