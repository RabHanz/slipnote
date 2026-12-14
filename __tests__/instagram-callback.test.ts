import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { m } = vi.hoisted(() => ({
  m: {
    log: [] as unknown[][],
    session: { user: { id: "u1" } } as unknown,
    membership: { role: "ADMIN" } as unknown,
    unified: false,
    verified: { workspaceId: "ws1", ts: 1 } as unknown,
    exchange: undefined as unknown,
    longLived: { accessToken: "long", expiresIn: 3600 } as unknown,
    userInfo: { id: "app_scoped", user_id: "ig_pro", username: "brand", name: "Brand" } as Record<string, unknown>,
    infoById: {} as Record<string, Record<string, unknown>>,
    connect: {} as Record<string, { allowed: boolean; reason: string | null }>,
    subscribe: { success: true } as unknown,
    assigned: ["a1", "a2"] as string[],
    eventFails: false,
  },
}));
const log = (...entry: unknown[]) => void m.log.push(entry);
const answer = <T,>(v: T) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));

vi.mock("@/lib/auth", () => ({ auth: async () => m.session }));
vi.mock("@/lib/env", () => ({ getBaseUrl: () => "https://app.test", isUnifiedLogin: () => m.unified }));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    workspaceMember: { findFirst: async (q: unknown) => (log("member", q), m.membership) },
    instagramAccount: { upsert: async (q: unknown) => (log("upsert", q), {}) },
    operationalEvent: {
      create: async (q: unknown) => {
        log("event", q);
        if (m.eventFails) throw new Error("db down");
      },
    },
  },
}));
vi.mock("@/lib/instagram-accounts", () => ({
  canConnectInstagramAccount: async (q: { instagramId: string }) => (log("can", q), m.connect[q.instagramId] ?? { allowed: true, reason: null }),
}));
vi.mock("@/lib/meta/client", () => ({
  getLongLivedToken: async (t: string) => (log("long", t), answer(m.longLived)),
  getUserInfo: async (t: string, id?: string) => (log("info", t, id), id ? m.infoById[id] : answer(m.userInfo)),
  getAssignedInstagramAccounts: async (t: string) => (log("assigned", t), m.assigned),
  subscribeInstagramAccountToWebhooks: async (id: string, t: string) => (log("subscribe", id, t), answer(m.subscribe)),
}));
vi.mock("@/lib/meta/oauth", () => ({
  verifyOAuthState: (s: string | null) => (s === "good" ? m.verified : null),
  exchangeCodeForToken: async (code: string, uri: string) => (log("exchange", code, uri), answer(m.exchange)),
  encryptToken: (t: string) => `enc(${t})`,
}));

import { GET } from "../app/api/instagram/callback/route";

const NOW = new Date("2026-12-14T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(m, {
    log: [],
    session: { user: { id: "u1" } },
    membership: { role: "ADMIN" },
    unified: false,
    verified: { workspaceId: "ws1", ts: 1 },
    exchange: { accessToken: "short", userId: "9" },
    longLived: { accessToken: "long", expiresIn: 3600 },
    userInfo: { id: "app_scoped", user_id: "ig_pro", username: "brand", name: "Brand" },
    infoById: { a1: { username: "one", name: "One" }, a2: { username: "two", name: null } },
    connect: {},
    subscribe: { success: true },
    assigned: ["a1", "a2"],
    eventFails: false,
  });
});

async function callback(query: string) {
  const res = await GET(new NextRequest(`https://app.test/api/instagram/callback?${query}`));
  expect(res.status).toBe(307);
  return res.headers.get("location");
}

describe("Instagram callback, before the exchange", () => {
  it("reports a denied login first", async () => {
    expect(await callback("error=access_denied&code=c&state=good")).toBe("https://app.test/settings?instagram=denied");
  });

  it("refuses a missing code or a bad state", async () => {
    expect(await callback("state=good")).toBe("https://app.test/settings?instagram=invalid");
    expect(await callback("code=c&state=bad")).toBe("https://app.test/settings?instagram=invalid");
    expect(m.log).toEqual([]);
  });

  it("sends a signed-out person to log in", async () => {
    m.session = null;
    expect(await callback("code=c&state=good")).toBe("https://app.test/login");
    m.session = { user: {} };
    expect(await callback("code=c&state=good")).toBe("https://app.test/login");
  });

  it("refuses someone who can't manage the state's workspace", async () => {
    m.membership = null;
    expect(await callback("code=c&state=good")).toBe("https://app.test/settings?instagram=forbidden");
    m.membership = { role: "MEMBER" };
    expect(await callback("code=c&state=good")).toBe("https://app.test/settings?instagram=forbidden");
    expect(m.log[0]).toEqual(["member", { where: { workspaceId: "ws1", userId: "u1" } }]);
    expect(m.log.some(([k]) => k === "exchange")).toBe(false);
  });
});

describe("Instagram Login", () => {
  it("stores the professional account with a long-lived token", async () => {
    expect(await callback("code=c1&state=good")).toBe("https://app.test/dashboard?connected=true");
    const data = {
      workspaceId: "ws1",
      username: "brand",
      name: "Brand",
      accessToken: "enc(long)",
      tokenExpiresAt: new Date(NOW.getTime() + 3600 * 1000),
      webhookSubscribed: true,
    };
    expect(m.log).toEqual([
      ["member", { where: { workspaceId: "ws1", userId: "u1" } }],
      ["exchange", "c1", "https://app.test/api/instagram/callback"],
      ["long", "short"],
      ["info", "long", undefined],
      ["can", { workspaceId: "ws1", instagramId: "ig_pro" }],
      ["subscribe", "ig_pro", "long"],
      ["upsert", { where: { instagramId: "ig_pro" }, create: { ...data, instagramId: "ig_pro" }, update: data }],
    ]);
  });

  it("falls back to the app-scoped id without user_id", async () => {
    m.userInfo = { id: "app_scoped", username: "brand", name: "Brand" };
    await callback("code=c1&state=good");
    expect(m.log.find(([k]) => k === "can")).toEqual(["can", { workspaceId: "ws1", instagramId: "app_scoped" }]);
  });

  it("stores the account unsubscribed when the webhook subscription fails or says no", async () => {
    m.subscribe = new Error("meta down");
    expect(await callback("code=c1&state=good")).toBe("https://app.test/dashboard?connected=true");
    expect((m.log.at(-1)![1] as { update: { webhookSubscribed: boolean } }).update.webhookSubscribed).toBe(false);
    m.subscribe = { success: false };
    await callback("code=c1&state=good");
    expect((m.log.at(-1)![1] as { update: { webhookSubscribed: boolean } }).update.webhookSubscribed).toBe(false);
  });

  it("refuses an account another workspace holds, or one over the plan", async () => {
    m.connect.ig_pro = { allowed: false, reason: "already_connected" };
    expect(await callback("code=c1&state=good")).toBe("https://app.test/settings?instagram=already_connected");
    m.connect.ig_pro = { allowed: false, reason: "plan_limit" };
    expect(await callback("code=c1&state=good")).toBe("https://app.test/settings?instagram=plan_limit");
    expect(m.log.some(([k]) => k === "upsert" || k === "subscribe")).toBe(false);
  });

  it("logs a failure as an event and passes the reason back, cut to 200 characters", async () => {
    m.exchange = new Error(`Token exchange failed: ${"x".repeat(300)} & more`);
    const location = await callback("code=c1&state=good");
    expect(location).toBe(`https://app.test/settings?instagram=failed&reason=${encodeURIComponent(`Token exchange failed: ${"x".repeat(300)}`.slice(0, 200))}`);
    expect(m.log.at(-1)).toEqual([
      "event",
      {
        data: {
          source: "SYSTEM",
          level: "ERROR",
          workspaceId: "ws1",
          message: "Instagram connection failed",
          payload: { reason: `Token exchange failed: ${"x".repeat(300)} & more` },
        },
      },
    ]);
  });

  it("still redirects when the event can't be saved, and names a non-Error", async () => {
    m.eventFails = true;
    // a thrown string, not an Error
    m.longLived = Promise.reject("boom");
    (m.longLived as Promise<unknown>).catch(() => {});
    expect(await callback("code=c1&state=good")).toBe("https://app.test/settings?instagram=failed&reason=Unknown%20error");
  });
});

describe("Unified Login", () => {
  beforeEach(() => {
    m.unified = true;
  });

  it("stores every assigned account with the one token and no expiry", async () => {
    m.subscribe = { success: true };
    expect(await callback("code=c1&state=good")).toBe("https://app.test/dashboard?connected=true&accounts=2");
    const row = (id: string, username: string, name: string | null) => {
      const data = { workspaceId: "ws1", username, name, accessToken: "enc(short)", tokenExpiresAt: null, webhookSubscribed: true };
      return ["upsert", { where: { instagramId: id }, create: { ...data, instagramId: id }, update: data }];
    };
    expect(m.log.slice(1)).toEqual([
      ["exchange", "c1", "https://app.test/api/instagram/callback"],
      ["assigned", "short"],
      ["can", { workspaceId: "ws1", instagramId: "a1" }],
      ["info", "short", "a1"],
      ["subscribe", "a1", "short"],
      row("a1", "one", "One"),
      ["can", { workspaceId: "ws1", instagramId: "a2" }],
      ["info", "short", "a2"],
      ["subscribe", "a2", "short"],
      row("a2", "two", null),
    ]);
  });

  it("skips accounts it may not connect, and says so when none are left", async () => {
    m.connect.a1 = { allowed: false, reason: "already_connected" };
    expect(await callback("code=c1&state=good")).toBe("https://app.test/dashboard?connected=true&accounts=1");
    m.connect.a2 = { allowed: false, reason: "plan_limit" };
    expect(await callback("code=c1&state=good")).toBe("https://app.test/settings?instagram=no_accounts");
    m.assigned = [];
    expect(await callback("code=c1&state=good")).toBe("https://app.test/settings?instagram=no_accounts");
  });

  it("keeps going when a subscription fails", async () => {
    m.subscribe = new Error("nope");
    expect(await callback("code=c1&state=good")).toBe("https://app.test/dashboard?connected=true&accounts=2");
  });
});
