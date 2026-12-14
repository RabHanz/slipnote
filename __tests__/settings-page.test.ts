import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.TZ = "UTC";

const { m, stub } = vi.hoisted(() => ({
  stub: (tag: string) => (props: Record<string, unknown>) => ({ type: tag, props }),
  m: {
    calls: [] as Array<[string, string, unknown?]>,
    held: new Map<string, Array<() => void>>(),
    holding: new Set<string>(),
    answers: {} as Record<string, unknown>,
    confirms: [] as string[],
    alerts: [] as string[],
    confirmAnswer: true,
    reloads: 0,
    copied: [] as string[],
  },
}));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  ...(await import("./support/hooks")).hooks,
}));
vi.mock("@/components/connection-proof", () => ({ default: stub("connection-proof") }));
vi.mock("@/components/instagram-connect-notice", () => ({ InstagramConnectNotice: stub("connect-notice") }));

import { createElement } from "react";
import { mount, text } from "./support/hooks";
import SettingsPage from "../app/(dashboard)/settings/page";

vi.stubGlobal("window", { location: { reload: () => void m.reloads++ } });
vi.stubGlobal("confirm", (q: string) => (m.confirms.push(q), m.confirmAnswer));
vi.stubGlobal("alert", (msg: string) => void m.alerts.push(msg));
vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void m.copied.push(t) } });

function route(method: string, url: string): string {
  if (url === "/api/dashboard/stats") return "stats";
  if (url === "/api/workspace/members") return method === "GET" ? "members" : method === "POST" ? "invite" : "revoke";
  if (url === "/api/instagram/disconnect") return "disconnect";
  if (/^\/api\/instagram\/accounts\/[^/]+\/resubscribe$/.test(url)) return "resubscribe";
  throw new Error(`unexpected fetch ${method} ${url}`);
}

vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(init.body) : undefined;
  m.calls.push(body === undefined ? [method, url] : [method, url, body]);
  const name = route(method, url);
  if (m.holding.has(name)) await new Promise<void>((go) => m.held.set(name, [...(m.held.get(name) ?? []), go]));
  const answer = m.answers[name];
  const value = typeof answer === "function" ? answer(body) : answer;
  if (value instanceof Error) throw value;
  return {
    json: async () => {
      if (value === "not json") throw new SyntaxError("Unexpected token");
      return value;
    },
  };
});

function release(name: string) {
  m.holding.delete(name);
  for (const go of m.held.get(name) ?? []) go();
  m.held.delete(name);
}

const ok = (data: unknown) => ({ success: true, data });
const account = (id: string, username: string, tokenExpiresAt: string | null) => ({
  id, username, instagramId: `ig_${id}`, tokenExpiresAt, webhookSubscribed: true,
});
const team = {
  currentUserRole: "ADMIN",
  members: [
    { id: "m1", role: "OWNER", createdAt: "2026-01-01", user: { id: "u1", email: "o@x.test", name: "Owner Name" } },
    { id: "m2", role: "MEMBER", createdAt: "2026-02-01", user: { id: "u2", email: "b@x.test", name: null } },
    { id: "m3", role: "ADMIN", createdAt: "2026-03-01", user: { id: "u3", email: null, name: null } },
  ],
  invitations: [
    { id: "i1", email: "new@x.test", role: "MEMBER", inviteUrl: "https://app.test/invite/abc", expiresAt: "2026-12-28" },
  ],
};

const render = () => mount(() => createElement(SettingsPage));
type Page = Awaited<ReturnType<typeof render>>;
const buttons = (page: Page, label: string) => page.find((n) => n.tag === "button" && text(n).trim() === label);
const calls = (name: string) => m.calls.filter(([method, url]) => route(method, url) === name);

beforeEach(() => {
  m.calls = [];
  m.held.clear();
  m.holding.clear();
  m.confirms = [];
  m.alerts = [];
  m.confirmAnswer = true;
  m.reloads = 0;
  m.copied = [];
  m.answers = {
    stats: ok({
      dmsSentMonth: 42,
      workspace: { name: "W", dmsSentThisPeriod: 42 },
      instagramAccount: null,
      instagramAccounts: [account("a1", "brand", "2027-02-01T00:00:00Z"), account("a2", "other", null)],
    }),
    members: ok(team),
    invite: (body: { email: string; role: string }) =>
      ok({ ...team, invitations: [...team.invitations, { id: "i2", email: body.email, role: body.role, inviteUrl: "https://app.test/invite/def", expiresAt: "2026-12-28" }] }),
    revoke: ok(team),
    disconnect: ok({}),
    resubscribe: ok({ refused: [] }),
  };
});

describe("settings page", () => {
  it("shows a blank panel until both the stats and the team have answered", async () => {
    m.holding.add("members");
    const page = await render();
    expect(page.html).toBe('<div class="panel rounded p-8 h-64"></div>');
    expect(m.calls).toEqual([["GET", "/api/dashboard/stats"], ["GET", "/api/workspace/members"]]);
    release("members");
    await page.act(() => {});
    expect(page.html).toContain("Instagram Connection");
  });

  it("renders accounts, team, invites, the invite form and usage", async () => {
    expect((await render()).html).toMatchSnapshot();
  });

  it("renders the empty, member's-eye view when nothing loads", async () => {
    m.answers.stats = { success: false };
    m.answers.members = ok({ ...team, currentUserRole: "MEMBER", invitations: [] });
    const page = await render();
    expect(page.html).toMatchSnapshot();
    expect(page.find((n) => n.tag === "form")).toEqual([]);
  });

  it("counts one profile in the singular", async () => {
    m.answers.stats = ok({ dmsSentMonth: 0, workspace: { name: "W", dmsSentThisPeriod: 0 }, instagramAccount: null, instagramAccounts: [account("a1", "brand", null)] });
    const html = (await render()).html;
    expect(html).toContain("1 connected Instagram profile</p>");
    expect(html).toContain(">1 connected<");
  });

  it("invites a teammate, clears the email and shows the new invite", async () => {
    const page = await render();
    await page.change(page.one((n) => n.tag === "input", "email"), "pat@x.test");
    await page.change(page.one((n) => n.tag === "select", "role"), "ADMIN");
    m.holding.add("invite");
    await page.submit(page.one((n) => n.tag === "form", "invite form"));
    expect(page.byText("button", "Inviting...").props.disabled).toBe(true);
    release("invite");
    await page.act(() => {});
    expect(calls("invite")).toEqual([["POST", "/api/workspace/members", { email: "pat@x.test", role: "ADMIN" }]]);
    expect(page.one((n) => n.tag === "input", "email").props.value).toBe("");
    expect(page.html).toContain("ADMIN · https://app.test/invite/def");
    expect(page.byText("button", "Invite").props.disabled).toBe(false);
  });

  it("says why an invite failed and keeps the email", async () => {
    m.answers.invite = { success: false, error: "Your plan does not include this feature." };
    const page = await render();
    await page.change(page.one((n) => n.tag === "input", "email"), "pat@x.test");
    await page.submit(page.one((n) => n.tag === "form", "invite form"));
    expect(page.html).toContain('<p class="sm:col-span-3 text-sm text-error">Your plan does not include this feature.</p>');
    expect(page.one((n) => n.tag === "input", "email").props.value).toBe("pat@x.test");
    m.answers.invite = { success: false };
    await page.submit(page.one((n) => n.tag === "form", "invite form"));
    expect(page.html).toContain(">Could not invite member<");
  });

  it("revokes an invitation, then reloads the team", async () => {
    m.answers.revoke = ok({});
    m.answers.members = ok(team);
    const page = await render();
    m.answers.members = ok({ ...team, invitations: [] });
    m.holding.add("revoke");
    await page.click(page.byText("button", "Revoke"));
    expect(page.byText("button", "Revoke").props.disabled).toBe(true);
    release("revoke");
    await page.act(() => {});
    expect(m.calls.slice(-2)).toEqual([
      ["DELETE", "/api/workspace/members", { invitationId: "i1" }],
      ["GET", "/api/workspace/members"],
    ]);
    expect(page.html).not.toContain("Pending invites");
  });

  it("copies an invite link", async () => {
    const page = await render();
    await page.click(page.byText("button", "Copy"));
    expect(m.copied).toEqual(["https://app.test/invite/abc"]);
  });

  it("refreshes an account's connection and reports what Instagram said", async () => {
    const page = await render();
    m.holding.add("resubscribe");
    await page.click(buttons(page, "Refresh connection")[1]);
    expect(buttons(page, "Refreshing...")).toHaveLength(1);
    release("resubscribe");
    await page.act(() => {});
    expect(calls("resubscribe")).toEqual([["POST", "/api/instagram/accounts/a2/resubscribe"]]);

    const say = async (answer: unknown) => {
      m.answers.resubscribe = answer;
      await page.click(buttons(page, "Refresh connection")[0]);
    };
    await say(ok({ refused: ["messaging_postbacks", "mentions"] }));
    await say(ok({}));
    await say({ success: false, error: "Token expired" });
    await say({ success: false });
    await say("not json");
    expect(m.alerts).toEqual([
      "Done. This account gets every update it can.",
      "Done. Instagram turned down: messaging_postbacks, mentions.",
      "Done. This account gets every update it can.",
      "Token expired",
      "Instagram did not answer. Try again in a minute.",
      "Instagram did not answer. Try again in a minute.",
    ]);
    expect(buttons(page, "Refresh connection").every((b) => b.props.disabled === false)).toBe(true);
  });

  it("disconnects only after a yes, then reloads the page", async () => {
    const page = await render();
    m.confirmAnswer = false;
    await page.click(buttons(page, "Disconnect")[0]);
    expect(calls("disconnect")).toEqual([]);
    expect(m.confirms).toEqual(["Disconnect Instagram? Campaigns for this account will stop sending DMs."]);

    m.confirmAnswer = true;
    m.holding.add("disconnect");
    await page.click(buttons(page, "Disconnect")[0]);
    expect(buttons(page, "Disconnecting...")).toHaveLength(1);
    release("disconnect");
    await page.act(() => {});
    expect(calls("disconnect")).toEqual([["POST", "/api/instagram/disconnect", { instagramAccountId: "a1" }]]);
    expect(m.reloads).toBe(1);
  });
});

describe("settings page: failures", () => {
  it("shows the accounts when the team can't load, and the team when the stats can't", async () => {
    m.answers.members = new Error("offline");
    const page = await render();
    expect(page.html).toContain("@brand");
    expect(page.find((n) => n.tag === "form")).toEqual([]);
    m.answers.members = ok(team);
    m.answers.stats = new Error("offline");
    const other = await render();
    expect(other.html).toContain("Owner Name");
    expect(other.html).toContain("Not connected");
  });

  it("frees the Invite button and says so when the invite request fails", async () => {
    m.answers.invite = new Error("offline");
    const page = await render();
    await page.change(page.one((n) => n.tag === "input", "email"), "pat@x.test");
    await page.submit(page.one((n) => n.tag === "form", "invite form"));
    expect(page.html).toContain(">Could not invite member<");
    expect(page.byText("button", "Invite").props.disabled).toBe(false);
  });

  it("shows members the invite links but not Revoke, which the server would refuse", async () => {
    m.answers.members = ok({ ...team, currentUserRole: "MEMBER" });
    const page = await render();
    expect(page.html).toContain("https://app.test/invite/abc");
    expect(page.find((n) => n.tag === "button" && text(n) === "Revoke")).toEqual([]);
  });

  it("frees Revoke when the request fails", async () => {
    m.answers.revoke = new Error("offline");
    const page = await render();
    await page.click(page.byText("button", "Revoke"));
    expect(page.byText("button", "Revoke").props.disabled).toBe(false);
  });

  it("frees Refresh connection and says Instagram didn't answer when offline", async () => {
    m.answers.resubscribe = new Error("offline");
    const page = await render();
    await page.click(buttons(page, "Refresh connection")[0]);
    expect(m.alerts).toEqual(["Instagram did not answer. Try again in a minute."]);
    expect(buttons(page, "Refresh connection")).toHaveLength(2);
  });

  it("reloads after Disconnect even when the request fails, so the page shows the truth", async () => {
    m.answers.disconnect = new Error("offline");
    const page = await render();
    await page.click(buttons(page, "Disconnect")[0]);
    expect(m.reloads).toBe(1);
  });
});
