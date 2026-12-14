import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: { userId: null as string | null, first: null as unknown, created: null as unknown, user: null as unknown, log: [] as unknown[][] },
}));

vi.mock("@/lib/auth", () => ({ getCurrentUserId: async () => m.userId }));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    workspaceMember: {
      findFirst: async (q: unknown) => (m.log.push(["first", q]), m.first),
      findUnique: async (q: unknown) => (m.log.push(["membership", q]), m.created),
    },
    user: { findUnique: async (q: unknown) => (m.log.push(["user", q]), m.user) },
  },
}));
vi.mock("@/lib/workspace", () => ({
  ensureWorkspaceForUser: async (...args: unknown[]) => (m.log.push(["ensure", ...args]), { id: "wNew", name: "New" }),
  getWorkspaceMembership: async (userId: string) => {
    m.log.push(["first", { where: { userId }, include: { workspace: true }, orderBy: { createdAt: "asc" } }]);
    const f = m.first as { workspace: unknown; role: string } | null;
    return f && { workspace: f.workspace, role: f.role };
  },
}));

import { canManageWorkspace, getCurrentWorkspaceContext } from "../lib/workspace-access";

beforeEach(() => {
  m.userId = "u1";
  m.first = null;
  m.created = { role: "OWNER" };
  m.user = { email: "a@x.test" };
  m.log = [];
});

describe("workspace access", () => {
  it("lets owners and admins manage, not members", () => {
    expect(["OWNER", "ADMIN", "MEMBER"].map((r) => canManageWorkspace(r as "OWNER"))).toEqual([true, true, false]);
  });

  it("is null when signed out", async () => {
    m.userId = null;
    expect(await getCurrentWorkspaceContext()).toBeNull();
    expect(m.log).toEqual([]);
  });

  it("uses the first-joined membership", async () => {
    m.first = { workspaceId: "w1", workspace: { id: "w1", name: "One" }, role: "ADMIN" };
    expect(await getCurrentWorkspaceContext()).toEqual({ userId: "u1", workspaceId: "w1", workspace: { id: "w1", name: "One" }, role: "ADMIN" });
    expect(m.log).toEqual([["first", { where: { userId: "u1" }, include: { workspace: true }, orderBy: { createdAt: "asc" } }]]);
  });

  it("creates a workspace for someone with none and reads their role in it", async () => {
    expect(await getCurrentWorkspaceContext()).toEqual({ userId: "u1", workspaceId: "wNew", workspace: { id: "wNew", name: "New" }, role: "OWNER" });
    expect(m.log.slice(1)).toEqual([
      ["user", { where: { id: "u1" }, select: { email: true } }],
      ["ensure", "u1", "a@x.test"],
      ["membership", { where: { workspaceId_userId: { workspaceId: "wNew", userId: "u1" } } }],
    ]);
  });

  it("takes the role an accepted invitation gave", async () => {
    m.created = { role: "MEMBER" };
    m.user = null;
    expect((await getCurrentWorkspaceContext())?.role).toBe("MEMBER");
    expect(m.log.find(([k]) => k === "ensure")).toEqual(["ensure", "u1", undefined]);
  });

  it("gives no access when the new membership can't be read back", async () => {
    m.created = null;
    expect(await getCurrentWorkspaceContext()).toBeNull();
  });
});

