import { beforeEach, describe, expect, it, vi } from "vitest";

const { redis } = vi.hoisted(() => {
  const strings = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const calls: unknown[][] = [];
  return {
    redis: {
      strings,
      lists,
      calls,
      async set(...args: unknown[]) {
        calls.push(["set", ...args]);
        strings.set(args[0] as string, args[1] as string);
      },
      async get(key: string) {
        return strings.get(key) ?? null;
      },
      async lpush(key: string, value: string) {
        calls.push(["lpush", key]);
        lists.set(key, [value, ...(lists.get(key) ?? [])]);
      },
      async ltrim(key: string, start: number, stop: number) {
        calls.push(["ltrim", key, start, stop]);
        lists.set(key, (lists.get(key) ?? []).slice(start, stop + 1));
      },
      async lrange(key: string, start: number, stop: number) {
        calls.push(["lrange", key, start, stop]);
        return (lists.get(key) ?? []).slice(start, stop + 1);
      },
    },
  };
});
vi.mock("@/lib/queue/client", () => ({ getRedisConnection: () => redis }));

import { getWorkerAlerts, getWorkerHealth, recordWorkerAlert, recordWorkerHeartbeat } from "../lib/ops/worker-health";

const NOW = new Date("2026-12-14T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  redis.strings.clear();
  redis.lists.clear();
  redis.calls.length = 0;
});

describe("worker heartbeat", () => {
  it("stores the heartbeat for two minutes", async () => {
    await recordWorkerHeartbeat({ pid: 7, hostname: "box", startedAt: "2026-12-14T09:00:00.000Z" });
    expect(redis.calls).toEqual([
      [
        "set",
        "health:worker:dm",
        JSON.stringify({ pid: 7, hostname: "box", startedAt: "2026-12-14T09:00:00.000Z", status: "running", worker: "dm", checkedAt: NOW.toISOString() }),
        "EX",
        120,
      ],
    ]);
  });

  it("is healthy up to two minutes after the last beat", async () => {
    await recordWorkerHeartbeat({ pid: 7 });
    vi.setSystemTime(NOW.getTime() + 120_000);
    expect(await getWorkerHealth()).toEqual({
      healthy: true,
      heartbeat: { pid: 7, status: "running", worker: "dm", checkedAt: NOW.toISOString() },
      ageMs: 120_000,
    });
    vi.setSystemTime(NOW.getTime() + 120_001);
    expect((await getWorkerHealth()).healthy).toBe(false);
  });

  it("is unhealthy with no beat or an unreadable one", async () => {
    expect(await getWorkerHealth()).toEqual({ healthy: false, heartbeat: null, ageMs: null });
    redis.strings.set("health:worker:dm", "{nope");
    expect(await getWorkerHealth()).toEqual({ healthy: false, heartbeat: null, ageMs: null });
  });
});

describe("worker alerts", () => {
  it("keeps the newest 25, newest first", async () => {
    for (let i = 1; i <= 27; i++) await recordWorkerAlert({ level: "error", message: `m${i}`, jobId: `j${i}` });
    expect(redis.lists.get("alerts:worker:dm")).toHaveLength(25);
    expect(redis.calls.slice(0, 2)).toEqual([["lpush", "alerts:worker:dm"], ["ltrim", "alerts:worker:dm", 0, 24]]);
    const alerts = await getWorkerAlerts(3);
    expect(alerts).toEqual([27, 26, 25].map((i) => ({ level: "error", message: `m${i}`, jobId: `j${i}`, createdAt: NOW.toISOString() })));
    expect(redis.calls.at(-1)).toEqual(["lrange", "alerts:worker:dm", 0, 2]);
  });

  it("reads ten by default and drops unreadable entries", async () => {
    redis.lists.set("alerts:worker:dm", ["{bad", JSON.stringify({ level: "warning", message: "ok", createdAt: "x" }), "null"]);
    expect(await getWorkerAlerts()).toEqual([{ level: "warning", message: "ok", createdAt: "x" }]);
    expect(redis.calls.at(-1)).toEqual(["lrange", "alerts:worker:dm", 0, 9]);
    await getWorkerAlerts(0);
    expect(redis.calls.at(-1)).toEqual(["lrange", "alerts:worker:dm", 0, 0]);
  });
});
