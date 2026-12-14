import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: { calls: [] as unknown[][], answer: undefined as unknown, assigned: [] as string[] },
}));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  ...(await import("./support/hooks")).hooks,
}));

import { createElement } from "react";
import { mount } from "./support/hooks";
import InvitationAcceptCard from "../components/invitation-accept-card";

vi.stubGlobal("window", { location: { assign: (to: string) => void m.assigned.push(to) } });
vi.stubGlobal("fetch", async (url: string, init: unknown) => {
  m.calls.push([url, init]);
  if (m.answer instanceof Error) throw m.answer;
  return { json: async () => (m.answer === "not json" ? JSON.parse("<html>") : m.answer) };
});

beforeEach(() => {
  m.calls = [];
  m.answer = { success: true };
  m.assigned = [];
});

const open = (isSignedIn = true) => mount(() => createElement(InvitationAcceptCard, { token: "tok", isSignedIn, invitedEmail: "sam@x.test" }));

describe("invitation accept card", () => {
  it("links a signed-out person to sign in", async () => {
    expect((await open(false)).html).toMatchSnapshot();
  });

  it("accepts and goes to the dashboard", async () => {
    const card = await open();
    expect(card.html).toMatchSnapshot();
    await card.click(card.byText("button", "Accept invitation"));
    expect(m.calls).toEqual([
      ["/api/workspace/invitations/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: "tok" }) }],
    ]);
    expect(m.assigned).toEqual(["/dashboard"]);
  });

  it("shows the refusal and frees the button", async () => {
    m.answer = { success: false, error: "This invitation is for a different email" };
    const card = await open();
    await card.click(card.byText("button", "Accept invitation"));
    expect(card.html).toContain("This invitation is for a different email");
    expect(card.byText("button", "Accept invitation").props.disabled).toBe(false);
    m.answer = { success: false };
    await card.click(card.byText("button", "Accept invitation"));
    expect(card.html).toContain("Could not accept invitation");
  });

  it("frees the button with a message when the request fails or isn't JSON", async () => {
    for (const answer of [new TypeError("Failed to fetch"), "not json"]) {
      m.answer = answer;
      const card = await open();
      await card.click(card.byText("button", "Accept invitation"));
      expect(card.html).toContain("Could not accept invitation");
      expect(card.byText("button", "Accept invitation").props.disabled).toBe(false);
    }
  });
});

