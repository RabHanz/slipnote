import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: { db: undefined as unknown, ping: "PONG" as unknown, counts: { waiting: 0 } as unknown, worker: undefined as unknown },
}));
const settle = (v: unknown) => (v instanceof Error ? Promise.reject(v) : v instanceof Promise ? v : Promise.resolve(v));

vi.mock("@/lib/db/client", () => ({ prisma: { $queryRaw: () => settle(m.db) } }));
vi.mock("@/lib/queue/client", () => ({
  getRedisConnection: () => ({ ping: () => settle(m.ping) }),
  getDMQueue: () => ({ getJobCounts: (...states: string[]) => (expect(states).toEqual(["waiting", "active", "delayed", "failed"]), settle(m.counts)) }),
}));
vi.mock("@/lib/ops/worker-health", () => ({ getWorkerHealth: () => settle(m.worker) }));

import { GET, dynamic, runtime } from "../app/api/health/route";

const healthyWorker = { healthy: true, heartbeat: { pid: 1 }, ageMs: 5 };

beforeEach(() => {
  m.db = [{ "?column?": 1 }];
  m.ping = "PONG";
  m.counts = { waiting: 2, active: 0, delayed: 1, failed: 0 };
  m.worker = healthyWorker;
});

async function check() {
  const res = await GET();
  return { status: res.status, body: await res.json() };
}

describe("health route", () => {
  it("is never cached and runs on Node", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(runtime).toBe("nodejs");
  });

  it("is ok with 200 when every check passes", async () => {
    expect(await check()).toEqual({
      status: 200,
      body: {
        status: "ok",
        checks: {
          database: { status: "ok" },
          redis: { status: "ok", detail: "PONG" },
          queue: { status: "ok", counts: { waiting: 2, active: 0, delayed: 1, failed: 0 } },
          worker: healthyWorker,
        },
      },
    });
  });

  it("is degraded with 503 and says which part failed", async () => {
    m.db = new Error("db down");
    m.ping = "LOADING";
    m.counts = Promise.reject("not an error");
    (m.counts as Promise<unknown>).catch(() => {});
    m.worker = new Error("redis gone");
    expect(await check()).toEqual({
      status: 503,
      body: {
        status: "degraded",
        checks: {
          database: { status: "error", detail: "db down" },
          redis: { status: "error", detail: "LOADING" },
          queue: { status: "error", detail: "Queue check failed" },
          worker: { healthy: false, heartbeat: null, ageMs: null, error: "redis gone" },
        },
      },
    });
  });

  it("is degraded when only the worker is stale", async () => {
    m.worker = { healthy: false, heartbeat: { pid: 1 }, ageMs: 999_999 };
    expect((await check()).status).toBe(503);
  });

  it("names a failed check that threw a non-Error", async () => {
    m.db = Promise.reject("x");
    (m.db as Promise<unknown>).catch(() => {});
    m.ping = Promise.reject(1);
    (m.ping as Promise<unknown>).catch(() => {});
    m.worker = Promise.reject(null);
    (m.worker as Promise<unknown>).catch(() => {});
    const { body } = await check();
    expect(body.checks.database).toEqual({ status: "error", detail: "Database check failed" });
    expect(body.checks.redis).toEqual({ status: "error", detail: "Redis check failed" });
    expect(body.checks.worker.error).toBe("Worker check failed");
  });

  it("fails a check that doesn't answer within five seconds instead of hanging", async () => {
    vi.useFakeTimers();
    try {
      m.ping = new Promise(() => {});
      m.worker = new Promise(() => {});
      const pending = check();
      await vi.advanceTimersByTimeAsync(5000);
      const { status, body } = await pending;
      expect(status).toBe(503);
      expect(body.checks.redis).toEqual({ status: "error", detail: "Redis check timed out after 5 s" });
      expect(body.checks.worker).toEqual({ healthy: false, heartbeat: null, ageMs: null, error: "Worker check timed out after 5 s" });
      expect(body.checks.database).toEqual({ status: "ok" });
    } finally {
      vi.useRealTimers();
    }
  });
});

