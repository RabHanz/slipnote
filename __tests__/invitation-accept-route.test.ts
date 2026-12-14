import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { m } = vi.hoisted(() => ({
  m: {
    session: null as unknown,
    invitation: null as unknown,
    ownerOf: [] as string[],
    pendingNow: true,
    writes: [] as unknown[][],
  },
}));

vi.mock("@/lib/auth", () => ({ auth: async () => m.session }));
vi.mock("@/lib/db/client", () => {
  const db = {
    workspaceInvitation: {
      findUnique: async (q: unknown) => (m.writes.push(["find", q]), m.invitation),
      update: async (q: unknown) => (m.writes.push(["invitation.update", q]), {}),
      updateMany: async (q: unknown) => (m.writes.push(["invitation.updateMany", q]), { count: m.pendingNow ? 1 : 0 }),
    },
    workspaceMember: {
      upsert: async (q: unknown) => (m.writes.push(["member.upsert", q]), {}),
      findUnique: async (q: { where: { workspaceId_userId: { workspaceId: string } } }) =>
        m.ownerOf.includes(q.where.workspaceId_userId.workspaceId) ? { role: "OWNER" } : null,
    },
    $transaction: async (arg: unknown) => (typeof arg === "function" ? arg(db) : Promise.all(arg as unknown[])),
  };
  return { prisma: db };
});

import { POST } from "../app/api/workspace/invitations/accept/route";

const NOW = new Date("2026-12-14T10:00:00Z");
const pending = { id: "i1", workspaceId: "w1", email: "sam@x.test", role: "ADMIN", status: "PENDING", expiresAt: new Date("2026-12-20"), workspace: { name: "Studio" } };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  m.session = { user: { id: "u1", email: " Sam@X.test " } };
  m.invitation = { ...pending };
  m.ownerOf = [];
  m.pendingNow = true;
  m.writes = [];
});

async function accept(body: unknown = { token: "tok" }) {
  const res = await POST(new NextRequest("https://app.test/api/workspace/invitations/accept", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}

const memberWrites = () => m.writes.filter(([k]) => k === "member.upsert");

describe("accept invitation", () => {
  it("needs a signed-in person with an email", async () => {
    for (const session of [null, { user: {} }, { user: { id: "u1" } }]) {
      m.session = session;
      expect(await accept()).toEqual({ status: 401, body: { success: false, error: "Sign in with the invited email first" } });
    }
  });

  it("needs a token", async () => {
    for (const body of [{}, { token: 5 }, "not json"]) {
      expect(await accept(body)).toEqual({ status: 400, body: { success: false, error: "Missing invitation token" } });
    }
  });

  it("refuses an unknown or used invitation", async () => {
    m.invitation = null;
    expect(await accept()).toEqual({ status: 404, body: { success: false, error: "Invitation is no longer available" } });
    m.invitation = { ...pending, status: "REVOKED" };
    expect((await accept()).status).toBe(404);
  });

  it("marks an expired invitation and refuses it", async () => {
    m.invitation = { ...pending, expiresAt: NOW };
    expect(await accept()).toEqual({ status: 410, body: { success: false, error: "Invitation has expired" } });
    expect(m.writes.at(-1)).toEqual(["invitation.update", { where: { id: "i1" }, data: { status: "EXPIRED" } }]);
  });

  it("refuses someone signed in with another email", async () => {
    m.session = { user: { id: "u1", email: "other@x.test" } };
    expect(await accept()).toEqual({ status: 403, body: { success: false, error: "This invitation is for a different email" } });
    expect(memberWrites()).toEqual([]);
  });

  it("adds the person with the invited role and marks the invitation accepted", async () => {
    expect(await accept()).toEqual({ status: 200, body: { success: true, data: { workspaceName: "Studio" } } });
    expect(m.writes[0]).toEqual(["find", { where: { token: "tok" }, include: { workspace: { select: { name: true } } } }]);
    expect(memberWrites()).toEqual([
      [
        "member.upsert",
        {
          where: { workspaceId_userId: { workspaceId: "w1", userId: "u1" } },
          create: { workspaceId: "w1", userId: "u1", role: "ADMIN" },
          update: { role: "ADMIN" },
        },
      ],
    ]);
    const accepted = m.writes.find(([k]) => String(k).startsWith("invitation.update"));
    expect((accepted![1] as { data: unknown }).data).toEqual({ status: "ACCEPTED", acceptedAt: NOW });
  });

  it("never changes the role of the workspace's owner", async () => {
    m.ownerOf = ["w1"];
    expect((await accept()).status).toBe(200);
    expect(memberWrites()).toEqual([]);
    expect(m.writes.some(([k]) => String(k).startsWith("invitation.update"))).toBe(true);
  });

  it("refuses an invitation revoked between the check and the join", async () => {
    m.pendingNow = false;
    expect(await accept()).toEqual({ status: 404, body: { success: false, error: "Invitation is no longer available" } });
    expect(memberWrites()).toEqual([]);
  });

  it("reads a JSON null body as no token", async () => {
    expect(await accept("null")).toEqual({ status: 400, body: { success: false, error: "Missing invitation token" } });
  });
});

