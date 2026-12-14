import { z } from "zod";
import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { PLAN_REQUIRED_STATUS, planRequiredBody, workspaceHas } from "@/lib/entitlements";
import { canManageWorkspace } from "@/lib/workspace-access";
import {
  buildInvitationUrl,
  generateInvitationToken,
  getInvitationExpiry,
  normalizeInvitationEmail,
} from "@/lib/workspace-invitations";

/** The roles that can be given. There is one owner, set when the workspace is made, and it never changes here. */
const grantableRole = z.enum(["ADMIN", "MEMBER"]);

export const inviteSchema = z.object({
  email: z.string().email(),
  role: grantableRole.default("MEMBER"),
});

export const updateMemberSchema = z.object({
  memberId: z.string().min(1),
  role: grantableRole,
});

export const deleteSchema = z.object({
  memberId: z.string().min(1).optional(),
  invitationId: z.string().min(1).optional(),
});

const refuse = (status: number, error: string, extra?: object) =>
  json({ success: false, error, ...extra }, { status });

/** Only owners and admins change the team; everyone in the workspace can see it. */
const managersOnly = (ctx: CapabilityContext, action: string) =>
  canManageWorkspace(ctx.role) ? null : refuse(403, `Only owners and admins can ${action}`);

/** Every change answers with the whole team as it now stands, so the caller can redraw without another read. */
async function team(ctx: CapabilityContext) {
  const [members, invitations] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      select: { id: true, role: true, createdAt: true, user: { select: { id: true, email: true, name: true } } },
    }),
    prisma.workspaceInvitation.findMany({
      where: { workspaceId: ctx.workspaceId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      select: { id: true, email: true, role: true, token: true, expiresAt: true, createdAt: true },
    }),
  ]);

  return json({
    success: true,
    data: {
      ...(ctx.role && { currentUserRole: ctx.role }),
      members,
      invitations: invitations.map((invite) => ({ ...invite, inviteUrl: buildInvitationUrl(invite.token) })),
    },
  });
}

/** A membership of this workspace only, so an id from another workspace finds nothing. */
const memberHere = (ctx: CapabilityContext, memberId: string) =>
  prisma.workspaceMember.findFirst({ where: { id: memberId, workspaceId: ctx.workspaceId } });

export async function GET(ctx: CapabilityContext) {
  return team(ctx);
}

/**
 * Someone who already has a Slipnote account joins at once with the given role.
 * Anyone else gets a pending invitation (a new link, valid for 14 days, replacing any earlier one).
 */
export async function POST(ctx: CapabilityContext, input: Input) {
  const refused = managersOnly(ctx, "invite members");
  if (refused) return refused;

  const parsed = inviteSchema.safeParse(input);
  if (!parsed.success) {
    return refuse(400, "Invalid invitation", { details: parsed.error.flatten() });
  }
  if (!(await workspaceHas(ctx.workspaceId, "team_seats"))) {
    return json(planRequiredBody("team_seats"), { status: PLAN_REQUIRED_STATUS });
  }

  const { role } = parsed.data;
  const email = normalizeInvitationEmail(parsed.data.email);
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });

  if (user) {
    const membership = { workspaceId: ctx.workspaceId, userId: user.id };
    const current = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: membership },
      select: { role: true },
    });
    // Inviting the owner's own email must not turn the owner into an admin or member.
    if (current?.role === "OWNER") return refuse(400, "The owner's role can't be changed");

    await prisma.workspaceMember.upsert({
      where: { workspaceId_userId: membership },
      create: { ...membership, role },
      update: { role },
    });
  } else {
    const fresh = { role, token: generateInvitationToken(), invitedByUserId: ctx.userId, expiresAt: getInvitationExpiry() };
    await prisma.workspaceInvitation.upsert({
      where: { workspaceId_email: { workspaceId: ctx.workspaceId, email } },
      create: { workspaceId: ctx.workspaceId, email, ...fresh },
      update: { ...fresh, status: "PENDING" },
    });
  }

  return team(ctx);
}

export async function PATCH(ctx: CapabilityContext, input: Input) {
  const refused = managersOnly(ctx, "update roles");
  if (refused) return refused;

  const parsed = updateMemberSchema.safeParse(input);
  if (!parsed.success) return refuse(400, "Invalid member update");

  const member = await memberHere(ctx, parsed.data.memberId);
  if (!member || member.role === "OWNER") return refuse(400, "Member cannot be updated");

  await prisma.workspaceMember.update({ where: { id: member.id }, data: { role: parsed.data.role } });
  return team(ctx);
}

/** Removes a member, withdraws a pending invitation, or both. Nobody can remove the owner or themselves. */
export async function DELETE(ctx: CapabilityContext, input: Input) {
  const refused = managersOnly(ctx, "remove members");
  if (refused) return refused;

  const parsed = deleteSchema.safeParse(input);
  const { memberId, invitationId } = parsed.success ? parsed.data : {};
  if (!memberId && !invitationId) return refuse(400, "Missing member or invitation ID");

  if (memberId) {
    const member = await memberHere(ctx, memberId);
    if (!member || member.role === "OWNER" || member.userId === ctx.userId) {
      return refuse(400, "Member cannot be removed");
    }
    await prisma.workspaceMember.delete({ where: { id: member.id } });
  }

  if (invitationId) {
    await prisma.workspaceInvitation.updateMany({
      where: { id: invitationId, workspaceId: ctx.workspaceId, status: "PENDING" },
      data: { status: "REVOKED" },
    });
  }

  return team(ctx);
}
