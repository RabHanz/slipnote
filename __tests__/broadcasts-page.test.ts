import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({ m: { accounts: [] as { id: string; username: string }[], calls: [] as [string, string, unknown?][], asked: [] as string[] } }));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  ...(await import("./support/hooks")).hooks,
}));
vi.mock("@/components/attachment-picker", () => ({ default: () => null }));

import { createElement } from "react";
import { mount } from "./support/hooks";
import BroadcastsPage from "../app/(dashboard)/broadcasts/page";

vi.stubGlobal("window", { confirm: (words: string) => (m.asked.push(words), true) });
vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string }) => {
  m.calls.push([init?.method ?? "GET", url, init?.body ? JSON.parse(init.body) : undefined]);
  const data = url.includes("/accounts")
    ? { instagramAccounts: m.accounts }
    : init?.method === "POST"
      ? { status: "sent", sentCount: 3 }
      : { broadcasts: [], tags: [], reachable: 3, total: 9 };
  return { json: async () => ({ success: true, data }) };
});

const render = () => mount(() => createElement(BroadcastsPage));
const posts = () => m.calls.filter(([method]) => method === "POST");

beforeEach(() => {
  m.calls = [];
  m.asked = [];
  m.accounts = [
    { id: "client", username: "client.account" },
    { id: "ours", username: "our.account" },
  ];
});

describe("send to everyone", () => {
  it("does not choose between two accounts, and cannot send until one is chosen", async () => {
    const page = await render();
    expect(m.calls.map(([, url]) => url)).toEqual(["/api/instagram/accounts"]);
    await page.change(page.one((n) => n.tag === "textarea", "message"), "Hello");
    expect(page.byText("button", "Choose an account first").props.disabled).toBe(true);

    await page.change(page.one((n) => n.tag === "select" && String(n.props.className).includes("min-w-52"), "account"), "ours");
    await page.click(page.byText("button", "Send to 3"));
    expect(m.asked[0]).toContain("From @our.account.");
    expect(posts()[0][2]).toMatchObject({ instagramAccountId: "ours", message: "Hello" });
  });

  it("uses the only account there is", async () => {
    m.accounts = m.accounts.slice(1);
    const page = await render();
    await page.change(page.one((n) => n.tag === "textarea", "message"), "Hello");
    await page.click(page.byText("button", "Send to 3"));
    expect(posts()[0][2]).toMatchObject({ instagramAccountId: "ours" });
  });
});
