import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.TZ = "UTC";

const { m, stub } = vi.hoisted(() => ({
  stub: (tag: string) => (props: Record<string, unknown>) => ({ type: tag, props }),
  m: {
    calls: 0,
    held: [] as Array<() => void>,
    holding: false,
    answer: null as unknown,
  },
}));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  ...(await import("./support/hooks")).hooks,
}));
vi.mock("@/components/status-badge", () => ({ default: stub("status-badge") }));

import { createElement } from "react";
import { mount } from "./support/hooks";
import DiagnosticsPage from "../app/(dashboard)/diagnostics/page";

vi.stubGlobal("fetch", async (url: string) => {
  if (url !== "/api/admin/diagnostics") throw new Error(`unexpected fetch ${url}`);
  m.calls++;
  if (m.holding) await new Promise<void>((go) => m.held.push(go));
  const value = m.answer;
  if (value instanceof Error) throw value;
  return { json: async () => value };
});

const release = () => {
  m.holding = false;
  for (const go of m.held.splice(0)) go();
};

const full = {
  queueCounts: { waiting: 3, active: 1, delayed: 0, failed: 12, paused: 9 },
  workerHealth: { healthy: true, ageMs: 4_600, heartbeat: { checkedAt: "2026-12-14T11:59:55Z", pid: 7 } },
  workerAlerts: [
    { level: "error", message: "DM send failed after retries", jobId: "j1", commentId: "c1", createdAt: "2026-12-14T10:00:00Z" },
    { level: "warn", message: "Token near expiry", createdAt: "2026-12-14T09:00:00Z" },
  ],
  webhookFailures: [
    { id: "w1", object: "instagram", errorMessage: "Signature mismatch", createdAt: "2026-12-13T08:00:00Z" },
    { id: "w2", object: null, errorMessage: null, createdAt: "2026-12-13T07:00:00Z" },
  ],
  dmFailures: [
    { id: "d1", status: "FAILED", commentId: "c9", commentText: "send it", errorMessage: "User can't receive", updatedAt: "2026-12-14T08:00:00Z", automation: { name: "Fridge sheet" } },
    { id: "d2", status: "SKIPPED_DEDUP", commentId: "c8", commentText: "again", errorMessage: null, updatedAt: "2026-12-14T07:00:00Z", automation: { name: "Fridge sheet" } },
  ],
  tokenRefreshFailures: [{ id: "t1", message: "Refresh refused for @brand", createdAt: "2026-12-12T06:00:00Z" }],
  operationalEvents: [{ id: "o1", source: "worker", level: "info", message: "Worker started", createdAt: "2026-12-14T06:00:00Z", resolvedAt: null }],
};
const empty = {
  queueCounts: {},
  workerHealth: { healthy: false, ageMs: null, heartbeat: null },
  workerAlerts: [],
  webhookFailures: [],
  dmFailures: [],
  tokenRefreshFailures: [],
  operationalEvents: [],
};

const render = () => mount(() => createElement(DiagnosticsPage));

beforeEach(() => {
  m.calls = 0;
  m.held = [];
  m.holding = false;
  m.answer = { success: true, data: full };
});

describe("diagnostics page", () => {
  it("shows a blank panel until the first answer", async () => {
    m.holding = true;
    const page = await render();
    expect(page.html).toBe('<div class="panel rounded p-8 h-64"></div>');
    release();
    await page.act(() => {});
    expect(page.html).toContain("Production Diagnostics");
  });

  it("renders health, queues and every list", async () => {
    const page = await render();
    expect(page.html).toMatchSnapshot();
    expect(page.html).toContain("Last heartbeat 5s ago");
    expect(m.calls).toBe(1);
  });

  it("says so when a list is empty and no heartbeat was found", async () => {
    m.answer = { success: true, data: empty };
    expect((await render()).html).toMatchSnapshot();
  });

  it("rounds the heartbeat age to whole seconds", async () => {
    m.answer = { success: true, data: { ...empty, workerHealth: { healthy: false, ageMs: 1_499, heartbeat: null } } };
    const html = (await render()).html;
    expect(html).toContain("Last heartbeat 1s ago");
    expect(html).toContain('<p class="mt-3 text-2xl font-bold text-warning">Needs attention</p>');
  });

  it("refreshes in place, keeping the page up while it loads", async () => {
    const page = await render();
    m.answer = { success: true, data: { ...full, queueCounts: { waiting: 99 } } };
    m.holding = true;
    await page.click(page.byText("button", "Refresh"));
    expect(page.html).toContain("Production Diagnostics");
    release();
    await page.act(() => {});
    expect(m.calls).toBe(2);
    expect(page.html).toContain('<p class="mt-3 text-2xl font-bold text-foreground">99</p>');
  });

  it("keeps the last good answer when a refresh is refused", async () => {
    const page = await render();
    m.answer = { success: false, error: "Redis is down" };
    await page.click(page.byText("button", "Refresh"));
    expect(page.html).toContain("Fridge sheet");
  });
});

describe("diagnostics page: when loading fails", () => {
  it("says the report didn't load, instead of a blank panel forever", async () => {
    m.answer = new Error("offline");
    const html = (await render()).html;
    expect(html).toContain("Diagnostics didn't load (no answer from the server). Try Refresh in a minute.");
    expect(html).not.toContain("h-64");
  });

  it("shows a refusal, not empty lists that would read as all clear", async () => {
    m.answer = { success: false, error: "Redis is down" };
    const html = (await render()).html;
    expect(html).toContain("Diagnostics didn't load (Redis is down).");
    expect(html).not.toContain("No DM failures or skips.");
    expect(html).not.toContain("Needs attention");
  });

  it("keeps the last report under a note when a refresh fails, and clears the note on success", async () => {
    const page = await render();
    m.answer = { success: false };
    await page.click(page.byText("button", "Refresh"));
    expect(page.html).toContain("Refresh failed (the server refused). Below is the last report that loaded.");
    expect(page.html).toContain("Fridge sheet");
    m.answer = { success: true, data: full };
    await page.click(page.byText("button", "Refresh"));
    expect(page.html).not.toContain("Refresh failed");
  });

  it("shows Refreshing… and blocks a second refresh while one runs", async () => {
    const page = await render();
    m.holding = true;
    await page.click(page.byText("button", "Refresh"));
    expect(page.byText("button", "Refreshing…").props.disabled).toBe(true);
    release();
    await page.act(() => {});
    expect(page.byText("button", "Refresh").props.disabled).toBe(false);
  });
});
