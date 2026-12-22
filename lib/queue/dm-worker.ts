/**
 * The DM worker: one BullMQ worker on the "dm-processing" queue that answers
 * comments, button taps, follow-up steps and incoming messages.
 *
 * Each job kind has its own module under ./dm-worker/:
 *   comment.ts     a comment on a post, reel, ad or live (the main trigger)
 *   postback.ts    a button tap, or a read that stands in for one
 *   follow-up.ts   the next message of a campaign's sequence
 *   message.ts     a DM, story reply or mention, ig.me link or click-to-DM ad
 * Shared sending, the reveal, leads, smart replies and the account's own DM
 * answers live beside them. This file only routes jobs and records failures.
 */

import { Worker, type Job } from "bullmq";
import { prisma } from "@/lib/db/client";
import { recordWorkerAlert } from "@/lib/ops/worker-health";
import {
  FOLLOWUP_JOB_NAME,
  getRedisConnection,
  MESSAGE_JOB_NAME,
  POSTBACK_JOB_NAME,
  TOUCH_JOB_NAME,
  type DmQueueJob,
  type ProcessCommentJob,
  type ProcessFollowUpJob,
  type ProcessMessageJob,
  type ProcessPostbackJob,
} from "./client";
import type { WebhookTouchEvent } from "@/lib/meta/webhook";
import { recordTouch } from "@/lib/person/touches";
import { processComment } from "./dm-worker/comment";
import { processFollowUp } from "./dm-worker/follow-up";
import { processMessage } from "./dm-worker/message";
import { processPostback } from "./dm-worker/postback";
import { formatError, LOG } from "./dm-worker/shared";

export { isEngagement, pickVariant, postFits } from "./dm-worker/campaign";
export { FILES_PAYLOAD_PREFIX } from "./dm-worker/messages";
export { isExcludedPost, mediaKindOf } from "./dm-worker/shared";

/** Retry delays after a failed attempt: 5, 15, then 45 minutes for every later one. */
const BACKOFF_DELAYS_MS = [5 * 60_000, 15 * 60_000, 45 * 60_000];
const CONCURRENCY = 5;

function processJob(job: Job<DmQueueJob>): Promise<void> {
  switch (job.name) {
    case POSTBACK_JOB_NAME:
      return processPostback(job as Job<ProcessPostbackJob>);
    case FOLLOWUP_JOB_NAME:
      return processFollowUp(job as Job<ProcessFollowUpJob>);
    case MESSAGE_JOB_NAME:
      return processMessage(job as Job<ProcessMessageJob>);
    case TOUCH_JOB_NAME:
      return recordTouch(job.data as WebhookTouchEvent).then(() => undefined);
    default:
      // "process-comment", the webhook and the comment sweep queue it.
      return processComment(job as Job<ProcessCommentJob>);
  }
}

/** A failed attempt, as an operational event on its workspace and a worker-health alert. Never throws. */
async function recordJobFailure(job: Job<DmQueueJob> | undefined, error: Error): Promise<void> {
  try {
    const instagramAccountId = job?.data.instagramAccountId;
    const commentId = job && "commentId" in job.data ? job.data.commentId : null;
    const account = instagramAccountId
      ? await prisma.instagramAccount.findUnique({ where: { instagramId: instagramAccountId }, select: { workspaceId: true } })
      : null;

    await prisma.operationalEvent.create({
      data: {
        workspaceId: account?.workspaceId ?? null,
        source: "WORKER",
        level: "ERROR",
        message: `DM worker job ${job?.id ?? "unknown"} failed: ${error.message}`,
        payload: {
          jobId: job?.id ?? null,
          attemptsMade: job?.attemptsMade ?? null,
          instagramAccountId: instagramAccountId ?? null,
          commentId,
        },
      },
    });
    await recordWorkerAlert({
      level: "error",
      message: error.message,
      jobId: job?.id,
      instagramAccountId,
      commentId: commentId ?? undefined,
    });
  } catch (recordError) {
    console.error(`${LOG} Failed to record worker failure:`, formatError(recordError));
  }
}

/** A worker-level error (Redis, the connection), not tied to a job. Never throws. */
function recordWorkerError(error: Error): void {
  prisma.operationalEvent
    .create({
      data: {
        source: "WORKER",
        level: "ERROR",
        message: `DM worker process error: ${error.message}`,
        payload: { name: error.name },
      },
    })
    .catch((recordError) => console.error(`${LOG} Failed to record worker process error:`, formatError(recordError)));
}

export function createDMWorker(): Worker<DmQueueJob> {
  const worker = new Worker<DmQueueJob>("dm-processing", processJob, {
    connection: getRedisConnection(),
    concurrency: CONCURRENCY,
    settings: {
      backoffStrategy: (attemptsMade: number) =>
        BACKOFF_DELAYS_MS[Math.min(attemptsMade - 1, BACKOFF_DELAYS_MS.length - 1)],
    },
  });

  worker.on("completed", (job) => console.log(`${LOG} Job ${job.id} completed`));
  worker.on("failed", (job, error) => {
    console.error(`${LOG} Job ${job?.id} failed (attempt ${job?.attemptsMade}):`, error.message);
    void recordJobFailure(job, error);
  });
  worker.on("error", (error) => {
    console.error(`${LOG} Worker error:`, error.message);
    recordWorkerError(error);
  });

  return worker;
}
