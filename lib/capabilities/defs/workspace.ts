import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { CapabilityError, DESTRUCTIVE, READ, UPDATE, WRITE, defineCapability } from "../core";
import * as members from "../handlers/members";
import * as integrations from "../handlers/integrations";
import * as diagnostics from "../handlers/diagnostics";

export const workspaceCapabilities = [
  defineCapability({
    name: "members.list",
    tool: "list_members",
    area: "Team",
    title: "Team members",
    description: "People in this workspace with their roles, and pending invitations.",
    scope: "read",
    rest: { method: "GET", path: "/members" },
    input: z.object({}),
    annotations: READ,
    handler: members.GET,
  }),
  defineCapability({
    name: "members.invite",
    tool: "invite_member",
    area: "Team",
    title: "Invite a team member",
    description: "Email an invitation to join this workspace as an admin or member. Agents get a hold to confirm first, since it grants access.",
    scope: "write",
    rest: { method: "POST", path: "/members" },
    input: members.inviteSchema,
    annotations: { ...WRITE, openWorldHint: true },
    hold: true,
    feature: "team_seats",
    entity: (input) => ({ type: "invitation", id: input.email }),
    preview: async (_ctx, input) => ({ action: `Email an invitation to ${input.email} to join as ${input.role}` }),
    handler: members.POST,
  }),
  defineCapability({
    name: "members.update",
    tool: "update_member_role",
    area: "Team",
    title: "Change a member's role",
    description: "Make a member an admin, or an admin a member.",
    scope: "write",
    rest: { method: "PATCH", path: "/members/{memberId}" },
    input: members.updateMemberSchema,
    annotations: UPDATE,
    entity: (input) => ({ type: "member", id: input.memberId }),
    handler: members.PATCH,
  }),
  defineCapability({
    name: "members.remove",
    tool: "remove_member",
    area: "Team",
    title: "Remove a member or invitation",
    description: "Take someone out of the workspace (memberId) or withdraw an invitation (invitationId). Agents get a hold to confirm first.",
    scope: "write",
    rest: { method: "POST", path: "/members/remove" },
    input: members.deleteSchema,
    annotations: DESTRUCTIVE,
    hold: true,
    entity: (input) => (input.memberId ? { type: "member", id: input.memberId } : null),
    preview: async (ctx, input) => {
      if (input.invitationId) {
        const inv = await prisma.workspaceInvitation.findFirst({ where: { id: input.invitationId, workspaceId: ctx.workspaceId }, select: { email: true } });
        if (!inv) throw new CapabilityError("not_found", "No invitation with that id");
        return { action: `Withdraw the invitation to ${inv.email}` };
      }
      const m = await prisma.workspaceMember.findFirst({
        where: { id: input.memberId, workspaceId: ctx.workspaceId },
        select: { role: true, user: { select: { email: true, name: true } } },
      });
      if (!m) throw new CapabilityError("not_found", "No member with that id");
      return { action: `Remove ${m.user.name ?? m.user.email} (${m.role}) from the workspace` };
    },
    handler: members.DELETE,
  }),
  defineCapability({
    name: "integrations.get",
    tool: "get_integrations",
    area: "Team",
    title: "Integrations",
    description: "Workspace values ({bot.name} in messages) and which CRM connections are set. Secrets are never returned.",
    scope: "read",
    rest: { method: "GET", path: "/integrations" },
    input: z.object({}),
    annotations: READ,
    handler: integrations.GET,
  }),
  defineCapability({
    name: "integrations.update",
    tool: "update_integrations",
    area: "Team",
    title: "Change integrations",
    description: "Set workspace values, the HubSpot token, or the Google Sheets connection.",
    scope: "write",
    rest: { method: "PATCH", path: "/integrations" },
    input: integrations.patchSchema,
    annotations: UPDATE,
    entity: () => ({ type: "integrations", id: "workspace" }),
    handler: integrations.PATCH,
  }),
  defineCapability({
    name: "diagnostics.get",
    tool: "get_diagnostics",
    area: "Activity",
    title: "Health check",
    description: "Queue depth, worker health and recent errors: why a note did not go out.",
    scope: "read",
    rest: { method: "GET", path: "/diagnostics" },
    input: z.object({}),
    annotations: READ,
    handler: diagnostics.GET,
  }),
];
