import { beforeEach, describe, expect, it, vi } from "vitest";

const { made } = vi.hoisted(() => ({ made: [] as Array<[string, unknown[]]> }));

vi.mock("ioredis", () => ({
  default: class {
    constructor(...args: unknown[]) {
      made.push(["redis", args]);
    }
  },
}));
vi.mock("bullmq", () => ({
  Queue: class {
    constructor(...args: unknown[]) {
      made.push(["queue", args]);
    }
  },
}));

beforeEach(() => {
  made.length = 0;
  vi.resetModules();
  vi.stubEnv("REDIS_URL", "redis://cache.test:6379");
});

describe("queue client", () => {
  it("opens one Redis connection, set up for BullMQ", async () => {
    const { getRedisConnection } = await import("../lib/queue/client");
    const a = getRedisConnection();
    expect(getRedisConnection()).toBe(a);
    expect(made).toEqual([["redis", ["redis://cache.test:6379", { maxRetriesPerRequest: null }]]]);
  });

  it("creates the DM queue once, on that connection, with its retry and cleanup rules", async () => {
    const { getDMQueue, getRedisConnection } = await import("../lib/queue/client");
    const q = getDMQueue();
    expect(getDMQueue()).toBe(q);
    expect(made.map(([k]) => k)).toEqual(["redis", "queue"]);
    expect(made[1][1]).toEqual([
      "dm-processing",
      {
        connection: getRedisConnection(),
        defaultJobOptions: {
          removeOnComplete: { count: 1000 },
          removeOnFail: { age: 300, count: 2000 },
          attempts: 3,
          backoff: { type: "custom" },
        },
      },
    ]);
  });

  it("names the non-comment jobs", async () => {
    const client = await import("../lib/queue/client");
    expect([client.POSTBACK_JOB_NAME, client.FOLLOWUP_JOB_NAME, client.MESSAGE_JOB_NAME]).toEqual([
      "process-postback",
      "process-followup",
      "process-message",
    ]);
  });
});
