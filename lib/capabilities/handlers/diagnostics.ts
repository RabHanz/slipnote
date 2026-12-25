/**
 * diagnostics.get: everything the Diagnostics page needs to answer "is
 * Slipnote working, and if not, where does it break?" in one read: the job
 * queue, the worker's heartbeat and alerts, and the workspace's latest
 * failures at each stage (webhook in, DM out, token refresh).
 */
import { json, type CapabilityContext } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { getDMQueue } from "@/lib/queue/client";
import { getWorkerAlerts, getWorkerHealth } from "@/lib/ops/worker-health";

const LATEST = 10;
const LATEST_EVENTS = 20;
const newestFirst = { createdAt: "desc" } as const;

/** DM outcomes that mean a comment was seen but no DM went out. */
const DM_PROBLEMS = ["FAILED", "SKIPPED_RATE_LIMIT", "SKIPPED_PLAN_LIMIT", "SKIPPED_NO_MATCH"] as const;

const failedWebhooks = (workspaceId: string) =>
  prisma.webhookEvent.findMany({
    where: { workspaceId, status: "FAILED" },
    orderBy: newestFirst,
    take: LATEST,
    select: { id: true, object: true, errorMessage: true, createdAt: true, processedAt: true },
  });

const dmProblems = (workspaceId: string) =>
  prisma.dmLog.findMany({
    where: { workspaceId, status: { in: [...DM_PROBLEMS] } },
    orderBy: { updatedAt: "desc" },
    take: LATEST,
    select: {
      id: true,
      status: true,
      commentId: true,
      commentText: true,
      errorMessage: true,
      updatedAt: true,
      automation: { select: { name: true } },
    },
  });

const failedTokenRefreshes = (workspaceId: string) =>
  prisma.operationalEvent.findMany({
    where: { workspaceId, source: "TOKEN_REFRESH", level: "ERROR" },
    orderBy: newestFirst,
    take: LATEST,
    select: { id: true, message: true, createdAt: true, payload: true },
  });

/**
 * How many of this workspace's jobs are in each state. The queue is one for the
 * whole server, so each job is asked whose it is.
 * shortcut: looks at the newest 500 a state; page through if a workspace ever queues more.
 */
const JOB_STATES = ["waiting", "active", "delayed", "failed"] as const;
async function ownJobCounts(instagramIds: string[]) {
  const counts = await Promise.all(
    JOB_STATES.map(async (state) => {
      const jobs = await getDMQueue().getJobs([state], 0, 499);
      return [state, jobs.filter((job) => job && instagramIds.includes(job.data.instagramAccountId)).length] as const;
    })
  );
  return Object.fromEntries(counts);
}

/** Only the workspace's own: an event without one names somebody else's job or the server's insides. */
const recentEvents = (workspaceId: string) =>
  prisma.operationalEvent.findMany({
    where: { workspaceId },
    orderBy: newestFirst,
    take: LATEST_EVENTS,
    select: { id: true, source: true, level: true, message: true, createdAt: true, resolvedAt: true },
  });

export async function GET({ workspaceId }: CapabilityContext) {
  const accounts = await prisma.instagramAccount.findMany({ where: { workspaceId }, select: { instagramId: true } });
  const instagramIds = accounts.map((account) => account.instagramId);
  const [queueCounts, workerHealth, workerAlerts, webhookFailures, dmFailures, tokenRefreshFailures, operationalEvents] =
    await Promise.all([
      ownJobCounts(instagramIds),
      getWorkerHealth(),
      getWorkerAlerts(instagramIds, LATEST),
      failedWebhooks(workspaceId),
      dmProblems(workspaceId),
      failedTokenRefreshes(workspaceId),
      recentEvents(workspaceId),
    ]);

  return json({
    success: true,
    data: { queueCounts, workerHealth, workerAlerts, webhookFailures, dmFailures, tokenRefreshFailures, operationalEvents },
  });
}
