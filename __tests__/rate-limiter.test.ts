/**
 * Rate Limiter — Unit Tests
 *
 * Tests the hourly private-reply cap enforcement using mocked Redis.
 * Assertions derive from RATE_LIMIT_MAX so they survive a change to the cap.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGet, mockEval, mockDel } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockEval: vi.fn(),
  mockDel: vi.fn(),
}));

vi.mock("ioredis", () => {
  const MockRedis = vi.fn().mockImplementation(function (
    this: Record<string, unknown>
  ) {
    this.get = mockGet;
    this.eval = mockEval;
    this.del = mockDel;
    return this;
  });
  return { default: MockRedis };
});

vi.stubEnv("REDIS_URL", "redis://localhost:6379");

import {
  checkRateLimit,
  incrementDMCounter,
  reserveDMSlot,
  RATE_LIMIT_MAX,
} from "../lib/utils/rate-limiter";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("checkRateLimit", () => {
  it("should allow when count is below limit", async () => {
    mockGet.mockResolvedValue("50");

    const result = await checkRateLimit("account_123");

    expect(result.allowed).toBe(true);
    expect(result.currentCount).toBe(50);
    expect(result.remainingDMs).toBe(RATE_LIMIT_MAX - 50);
    expect(result.shouldRequeue).toBe(false);
    expect(result.shouldSkip).toBe(false);
    expect(result.reserved).toBe(false);
  });

  it("should allow when no previous count exists", async () => {
    mockGet.mockResolvedValue(null);

    const result = await checkRateLimit("account_123");

    expect(result.allowed).toBe(true);
    expect(result.currentCount).toBe(0);
    expect(result.remainingDMs).toBe(RATE_LIMIT_MAX);
  });

  it("should deny when count reaches the limit", async () => {
    mockGet.mockResolvedValue(String(RATE_LIMIT_MAX));

    const result = await checkRateLimit("account_123");

    expect(result.allowed).toBe(false);
    expect(result.shouldRequeue).toBe(true);
    expect(result.shouldSkip).toBe(false);
  });

  it("should skip after max requeue attempts", async () => {
    mockGet.mockResolvedValue(String(RATE_LIMIT_MAX));

    const result = await checkRateLimit("account_123", 3);

    expect(result.allowed).toBe(false);
    expect(result.shouldRequeue).toBe(false);
    expect(result.shouldSkip).toBe(true);
  });
});

describe("reserveDMSlot", () => {
  it("should atomically reserve a slot when below the hourly cap", async () => {
    mockEval.mockResolvedValue([1, 51, 139]);

    const result = await reserveDMSlot("account_123");

    expect(mockEval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      "rate:dm:account_123",
      RATE_LIMIT_MAX,
      3600
    );
    expect(result.allowed).toBe(true);
    expect(result.reserved).toBe(true);
    expect(result.currentCount).toBe(51);
    expect(result.remainingDMs).toBe(139);
  });

  it("should recommend requeue when the atomic reserve is denied", async () => {
    mockEval.mockResolvedValue([0, RATE_LIMIT_MAX, 0]);

    const result = await reserveDMSlot("account_123", 0);

    expect(result.allowed).toBe(false);
    expect(result.reserved).toBe(false);
    expect(result.shouldRequeue).toBe(true);
    expect(result.shouldSkip).toBe(false);
  });

  it("should skip after max requeue attempts", async () => {
    mockEval.mockResolvedValue(["0", String(RATE_LIMIT_MAX), "0"]);

    const result = await reserveDMSlot("account_123", 3);

    expect(result.allowed).toBe(false);
    expect(result.shouldRequeue).toBe(false);
    expect(result.shouldSkip).toBe(true);
  });
});

describe("incrementDMCounter", () => {
  it("should use the atomic reservation path", async () => {
    mockEval.mockResolvedValue([1, 51, 139]);

    const count = await incrementDMCounter("account_123");

    expect(mockEval).toHaveBeenCalled();
    expect(count).toBe(51);
  });
});

describe("reserveDMSlot, exact results", () => {
  const blocked = { allowed: false, remainingDMs: 0, reserved: false };

  it("reserves against one key per account, with the cap and a one-hour window", async () => {
    mockEval.mockResolvedValue([1, 1, RATE_LIMIT_MAX - 1]);
    expect(await reserveDMSlot("17841")).toEqual({
      allowed: true,
      currentCount: 1,
      remainingDMs: RATE_LIMIT_MAX - 1,
      shouldRequeue: false,
      requeueDelayMs: 0,
      shouldSkip: false,
      reserved: true,
    });
    expect(mockEval).toHaveBeenCalledTimes(1);
    const [script, keys, key, max, ttl] = mockEval.mock.calls[0];
    expect([keys, key, max, ttl]).toEqual([1, "rate:dm:17841", 750, 3600]);
    expect(script).toMatch(/INCR/);
    expect(script).toMatch(/EXPIRE/);
  });

  it("asks for a 30-minute requeue on attempts 0 to 2", async () => {
    mockEval.mockResolvedValue([0, RATE_LIMIT_MAX, 0]);
    for (const attempt of [0, 1, 2]) {
      expect(await reserveDMSlot("a", attempt)).toEqual({
        ...blocked,
        currentCount: RATE_LIMIT_MAX,
        shouldRequeue: true,
        requeueDelayMs: 30 * 60 * 1000,
        shouldSkip: false,
      });
    }
  });

  it("gives up from attempt 3 on", async () => {
    mockEval.mockResolvedValue([0, "751", "0"]);
    for (const attempt of [3, 7]) {
      expect(await reserveDMSlot("a", attempt)).toEqual({
        ...blocked,
        currentCount: 751,
        shouldRequeue: false,
        requeueDelayMs: 0,
        shouldSkip: true,
      });
    }
  });

  it("treats an unreadable script answer as a refusal", async () => {
    mockEval.mockResolvedValue(null);
    expect(await reserveDMSlot("a")).toEqual({
      ...blocked,
      currentCount: 0,
      shouldRequeue: true,
      requeueDelayMs: 30 * 60 * 1000,
      shouldSkip: false,
    });
  });

  it("passes a Redis error through to the caller", async () => {
    mockEval.mockRejectedValue(new Error("connection lost"));
    await expect(reserveDMSlot("a")).rejects.toThrow("connection lost");
  });
});
