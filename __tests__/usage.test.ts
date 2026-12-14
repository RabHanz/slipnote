import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockTx } = vi.hoisted(() => {
  const tx = {
    workspace: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
  };

  return {
    mockTx: tx,
    mockPrisma: {
      $transaction: vi.fn((callback: (txArg: typeof tx) => unknown) =>
        callback(tx)
      ),
      workspace: {
        updateMany: vi.fn(),
        findUnique: vi.fn(),
      },
    },
  };
});

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

import {
  releaseWorkspaceDMReservation,
  reserveWorkspaceDMSend,
} from "../lib/billing/usage";

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-05-24T12:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

// Mirrors MONTHLY_DM_LIMIT in lib/billing/usage.ts. Must stay within int4
// range so the value can be compared against the dmsSentThisPeriod column.
const LIMIT = 2_000_000_000;

describe("reserveWorkspaceDMSend", () => {
  it("atomically increments usage when the workspace is under its limit", async () => {
    const periodStart = new Date("2026-05-01T00:00:00.000Z");
    mockTx.workspace.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    mockTx.workspace.findUnique.mockResolvedValueOnce({
      usagePeriodStart: periodStart,
      dmsSentThisPeriod: 99,
    });

    const result = await reserveWorkspaceDMSend("workspace_123");

    expect(result).toEqual({
      allowed: true,
      reserved: true,
      remaining: LIMIT - 100,
      limit: LIMIT,
      periodStart,
    });
    expect(mockTx.workspace.updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        id: "workspace_123",
        usagePeriodStart: { gte: new Date(2026, 4, 1) },
        dmsSentThisPeriod: { lt: LIMIT },
      },
      data: { dmsSentThisPeriod: { increment: 1 } },
    });
  });

  it("denies without incrementing when the limit is already reached", async () => {
    const periodStart = new Date("2026-05-01T00:00:00.000Z");
    mockTx.workspace.updateMany.mockResolvedValueOnce({ count: 0 });
    mockTx.workspace.findUnique.mockResolvedValueOnce({
      usagePeriodStart: periodStart,
      dmsSentThisPeriod: LIMIT,
    });

    const result = await reserveWorkspaceDMSend("workspace_123");

    expect(result.allowed).toBe(false);
    expect(result.reserved).toBe(false);
    expect(result.remaining).toBe(0);
    expect(mockTx.workspace.updateMany).toHaveBeenCalledTimes(1);
  });

  it("denies if another concurrent reservation wins the last slot", async () => {
    const periodStart = new Date("2026-05-01T00:00:00.000Z");
    mockTx.workspace.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    mockTx.workspace.findUnique
      .mockResolvedValueOnce({
        usagePeriodStart: periodStart,
        dmsSentThisPeriod: 99,
      })
      .mockResolvedValueOnce({
        usagePeriodStart: periodStart,
        dmsSentThisPeriod: 100,
      });

    const result = await reserveWorkspaceDMSend("workspace_123");

    expect(result.allowed).toBe(false);
    expect(result.reserved).toBe(false);
    expect(result.remaining).toBe(LIMIT - 100);
  });
});

describe("releaseWorkspaceDMReservation", () => {
  it("decrements only the reserved period", async () => {
    const periodStart = new Date("2026-05-01T00:00:00.000Z");
    mockPrisma.workspace.updateMany.mockResolvedValue({ count: 1 });

    await releaseWorkspaceDMReservation("workspace_123", periodStart);

    expect(mockPrisma.workspace.updateMany).toHaveBeenCalledWith({
      where: {
        id: "workspace_123",
        usagePeriodStart: periodStart,
        dmsSentThisPeriod: { gt: 0 },
      },
      data: { dmsSentThisPeriod: { decrement: 1 } },
    });
  });
});

describe("usage pins", () => {
  const periodStart = new Date(2026, 4, 1);
  const monthStart = new Date(2026, 4, 1);

  it("starts a new month inside the same transaction before reading", async () => {
    mockTx.workspace.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 });
    mockTx.workspace.findUnique.mockResolvedValueOnce({ usagePeriodStart: periodStart, dmsSentThisPeriod: 0 });

    await reserveWorkspaceDMSend("ws");

    expect(mockPrisma.$transaction).toHaveBeenCalledOnce();
    expect(mockTx.workspace.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: "ws", usagePeriodStart: { lt: monthStart } },
      data: { usagePeriodStart: monthStart, dmsSentThisPeriod: 0 },
    });
    expect(mockTx.workspace.findUnique).toHaveBeenCalledWith({
      where: { id: "ws" },
      select: { usagePeriodStart: true, dmsSentThisPeriod: true },
    });
    expect(mockTx.workspace.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      mockTx.workspace.findUnique.mock.invocationCallOrder[0]
    );
  });

  it("refuses a missing workspace with an empty result", async () => {
    mockTx.workspace.updateMany.mockResolvedValueOnce({ count: 0 });
    mockTx.workspace.findUnique.mockResolvedValueOnce(null);

    expect(await reserveWorkspaceDMSend("ws")).toEqual({
      allowed: false, reserved: false, remaining: 0, limit: 0, periodStart: null,
    });
    expect(mockTx.workspace.updateMany).toHaveBeenCalledTimes(1);
  });

  it("refuses at the limit with the stored period", async () => {
    mockTx.workspace.updateMany.mockResolvedValueOnce({ count: 0 });
    mockTx.workspace.findUnique.mockResolvedValueOnce({ usagePeriodStart: periodStart, dmsSentThisPeriod: LIMIT + 5 });

    expect(await reserveWorkspaceDMSend("ws")).toEqual({
      allowed: false, reserved: false, remaining: 0, limit: LIMIT, periodStart,
    });
  });

  it("reports the re-read count and period when a race loses the slot", async () => {
    const later = new Date(2026, 4, 2);
    mockTx.workspace.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 0 });
    mockTx.workspace.findUnique
      .mockResolvedValueOnce({ usagePeriodStart: periodStart, dmsSentThisPeriod: 7 })
      .mockResolvedValueOnce({ usagePeriodStart: later, dmsSentThisPeriod: 9 });

    expect(await reserveWorkspaceDMSend("ws")).toEqual({
      allowed: false, reserved: false, remaining: LIMIT - 9, limit: LIMIT, periodStart: later,
    });
    expect(mockTx.workspace.findUnique).toHaveBeenNthCalledWith(2, {
      where: { id: "ws" },
      select: { dmsSentThisPeriod: true, usagePeriodStart: true },
    });
  });

  it("falls back to no room and the first period when the re-read finds nothing", async () => {
    mockTx.workspace.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 0 });
    mockTx.workspace.findUnique
      .mockResolvedValueOnce({ usagePeriodStart: periodStart, dmsSentThisPeriod: 7 })
      .mockResolvedValueOnce(null);

    expect(await reserveWorkspaceDMSend("ws")).toEqual({
      allowed: false, reserved: false, remaining: 0, limit: LIMIT, periodStart,
    });
  });

  it("counts the last slot as zero remaining", async () => {
    mockTx.workspace.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    mockTx.workspace.findUnique.mockResolvedValueOnce({ usagePeriodStart: periodStart, dmsSentThisPeriod: LIMIT - 1 });

    expect(await reserveWorkspaceDMSend("ws")).toEqual({
      allowed: true, reserved: true, remaining: 0, limit: LIMIT, periodStart,
    });
  });

  it("releases nothing without a period", async () => {
    expect(await releaseWorkspaceDMReservation("ws", null)).toEqual({ count: 0 });
    expect(mockPrisma.workspace.updateMany).not.toHaveBeenCalled();
  });

  it("returns the release's update result", async () => {
    mockPrisma.workspace.updateMany.mockResolvedValueOnce({ count: 1 });
    expect(await releaseWorkspaceDMReservation("ws", periodStart)).toEqual({ count: 1 });
  });

  it("uses the server's local month start", async () => {
    vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 1));
    mockTx.workspace.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    mockTx.workspace.findUnique.mockResolvedValueOnce({ usagePeriodStart: new Date(2026, 0, 1), dmsSentThisPeriod: 0 });

    await reserveWorkspaceDMSend("ws");

    expect(mockTx.workspace.updateMany.mock.calls[0][0].where.usagePeriodStart).toEqual({ lt: new Date(2026, 0, 1) });
    expect(mockTx.workspace.updateMany.mock.calls[1][0].where.usagePeriodStart).toEqual({ gte: new Date(2026, 0, 1) });
  });
});
