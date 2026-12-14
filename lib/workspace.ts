/**
 * Which workspace a signed-in person works in. On every sign-in their pending
 * invitations are accepted first; someone with no workspace at all gets a new
 * one they own. A person in several workspaces works in the one they joined first.
 */
import { prisma } from "@/lib/db/client";
import type { Workspace, WorkspaceRole } from "@/app/generated/prisma/client";

/** Joins every workspace that invited this email and whose invitation is still live. */
export async function acceptPendingInvitationsForUser(userId: string, email?: string | null): Promise<void> {
  if (!email) return;

  const now = new Date();
  const invitations = await prisma.workspaceInvitation.findMany({
    where: { email: email.trim().toLowerCase(), status: "PENDING", expiresAt: { gt: now } },
  });
  if (invitations.length === 0) return;

  // An invitation never changes an owner's role: an old invite to the owner's
  // own address would otherwise demote them.
  const owned = new Set(
    (
      await prisma.workspaceMember.findMany({
        where: { userId, role: "OWNER", workspaceId: { in: invitations.map((i) => i.workspaceId) } },
        select: { workspaceId: true },
      })
    ).map((m) => m.workspaceId)
  );

  for (const { id, workspaceId, role } of invitations) {
    const accepted = prisma.workspaceInvitation.update({
      where: { id },
      data: { status: "ACCEPTED", acceptedAt: now },
    });
    if (owned.has(workspaceId)) {
      await prisma.$transaction([accepted]);
      continue;
    }
    await prisma.$transaction([
      prisma.workspaceMember.upsert({
        where: { workspaceId_userId: { workspaceId, userId } },
        create: { workspaceId, userId, role },
        update: { role },
      }),
      accepted,
    ]);
  }
}

/** The person's first-joined workspace and their role in it, or null. */
export async function getWorkspaceMembership(
  userId: string
): Promise<{ workspace: Workspace; role: WorkspaceRole } | null> {
  const first = await prisma.workspaceMember.findFirst({
    where: { userId },
    include: { workspace: true },
    orderBy: { createdAt: "asc" },
  });
  return first && { workspace: first.workspace, role: first.role };
}

export async function getPrimaryWorkspace(userId: string): Promise<Workspace | null> {
  return (await getWorkspaceMembership(userId))?.workspace ?? null;
}

/** The workspace to work in, creating one the person owns if they belong to none. */
export async function ensureWorkspaceForUser(userId: string, email?: string | null): Promise<Workspace> {
  await acceptPendingInvitationsForUser(userId, email);

  const current = await getPrimaryWorkspace(userId);
  if (current) return current;

  return prisma.workspace.create({
    data: {
      name: email ? `${email.split("@")[0]}'s workspace` : "My workspace",
      ownerId: userId,
      members: { create: { userId, role: "OWNER" } },
    },
  });
}
