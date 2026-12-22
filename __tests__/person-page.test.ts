import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ calls: [] as [string, string?][], person: null as unknown, query: "" }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), ...(await import("./support/hooks")).hooks }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "p1" }), useSearchParams: () => new URLSearchParams(m.query) }));
vi.mock("next/link", () => ({ default: (p: Record<string, unknown>) => ({ type: "a", props: p }) }));

import { createElement } from "react";
import { mount, text } from "./support/hooks";
import PersonPage from "../app/(dashboard)/people/[id]/page";

vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
  m.calls.push([url, init?.body]);
  return { json: async () => (m.person ? { success: true, data: m.person } : { success: false, error: "No such person." }) };
});

const memory = (over: Record<string, unknown>) => ({ id: "n1", kind: "fact", statement: "Knits socks for a market stall", quoteRef: "my stall", tier: "D", sensitivity: "ordinary", state: "live", recordedAt: "2026-12-01T09:00:00Z", expiresAt: null, chainOfRead: [{ kind: "public-comment" }], ...over });
const person = {
  person_id: "p1",
  username: "mira.knits",
  identities: [{ kind: "igsid", value: "acc:1" }, { kind: "email", value: "mira@example.com" }],
  accounts: [{ id: "acc", username: "shop" }],
  insights: { summary: "Asked twice about mittens." },
  memory: [memory({}), memory({ id: "n2", statement: "Their son was ill", sensitivity: "health", chainOfRead: [{ kind: "customer-message" }] }), memory({ id: "n3", statement: "Moving in June", state: "expired" })],
  conversation: [
    { id: "a", at: "2026-12-01T09:00:00Z", who: "them", where: "comment", words: "mittens please", post: "https://www.instagram.com/p/X/", account: "shop" },
    { id: "b", at: "2026-12-01T09:01:00Z", who: "us", where: "comment", words: "Mittens are next", post: null, account: "shop", why: { line: "They asked for mittens.", remembered: ["Knits socks for a market stall"], moments: 1, knowledge: ["Patterns"], note: null } },
    { id: "c", at: "2026-12-02T09:00:00Z", who: "step", where: null, words: "opened the link", post: null, account: "shop" },
    { id: "d", at: "2026-12-02T10:00:00Z", who: "us", where: "dm", words: "See you Saturday", byHand: true, post: null, account: "shop" },
  ],
};

beforeEach(() => {
  m.calls = [];
  m.person = person;
  m.query = "";
});

const open = () => mount(() => createElement(PersonPage));

describe("the person's page", () => {
  it("shows both sides in order, who typed it, and why each reply says what it says", async () => {
    const page = await open();
    const order = ["mittens please", "Mittens are next", "They asked for mittens.", "opened the link", "See you Saturday"].map((w) => page.html.indexOf(w));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(page.html).toContain("You, by hand · DM");
    expect(page.html).toContain("1 message from them, 2 from you · mira@example.com");
    expect(text(page.find((n) => n.props["data-testid"] === "why")[0])).toContain("It read 1 earlier moment with them.");
  });

  it("says which memories stay out of public replies, and lets the owner forget one", async () => {
    const page = await open();
    const rows = page.find((n) => n.props["data-testid"] === "memory-row");
    expect(rows).toHaveLength(2);
    expect(text(rows[1])).toContain("Health: never raised first in public · from a DM, never used in public");
    expect(page.html).toContain("No longer true or out of date (1)");
    await page.click(page.find((n) => n.tag === "button" && text(n) === "Forget")[1]);
    expect(m.calls).toEqual([["/api/people/p1", undefined], ["/api/memory/n2", JSON.stringify({ action: "forget" })], ["/api/people/p1", undefined]]);
  });

  it("finds someone by name from the inbox, and says so when there is nobody", async () => {
    m.query = "username=mira.knits";
    m.person = null;
    const page = await open();
    expect(m.calls[0][0]).toBe("/api/people/p1?username=mira.knits");
    expect(page.html).toContain("No such person.");
  });
});
