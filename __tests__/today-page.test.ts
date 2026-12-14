import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.TZ = "UTC";

const { m, stub } = vi.hoisted(() => ({
  stub: (tag: string) => (props: Record<string, unknown>) => ({ type: tag, props }),
  m: { urls: [] as string[], answers: [] as unknown[], held: [] as Array<() => void> },
}));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  ...(await import("./support/hooks")).hooks,
}));
vi.mock("@/components/activity-threads", () => ({ default: stub("activity-threads") }));
vi.mock("@/components/account-select", () => ({ default: stub("account-select") }));
vi.mock("next/link", () => ({ default: (p: Record<string, unknown>) => ({ type: "a", props: p }) }));

import { createElement } from "react";
import { mount } from "./support/hooks";
import TodayPage from "../app/(dashboard)/dashboard/page";

vi.spyOn(console, "error").mockImplementation(() => {});
vi.stubGlobal("fetch", async (url: string) => {
  m.urls.push(url);
  const answer = m.answers.length > 1 ? m.answers.shift() : m.answers[0];
  if (answer && typeof answer === "object" && "held" in answer) {
    await new Promise<void>((go) => m.held.push(go));
    return { json: async () => (answer as { held: unknown }).held };
  }
  if (answer instanceof Error) throw answer;
  return { json: async () => answer };
});

const day = (date: string, sent: number, failed = 0) => ({ date, sent, failed, matched: sent + failed });
const stats = (patch: Record<string, unknown> = {}) => ({
  userName: "Sam",
  activeAutomations: 3,
  totalAutomations: 4,
  dmsFailedMonth: 0,
  instagramAccounts: [{ id: "a1", username: "one", instagramId: "ig1", webhookSubscribed: true, tokenExpiresAt: null }],
  topKeywords: [{ keyword: "LINK", count: 8 }, { keyword: "GUIDE", count: 2 }],
  days: Array.from({ length: 14 }, (_, i) => day(`2026-12-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`, i % 3, i === 5 ? 2 : 0)),
  week: { matched: 12, sent: 10, failed: 2, clicks: 4, leads: 1 },
  pendingApprovals: 0,
  activity: [],
  ...patch,
});

beforeEach(() => {
  m.urls = [];
  m.answers = [{ success: true, data: stats() }];
  m.held = [];
});

const open = () => mount(() => createElement(TodayPage));

describe("today page", () => {
  it("renders the week, the chart, what needs you and the top keywords", async () => {
    const page = await open();
    expect(m.urls).toEqual(["/api/dashboard/stats"]);
    expect(page.html).toMatchSnapshot();
  });

  it("renders a quiet week with nothing to do", async () => {
    m.answers = [{ success: true, data: stats({ week: { matched: 0, sent: 0, failed: 0, clicks: 0, leads: 0 }, topKeywords: [], activeAutomations: 1 }) }];
    expect((await open()).html).toMatchSnapshot();
    m.answers = [{ success: true, data: stats({ week: { matched: 0, sent: 0, failed: 0, clicks: 0, leads: 0 }, activeAutomations: 0 }) }];
    expect((await open()).html).toContain("Add a keyword to a post to start.");
  });

  it("words one of each in the singular", async () => {
    m.answers = [{ success: true, data: stats({ week: { matched: 1, sent: 1, failed: 0, clicks: 1, leads: 0 }, activeAutomations: 1 }) }];
    const html = (await open()).html;
    expect(html).toContain("1 comment hit a keyword.");
    expect(html).toContain("1 note went out.");
    expect(html).toContain("1 link was opened.");
  });

  it("shows the account picker for several accounts and reloads for the one picked", async () => {
    const accounts = [{ id: "a1", username: "one", instagramId: "ig1" }, { id: "a2", username: "two", instagramId: "ig2" }];
    m.answers = [{ success: true, data: stats({ instagramAccounts: accounts }) }];
    const page = await open();
    const picker = page.one((n) => n.tag === "account-select", "picker");
    expect(picker.props.value).toBe("all");
    await page.act(() => (picker.props.onChange as (id: string) => void)("a2"));
    expect(m.urls.at(-1)).toBe("/api/dashboard/stats?instagramAccountId=a2");
  });

  it("asks for comments only through the activity list", async () => {
    const page = await open();
    await page.act(() => (page.one((n) => n.tag === "activity-threads", "threads").props.onCommentsOnly as (v: boolean) => void)(true));
    expect(m.urls.at(-1)).toBe("/api/dashboard/stats?only=comments");
  });

  it("says so when the stats can't be loaded, instead of loading forever", async () => {
    for (const answer of [{ success: false }, new Error("offline")]) {
      m.answers = [answer];
      const html = (await open()).html;
      expect(html).not.toContain('aria-busy="true"');
      expect(html).toContain("could not be loaded");
    }
  });

  it("drops a late answer for a filter already left", async () => {
    const page = await open();
    const threads = () => page.one((n) => n.tag === "activity-threads", "threads");
    const stale = { success: true, data: stats({ week: { matched: 99, sent: 0, failed: 0, clicks: 0, leads: 0 } }) };
    const fresh = { success: true, data: stats({ week: { matched: 7, sent: 7, failed: 0, clicks: 0, leads: 0 } }) };
    m.answers = [{ held: stale }, fresh];
    await page.act(() => (threads().props.onCommentsOnly as (v: boolean) => void)(true));
    await page.act(() => (threads().props.onCommentsOnly as (v: boolean) => void)(false));
    expect(m.urls.slice(-2)).toEqual(["/api/dashboard/stats?only=comments", "/api/dashboard/stats"]);
    m.held.forEach((go) => go());
    await page.act(() => {});
    expect(page.html).toContain("7 comments hit a keyword.");
    expect(page.html).not.toContain("99 comments");
  });
});
