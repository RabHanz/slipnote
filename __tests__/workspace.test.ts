import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: {
    log: [] as unknown[][],
    invitations: [] as unknown[],
    membership: null as unknown,
    roles: {} as Record<string, string>,
  },
}));

vi.mock("@/lib/db/client", () => {
  const op = (name: string) => (q: unknown) => ({ op: name, q });
  return {
    prisma: {
      workspaceInvitation: {
        findMany: async (q: unknown) => (m.log.push(["invitations", q]), m.invitations),
        update: op("invitation.update"),
      },
      workspaceMember: {
        upsert: op("member.upsert"),
        findFirst: async (q: unknown) => (m.log.push(["membership", q]), m.membership),
        findMany: async (q: { where: { role?: string; workspaceId: { in: string[] } } }) => (
          m.log.push(["members", q]),
          Object.entries(m.roles)
            .filter(([w, role]) => q.where.workspaceId.in.includes(w) && (!q.where.role || q.where.role === role))
            .map(([workspaceId]) => ({ workspaceId }))
        ),
      },
      workspace: { create: async (q: unknown) => (m.log.push(["create", q]), { id: "new" }) },
      $transaction: async (ops: unknown[]) => void m.log.push(["tx", ops]),
    },
  };
});

import { ensureWorkspaceForUser, getPrimaryWorkspace } from "../lib/workspace";

const NOW = new Date("2026-12-14T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  m.log = [];
  m.invitations = [];
  m.membership = null;
  m.roles = {};
});

const invite = (id: string, workspaceId: string, role: string) => ({ id, workspaceId, role });

describe("workspace on sign-in", () => {
  it("accepts every live invitation for the email, then returns the oldest membership's workspace", async () => {
    m.invitations = [invite("i1", "w1", "ADMIN"), invite("i2", "w2", "MEMBER")];
    m.membership = { workspace: { id: "w1" }, role: "ADMIN" };
    expect(await ensureWorkspaceForUser("u1", "  Sam@Shop.TEST ")).toEqual({ id: "w1" });
    expect(m.log.filter(([k]) => k !== "members")).toEqual([
      ["invitations", { where: { email: "sam@shop.test", status: "PENDING", expiresAt: { gt: NOW } } }],
      ...[invite("i1", "w1", "ADMIN"), invite("i2", "w2", "MEMBER")].map((i) => [
        "tx",
        [
          {
            op: "member.upsert",
            q: {
              where: { workspaceId_userId: { workspaceId: i.workspaceId, userId: "u1" } },
              create: { workspaceId: i.workspaceId, userId: "u1", role: i.role },
              update: { role: i.role },
            },
          },
          { op: "invitation.update", q: { where: { id: i.id }, data: { status: "ACCEPTED", acceptedAt: NOW } } },
        ],
      ]),
      ["membership", { where: { userId: "u1" }, include: { workspace: true }, orderBy: { createdAt: "asc" } }],
    ]);
  });

  it("skips invitations without an email", async () => {
    m.membership = { workspace: { id: "w1" }, role: "OWNER" };
    await ensureWorkspaceForUser("u1", null);
    await ensureWorkspaceForUser("u1", "");
    expect(m.log.map(([k]) => k)).toEqual(["membership", "membership"]);
  });

  it("creates a workspace the person owns when they have none", async () => {
    expect(await ensureWorkspaceForUser("u1", "sam.lee@shop.test")).toEqual({ id: "new" });
    expect(m.log.at(-1)).toEqual([
      "create",
      { data: { name: "sam.lee's workspace", ownerId: "u1", members: { create: { userId: "u1", role: "OWNER" } } } },
    ]);
    await ensureWorkspaceForUser("u2");
    expect((m.log.at(-1)![1] as { data: { name: string } }).data.name).toBe("My workspace");
  });

  it("finds the primary workspace, or none", async () => {
    expect(await getPrimaryWorkspace("u1")).toBeNull();
    m.membership = { workspace: { id: "w9" }, role: "MEMBER" };
    expect(await getPrimaryWorkspace("u1")).toEqual({ id: "w9" });
  });

  it("accepts an invitation to a workspace the person owns without changing their role", async () => {
    m.invitations = [invite("i1", "w1", "MEMBER"), invite("i2", "w2", "ADMIN")];
    m.roles = { w1: "OWNER", w2: "MEMBER" };
    m.membership = { workspace: { id: "w1" }, role: "OWNER" };
    await ensureWorkspaceForUser("u1", "o@x.test");
    const txs = m.log.filter(([k]) => k === "tx").map(([, ops]) => (ops as Array<{ op: string }>).map((o) => o.op));
    expect(txs).toEqual([["invitation.update"], ["member.upsert", "invitation.update"]]);
    expect(m.log.find(([k]) => k === "members")).toEqual([
      "members",
      { where: { userId: "u1", role: "OWNER", workspaceId: { in: ["w1", "w2"] } }, select: { workspaceId: true } },
    ]);
  });
});

