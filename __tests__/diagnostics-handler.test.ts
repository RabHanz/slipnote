import { describe, expect, it, vi } from "vitest";

const { log, rows } = vi.hoisted(() => {
  const log: unknown[][] = [];
  return { log, rows: (name: string) => async (q: unknown) => (log.push([name, q]), [`${name} rows`]) };
});

vi.mock("@/lib/db/client", () => ({
  prisma: {
    instagramAccount: { findMany: async (q: unknown) => (log.push(["accounts", q]), [{ instagramId: "ig_mine" }]) },
    webhookEvent: { findMany: rows("webhookEvent") },
    dmLog: { findMany: rows("dmLog") },
    operationalEvent: { findMany: rows("operationalEvent") },
  },
}));
vi.mock("@/lib/queue/client", () => ({
  getDMQueue: () => ({
    getJobs: async ([state]: string[]) =>
      state === "failed" ? [{ data: { instagramAccountId: "ig_other" } }, { data: { instagramAccountId: "ig_mine" } }, undefined] : [],
  }),
}));
vi.mock("@/lib/ops/worker-health", () => ({
  getWorkerHealth: async () => ({ healthy: true }),
  getWorkerAlerts: async (ids: string[], n: number) => (log.push(["alerts", ids, n]), ["alert"]),
}));

import { GET } from "../lib/capabilities/handlers/diagnostics";
import type { CapabilityContext } from "../lib/capabilities/core";

describe("diagnostics handler", () => {
  it("gathers the queue, worker and recent failures for the workspace", async () => {
    const res = await GET({ workspaceId: "ws1" } as unknown as CapabilityContext);
    expect(res).toMatchSnapshot("response");
    expect(log).toMatchSnapshot("queries");
    // Nothing of another workspace: every read names this one, and only its own jobs are counted.
    expect((res as { body: { data: { queueCounts: unknown } } }).body.data.queueCounts).toEqual({ waiting: 0, active: 0, delayed: 0, failed: 1 });
    for (const [name, q] of log) if (name !== "alerts") expect((q as { where: { workspaceId?: string } }).where.workspaceId).toBe("ws1");
  });
});
