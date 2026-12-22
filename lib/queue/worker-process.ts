/**
 * The worker process around the DM worker: a heartbeat for the health page and
 * the comment sweep on a timer, both of which must keep running when one round
 * fails, and a clean stop on SIGINT or SIGTERM.
 *
 * The sweep runs here, not as a cron route, because it has to fire every few
 * minutes and the hosting's free crons run once a day.
 */

import os from "node:os";
import { recordWorkerHeartbeat } from "@/lib/ops/worker-health";
import { sweepFollowThanks } from "@/lib/follow/thanks";
import { reconcileComments } from "@/lib/polling/comment-reconciler";
import { createDMWorker } from "@/lib/queue/dm-worker";
import { LOG } from "@/lib/queue/dm-worker/shared";
import { sendOwnerDigests } from "@/lib/smart/owner-digest";

export const HEARTBEAT_INTERVAL_MS = 30_000;
/** The first sweep waits a little after boot so the worker is up first. */
export const FIRST_SWEEP_DELAY_MS = 10_000;
export const sweepIntervalMs = () => Number(process.env.COMMENT_POLL_INTERVAL_MS ?? 5 * 60_000);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Unknown error");

/** Runs `task`, logging a failure under `label` instead of throwing. */
async function guarded(label: string, task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (error) {
    console.error(`${LOG} ${label}:`, messageOf(error));
  }
}

/** The periodic jobs beside the queue worker. Each runs in its own guard. */
export async function sweep(): Promise<void> {
  await guarded("Comment reconciliation failed", reconcileComments);
  await guarded("Owner digest failed", () => sendOwnerDigests());
  await guarded("Follow thanks sweep failed", async () => {
    const follows = await sweepFollowThanks();
    if (follows.thanked || follows.errors) console.log(`${LOG} Follow thanks:`, follows);
  });
}

/** Starts the worker, its heartbeat and the sweep. Returns `stop`, which closes the worker and the timers. */
export function startWorkerProcess(): { stop: () => Promise<void> } {
  const worker = createDMWorker();
  const startedAt = new Date().toISOString();
  console.log(`${LOG} Started`);

  const heartbeat = () =>
    guarded("Heartbeat failed", () => recordWorkerHeartbeat({ pid: process.pid, hostname: os.hostname(), startedAt }));
  void heartbeat();
  const heartbeatTimer = setInterval(() => void heartbeat(), HEARTBEAT_INTERVAL_MS);

  const firstSweep = setTimeout(() => void sweep(), FIRST_SWEEP_DELAY_MS);
  const sweepTimer = setInterval(() => void sweep(), sweepIntervalMs());

  return {
    async stop() {
      clearInterval(heartbeatTimer);
      clearTimeout(firstSweep);
      clearInterval(sweepTimer);
      await worker.close();
    },
  };
}
