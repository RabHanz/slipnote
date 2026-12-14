import * as z from "zod";
import { prisma } from "@/lib/db/client";
import { CapabilityError, DESTRUCTIVE, READ, UPDATE, WRITE, defineCapability, type CapabilityContext } from "../core";
import * as diagnostics from "../handlers/diagnostics";
import * as integrations from "../handlers/integrations";
import * as members from "../handlers/members";

/** The team, the workspace's integration settings, and its health check. */

const noInput = z.object({});

/** What removing someone will do, in words, for the hold the person confirms. */
async function removalPreview(ctx: CapabilityContext, { memberId, invitationId }: { memberId?: string; invitationId?: string }) {
  if (invitationId) {
    const invitation = await prisma.workspaceInvitation.findFirst({
      where: { id: invitationId, workspaceId: ctx.workspaceId },
      select: { email: true },
    });
    if (!invitation) throw new CapabilityError("not_found", "No invitation with that id");
    return { action: `Withdraw the invitation to ${invitation.email}` };
  }
  const member = await prisma.workspaceMember.findFirst({
    where: { id: memberId, workspaceId: ctx.workspaceId },
    select: { role: true, user: { select: { email: true, name: true } } },
  });
  if (!member) throw new CapabilityError("not_found", "No member with that id");
  return { action: `Remove ${member.user.name ?? member.user.email} (${member.role}) from the workspace` };
}

const teamCapabilities = [
  defineCapability({
    name: "members.list",
    tool: "list_members",
    area: "Team",
    title: "Team members",
    description: "People in this workspace with their roles, and pending invitations.",
    scope: "read",
    rest: { method: "GET", path: "/members" },
    input: noInput,
    annotations: READ,
    handler: members.GET,
  }),
  defineCapability({
    name: "members.invite",
    tool: "invite_member",
    area: "Team",
    title: "Invite a team member",
    description:
      "Invite someone to join this workspace as an admin or member. Nothing is emailed: the invitation's link (inviteUrl in the member list) is for you to send them. Agents get a hold to confirm first, since it grants access.",
    scope: "write",
    rest: { method: "POST", path: "/members" },
    input: members.inviteSchema,
    annotations: { ...WRITE, openWorldHint: true },
    hold: true,
    feature: "team_seats",
    entity: ({ email }) => ({ type: "invitation", id: email }),
    preview: async (_ctx, { email, role }) => ({ action: `Invite ${email} to join as ${role} (you send them the link)` }),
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
    entity: ({ memberId }) => ({ type: "member", id: memberId }),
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
    // An invitation isn't a member yet, so withdrawing one names no member.
    entity: ({ memberId }) => (memberId ? { type: "member", id: memberId } : null),
    preview: removalPreview,
    handler: members.DELETE,
  }),
];

const settingsCapabilities = [
  defineCapability({
    name: "integrations.get",
    tool: "get_integrations",
    area: "Team",
    title: "Integrations",
    description: "Workspace values ({bot.name} in messages) and which CRM connections are set. Secrets are never returned.",
    scope: "read",
    rest: { method: "GET", path: "/integrations" },
    input: noInput,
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
    input: noInput,
    annotations: READ,
    handler: diagnostics.GET,
  }),
];

export const workspaceCapabilities = [...teamCapabilities, ...settingsCapabilities];
