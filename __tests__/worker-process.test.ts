/**
 * The worker process: heartbeat at once and every 30 s, the first sweep after
 * 10 s and then on the interval, failures logged without stopping the timers,
 * and stop() closing the worker and every timer.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { close, recordWorkerHeartbeat, reconcileComments } = vi.hoisted(() => ({
  close: vi.fn(),
  recordWorkerHeartbeat: vi.fn(),
  reconcileComments: vi.fn(),
}));

vi.mock("@/lib/queue/dm-worker", () => ({ createDMWorker: () => ({ close }) }));
vi.mock("@/lib/ops/worker-health", () => ({ recordWorkerHeartbeat }));
vi.mock("@/lib/polling/comment-reconciler", () => ({ reconcileComments }));
vi.mock("@/lib/db/client", () => ({ prisma: {} }));

import { startWorkerProcess } from "../lib/queue/worker-process";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const f of [close, recordWorkerHeartbeat, reconcileComments]) f.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("startWorkerProcess", () => {
  it("beats at once and every 30 seconds, with pid, host and start time", async () => {
    const { stop } = startWorkerProcess();
    expect(recordWorkerHeartbeat).toHaveBeenCalledTimes(1);
    expect(recordWorkerHeartbeat).toHaveBeenCalledWith({
      pid: process.pid,
      hostname: expect.any(String),
      startedAt: expect.any(String),
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(recordWorkerHeartbeat).toHaveBeenCalledTimes(3);
    await stop();
  });

  it("sweeps 10 seconds after boot, then every 5 minutes", async () => {
    const { stop } = startWorkerProcess();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(reconcileComments).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reconcileComments).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 10_000);
    expect(reconcileComments).toHaveBeenCalledTimes(2);
    await stop();
  });

  it("keeps going when a heartbeat or a sweep fails, and logs why", async () => {
    recordWorkerHeartbeat.mockRejectedValue(new Error("redis down"));
    reconcileComments.mockRejectedValue(new Error("meta down"));
    const { stop } = startWorkerProcess();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(console.error).toHaveBeenCalledWith("[DM Worker] Heartbeat failed:", "redis down");
    expect(console.error).toHaveBeenCalledWith("[DM Worker] Comment reconciliation failed:", "meta down");
    expect(reconcileComments).toHaveBeenCalledTimes(2);
    await stop();
  });

  it("stop() closes the worker and every timer", async () => {
    const { stop } = startWorkerProcess();
    await stop();
    expect(close).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(recordWorkerHeartbeat).toHaveBeenCalledTimes(1);
    expect(reconcileComments).not.toHaveBeenCalled();
  });
});
