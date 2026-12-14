import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ findMany: vi.fn(), sendBroadcast: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { broadcast: { findMany: m.findMany } } }));
vi.mock("@/lib/broadcast-send", () => ({ sendBroadcast: m.sendBroadcast }));

import * as route from "../app/api/cron/broadcasts/route";

const NOW = new Date("2026-12-14T08:00:00Z");
async function tick(auth?: string) {
  const res = await route.GET(new Request("https://slipnote.test/api/cron/broadcasts", { headers: auth ? { authorization: auth } : {} }) as never);
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  m.findMany.mockReset().mockResolvedValue([]);
  m.sendBroadcast.mockReset();
  vi.stubEnv("CRON_SECRET", "cron-s");
  vi.stubEnv("NEXTAUTH_SECRET", "auth-s");
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("GET /api/cron/broadcasts", () => {
  it("is dynamic", () => expect(route.dynamic).toBe("force-dynamic"));

  it("refuses without the cron secret", async () => {
    for (const auth of [undefined, "Bearer wrong", "cron-s", "Bearer auth-s"]) {
      expect(await tick(auth)).toEqual({ status: 401, body: { success: false, error: "Unauthorized" } });
    }
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it("refuses everyone when no secret is configured, even 'Bearer undefined'", async () => {
    vi.stubEnv("CRON_SECRET", "");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    for (const auth of [undefined, "Bearer undefined", "Bearer ", "Bearer null"]) expect((await tick(auth)).status).toBe(401);
    vi.stubEnv("CRON_SECRET", undefined);
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    expect((await tick("Bearer undefined")).status).toBe(401);
  });

  it("falls back to NEXTAUTH_SECRET when there is no CRON_SECRET", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await tick("Bearer auth-s")).status).toBe(200);
  });

  it("sends up to 20 due broadcasts one after another and counts what went out", async () => {
    m.findMany.mockResolvedValue([{ id: "b1" }, { id: "b2" }, { id: "b3" }]);
    const order: string[] = [];
    m.sendBroadcast.mockImplementation(async (id: string) => {
      order.push(id);
      return id === "b2" ? null : { sent: id === "b1" ? 4 : 2, failed: 1, skipped: 0 };
    });
    expect(await tick("Bearer cron-s")).toEqual({ status: 200, body: { success: true, broadcasts: 3, sent: 6 } });
    expect(m.findMany).toHaveBeenCalledWith({ where: { status: "scheduled", scheduledAt: { lte: NOW } }, select: { id: true }, take: 20 });
    expect(order).toEqual(["b1", "b2", "b3"]);
  });
});
