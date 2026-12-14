import { describe, expect, it, vi } from "vitest";

const { log, rows } = vi.hoisted(() => {
  const log: unknown[][] = [];
  return { log, rows: (name: string) => async (q: unknown) => (log.push([name, q]), [`${name} rows`]) };
});

vi.mock("@/lib/db/client", () => ({
  prisma: {
    webhookEvent: { findMany: rows("webhookEvent") },
    dmLog: { findMany: rows("dmLog") },
    operationalEvent: { findMany: rows("operationalEvent") },
  },
}));
vi.mock("@/lib/queue/client", () => ({
  getDMQueue: () => ({ getJobCounts: async (...states: string[]) => (log.push(["counts", states]), { waiting: 1 }) }),
}));
vi.mock("@/lib/ops/worker-health", () => ({
  getWorkerHealth: async () => ({ healthy: true }),
  getWorkerAlerts: async (n: number) => (log.push(["alerts", n]), ["alert"]),
}));

import { GET } from "../lib/capabilities/handlers/diagnostics";
import type { CapabilityContext } from "../lib/capabilities/core";

describe("diagnostics handler", () => {
  it("gathers the queue, worker and recent failures for the workspace", async () => {
    const res = await GET({ workspaceId: "ws1" } as unknown as CapabilityContext);
    expect(res).toMatchSnapshot("response");
    expect(log).toMatchSnapshot("queries");
  });
});
