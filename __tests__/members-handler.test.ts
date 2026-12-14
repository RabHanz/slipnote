import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: {
    calls: [] as unknown[][],
    // What each prisma model.method answers; a function gets the args.
    answers: {} as Record<string, unknown>,
    seats: true,
    tokens: 0,
  },
}));

vi.mock("@/lib/db/client", () => ({
  prisma: new Proxy(
    {},
    {
      get: (_t, model: string) =>
        new Proxy(
          {},
          {
            get: (_u, method: string) => async (args: unknown) => {
              m.calls.push([`${model}.${method}`, args]);
              const a = m.answers[`${model}.${method}`];
              return typeof a === "function" ? a(args) : a ?? null;
            },
          }
        ),
    }
  ),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ ensureWorkspaceForUser: vi.fn() }));
vi.mock("@/lib/entitlements", async (orig) => ({
  ...(await orig<typeof import("@/lib/entitlements")>()),
  workspaceHas: vi.fn(async (workspaceId: string, feature: string) => {
    m.calls.push(["workspaceHas", workspaceId, feature]);
    return m.seats;
  }),
}));
vi.mock("@/lib/workspace-invitations", async (orig) => ({
  ...(await orig<typeof import("@/lib/workspace-invitations")>()),
  generateInvitationToken: () => `tok${++m.tokens}`,
  getInvitationExpiry: () => new Date("2026-12-28T00:00:00Z"),
}));

import { DELETE, GET, PATCH, POST } from "../lib/capabilities/handlers/members";
import type { CapabilityContext } from "../lib/capabilities/core";

process.env.NEXTAUTH_URL = "https://app.test/";

const ctx = (role: "OWNER" | "ADMIN" | "MEMBER" | undefined = "ADMIN") =>
  ({ workspaceId: "w1", userId: "u-me", role }) as unknown as CapabilityContext;

const listed = {
  "workspaceMember.findMany": [
    { id: "m1", role: "OWNER", createdAt: new Date("2026-01-01"), user: { id: "u1", email: "o@x.test", name: "Owner" } },
  ],
  "workspaceInvitation.findMany": [
    { id: "i1", email: "new@x.test", role: "MEMBER", token: "abc", expiresAt: new Date("2026-12-20"), createdAt: new Date("2026-12-06") },
  ],
};

beforeEach(() => {
  m.calls = [];
  m.answers = { ...listed };
  m.seats = true;
  m.tokens = 0;
});

describe("members.list", () => {
  it("returns members, pending invitations with their links, and the caller's role", async () => {
    expect(await GET(ctx("MEMBER"))).toMatchSnapshot();
    expect(m.calls).toMatchSnapshot();
  });

  it("leaves out the role when the context has none", async () => {
    const res = await GET({ ...ctx(), role: undefined } as unknown as CapabilityContext);
    expect(Object.keys((res.body as { data: object }).data)).toEqual(["members", "invitations"]);
  });
});

describe("members.invite", () => {
  it("refuses members", async () => {
    expect(await POST(ctx("MEMBER"), { email: "a@x.test" })).toEqual({
      kind: "json", status: 403, body: { success: false, error: "Only owners and admins can invite members" }, headers: undefined,
    });
    expect(m.calls).toEqual([]);
  });

  it("refuses a bad email with the validation details", async () => {
    const res = await POST(ctx(), { email: "nope", role: "OWNER" });
    expect(res.status).toBe(400);
    expect(res.body).toMatchSnapshot();
  });

  it("checks the plan after validating", async () => {
    m.seats = false;
    const res = await POST(ctx(), { email: "a@x.test" });
    expect(res).toMatchObject({ status: 402, body: { success: false, feature: "team_seats" } });
    expect(m.calls).toEqual([["workspaceHas", "w1", "team_seats"]]);
  });

  it("adds a person who already has an account straight to the workspace", async () => {
    m.answers["user.findUnique"] = { id: "u9" };
    expect((await POST(ctx(), { email: " pat@x.test", role: "ADMIN" })).status).toBe(400);
    m.calls = [];
    const res = await POST(ctx(), { email: "Pat@X.test", role: "ADMIN" });
    expect(res.status).toBe(200);
    expect(m.calls.slice(0, 4)).toMatchSnapshot();
  });

  it("invites a new email as a member by default, with a fresh token and expiry", async () => {
    const res = await POST(ctx("OWNER"), { email: "New@X.test" });
    expect(res.status).toBe(200);
    expect(m.calls.slice(0, 3)).toMatchSnapshot();
  });
});

describe("members.update", () => {
  it("refuses members", async () => {
    expect((await PATCH(ctx("MEMBER"), { memberId: "m2", role: "ADMIN" })).body).toEqual({
      success: false, error: "Only owners and admins can update roles",
    });
  });

  it("refuses a bad body", async () => {
    expect(await PATCH(ctx(), { memberId: "m2", role: "OWNER" })).toMatchObject({
      status: 400, body: { success: false, error: "Invalid member update" },
    });
  });

  it("refuses an unknown member and the owner", async () => {
    for (const found of [null, { id: "m1", role: "OWNER", userId: "u1" }]) {
      m.answers["workspaceMember.findFirst"] = found;
      expect(await PATCH(ctx(), { memberId: "m1", role: "MEMBER" })).toMatchObject({
        status: 400, body: { success: false, error: "Member cannot be updated" },
      });
    }
    expect(m.calls.filter(([c]) => c === "workspaceMember.update")).toEqual([]);
  });

  it("changes the role inside this workspace only", async () => {
    m.answers["workspaceMember.findFirst"] = { id: "m2", role: "MEMBER", userId: "u2" };
    const res = await PATCH(ctx(), { memberId: "m2", role: "ADMIN" });
    expect(res.status).toBe(200);
    expect(m.calls.slice(0, 2)).toEqual([
      ["workspaceMember.findFirst", { where: { id: "m2", workspaceId: "w1" } }],
      ["workspaceMember.update", { where: { id: "m2" }, data: { role: "ADMIN" } }],
    ]);
  });
});

describe("members.remove", () => {
  it("refuses members", async () => {
    expect((await DELETE(ctx("MEMBER"), { memberId: "m2" })).body).toEqual({
      success: false, error: "Only owners and admins can remove members",
    });
  });

  it("needs a member or an invitation id", async () => {
    for (const input of [{}, { memberId: "" }, { memberId: 5 }]) {
      expect(await DELETE(ctx(), input)).toMatchObject({
        status: 400, body: { success: false, error: "Missing member or invitation ID" },
      });
    }
  });

  it("won't remove the owner, yourself, or someone outside the workspace", async () => {
    for (const found of [null, { id: "m1", role: "OWNER", userId: "u1" }, { id: "m3", role: "ADMIN", userId: "u-me" }]) {
      m.answers["workspaceMember.findFirst"] = found;
      expect(await DELETE(ctx(), { memberId: "m1", invitationId: "i1" })).toMatchObject({
        status: 400, body: { success: false, error: "Member cannot be removed" },
      });
    }
    expect(m.calls.some(([c]) => c === "workspaceMember.delete" || c === "workspaceInvitation.updateMany")).toBe(false);
  });

  it("removes a member and withdraws an invitation in one call", async () => {
    m.answers["workspaceMember.findFirst"] = { id: "m2", role: "MEMBER", userId: "u2" };
    const res = await DELETE(ctx(), { memberId: "m2", invitationId: "i1" });
    expect(res.status).toBe(200);
    expect(m.calls.slice(0, 3)).toMatchSnapshot();
  });

  it("withdraws only a pending invitation of this workspace", async () => {
    await DELETE(ctx(), { invitationId: "i1" });
    expect(m.calls[0]).toEqual([
      "workspaceInvitation.updateMany",
      { where: { id: "i1", workspaceId: "w1", status: "PENDING" }, data: { status: "REVOKED" } },
    ]);
  });
});

describe("inviting the owner's own email", () => {
  it("refuses, and leaves the owner as owner", async () => {
    m.answers["user.findUnique"] = { id: "u1" };
    m.answers["workspaceMember.findUnique"] = { role: "OWNER" };
    expect(await POST(ctx(), { email: "o@x.test", role: "MEMBER" })).toMatchObject({
      status: 400, body: { success: false, error: "The owner's role can't be changed" },
    });
    expect(m.calls.map(([c]) => c)).not.toContain("workspaceMember.upsert");
  });

  it("still updates an admin or member who is invited again", async () => {
    m.answers["user.findUnique"] = { id: "u2" };
    m.answers["workspaceMember.findUnique"] = { role: "MEMBER" };
    expect((await POST(ctx(), { email: "b@x.test", role: "ADMIN" })).status).toBe(200);
    expect(m.calls[3]).toMatchObject(["workspaceMember.upsert", { update: { role: "ADMIN" } }]);
  });
});
