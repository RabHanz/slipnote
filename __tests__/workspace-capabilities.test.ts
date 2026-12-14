import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => ({ invitation: vi.fn(), member: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { workspaceInvitation: { findFirst: m.invitation }, workspaceMember: { findFirst: m.member } } }));
vi.mock("@/lib/capabilities/handlers/members", async () => {
  const zod = await import("zod");
  return {
    GET: vi.fn(),
    POST: vi.fn(),
    PATCH: vi.fn(),
    DELETE: vi.fn(),
    inviteSchema: zod.object({ email: zod.string().email(), role: zod.enum(["ADMIN", "MEMBER"]) }),
    updateMemberSchema: zod.object({ memberId: zod.string(), role: zod.enum(["ADMIN", "MEMBER"]) }),
    deleteSchema: zod.object({ memberId: zod.string().optional(), invitationId: zod.string().optional() }),
  };
});
vi.mock("@/lib/capabilities/handlers/diagnostics", () => ({ GET: vi.fn() }));
vi.mock("@/lib/workspace-access", () => ({ canManageWorkspace: () => true }));

import type { CapabilityContext } from "@/lib/capabilities/core";
import { workspaceCapabilities } from "@/lib/capabilities/defs/workspace";
import * as diagnostics from "@/lib/capabilities/handlers/diagnostics";
import * as integrations from "@/lib/capabilities/handlers/integrations";
import * as members from "@/lib/capabilities/handlers/members";

const ctx = { workspaceId: "w1" } as CapabilityContext;
const cap = (name: string) => workspaceCapabilities.find((c) => c.name === name)!;

beforeEach(() => {
  m.invitation.mockReset();
  m.member.mockReset();
});

describe("workspace capabilities", () => {
  it("keep every name, tool, description, scope, route, flag and input schema", () => {
    expect(
      workspaceCapabilities.map((c) => ({
        name: c.name,
        tool: c.tool,
        area: c.area,
        title: c.title,
        description: c.description,
        scope: c.scope,
        rest: c.rest,
        annotations: c.annotations,
        feature: c.feature,
        hold: c.hold,
        entity: Boolean(c.entity),
        preview: Boolean(c.preview),
        input: z.toJSONSchema(c.input, { io: "input", unrepresentable: "any" }),
      }))
    ).toMatchSnapshot();
  });

  it("hand each call to its handler", () => {
    expect(workspaceCapabilities.map((c) => c.handler)).toEqual([
      members.GET,
      members.POST,
      members.PATCH,
      members.DELETE,
      integrations.GET,
      integrations.PATCH,
      diagnostics.GET,
    ]);
  });

  it("name what each change touches, for the agent log", () => {
    expect(cap("members.invite").entity!({ email: "a@b.co", role: "MEMBER" } as never, null)).toEqual({ type: "invitation", id: "a@b.co" });
    expect(cap("members.update").entity!({ memberId: "mem_1" } as never, null)).toEqual({ type: "member", id: "mem_1" });
    expect(cap("members.remove").entity!({ memberId: "mem_1" } as never, null)).toEqual({ type: "member", id: "mem_1" });
    expect(cap("members.remove").entity!({ invitationId: "inv_1" } as never, null)).toBeNull();
    expect(cap("integrations.update").entity!({} as never, null)).toEqual({ type: "integrations", id: "workspace" });
  });

  it("previews an invitation", async () => {
    expect(await cap("members.invite").preview!(ctx, { email: "a@b.co", role: "ADMIN" } as never)).toMatchSnapshot();
  });

  it("previews withdrawing an invitation, or removing a member by name or email", async () => {
    const preview = (input: object) => cap("members.remove").preview!(ctx, input as never);
    m.invitation.mockResolvedValue({ email: "a@b.co" });
    expect(await preview({ invitationId: "inv_1", memberId: "mem_1" })).toEqual({ action: "Withdraw the invitation to a@b.co" });
    expect(m.invitation).toHaveBeenCalledWith({ where: { id: "inv_1", workspaceId: "w1" }, select: { email: true } });
    expect(m.member).not.toHaveBeenCalled();
    m.invitation.mockResolvedValue(null);
    await expect(preview({ invitationId: "inv_1" })).rejects.toMatchObject({ code: "not_found", message: "No invitation with that id" });

    m.member.mockResolvedValue({ role: "ADMIN", user: { email: "c@d.co", name: "Cy" } });
    expect(await preview({ memberId: "mem_1" })).toEqual({ action: "Remove Cy (ADMIN) from the workspace" });
    expect(m.member).toHaveBeenCalledWith({
      where: { id: "mem_1", workspaceId: "w1" },
      select: { role: true, user: { select: { email: true, name: true } } },
    });
    m.member.mockResolvedValue({ role: "MEMBER", user: { email: "c@d.co", name: null } });
    expect(await preview({ memberId: "mem_1" })).toEqual({ action: "Remove c@d.co (MEMBER) from the workspace" });
    m.member.mockResolvedValue(null);
    await expect(preview({ memberId: "mem_1" })).rejects.toMatchObject({ code: "not_found", message: "No member with that id" });
  });
});
