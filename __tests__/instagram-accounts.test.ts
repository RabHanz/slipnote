import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: { log: [] as unknown[][], existing: null as unknown, has: false, count: 0, found: { id: "acc" } as unknown },
}));

vi.mock("@/lib/db/client", () => ({
  prisma: {
    instagramAccount: {
      findUnique: async (q: unknown) => (m.log.push(["findUnique", q]), m.existing),
      count: async (q: unknown) => (m.log.push(["count", q]), m.count),
      findFirst: async (q: unknown) => (m.log.push(["findFirst", q]), m.found),
    },
  },
}));
vi.mock("@/lib/entitlements", () => ({
  workspaceHas: async (ws: string, key: string) => (m.log.push(["has", ws, key]), m.has),
}));

import { canConnectInstagramAccount, getWorkspaceInstagramAccount } from "../lib/instagram-accounts";

const ask = () => canConnectInstagramAccount({ workspaceId: "ws1", instagramId: "ig1" });

beforeEach(() => {
  m.log = [];
  m.existing = null;
  m.has = false;
  m.count = 0;
});

describe("canConnectInstagramAccount", () => {
  it("refuses an account another workspace holds", async () => {
    m.existing = { workspaceId: "ws2" };
    expect(await ask()).toEqual({ allowed: false, reason: "already_connected" });
    expect(m.log).toEqual([["findUnique", { where: { instagramId: "ig1" }, select: { workspaceId: true } }]]);
  });

  it("allows reconnecting one this workspace holds, without a plan check", async () => {
    m.existing = { workspaceId: "ws1" };
    expect(await ask()).toEqual({ allowed: true, reason: null });
    expect(m.log).toHaveLength(1);
  });

  it("allows a first account, refuses a second without multiple_accounts", async () => {
    expect(await ask()).toEqual({ allowed: true, reason: null });
    expect(m.log.slice(1)).toEqual([["has", "ws1", "multiple_accounts"], ["count", { where: { workspaceId: "ws1" } }]]);
    m.count = 1;
    expect(await ask()).toEqual({ allowed: false, reason: "plan_limit" });
  });

  it("allows a second with multiple_accounts, without counting", async () => {
    m.has = true;
    m.count = 3;
    expect(await ask()).toEqual({ allowed: true, reason: null });
    expect(m.log.map((e) => e[0])).toEqual(["findUnique", "has"]);
  });
});

describe("getWorkspaceInstagramAccount", () => {
  it("finds the named account inside the workspace", async () => {
    expect(await getWorkspaceInstagramAccount("ws1", "acc9")).toBe(m.found);
    expect(m.log).toEqual([["findFirst", { where: { id: "acc9", workspaceId: "ws1" } }]]);
  });

  it("falls back to the newest connection for none, empty or all", async () => {
    for (const id of [undefined, null, "", "all"]) {
      m.log = [];
      await getWorkspaceInstagramAccount("ws1", id);
      expect(m.log).toEqual([["findFirst", { where: { workspaceId: "ws1" }, orderBy: { connectedAt: "desc" } }]]);
    }
  });
});
