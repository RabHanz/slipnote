/**
 * Who is asking, in which workspace, with which role: the check every signed-in
 * route and capability starts from.
 */
import type { Workspace, WorkspaceRole } from "@/app/generated/prisma/client";
import { getCurrentUserId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { ensureWorkspaceForUser, getWorkspaceMembership } from "@/lib/workspace";

export type WorkspaceContext = {
  userId: string;
  workspaceId: string;
  workspace: Workspace;
  role: WorkspaceRole;
};

/** Owners and admins manage the workspace (accounts, campaigns, team); members use it. */
export function canManageWorkspace(role: WorkspaceRole) {
  return role === "OWNER" || role === "ADMIN";
}

/**
 * The signed-in person's workspace (the first one they joined) and their role
 * there. Someone who belongs to none gets one first. Null when signed out, or
 * when their membership can't be read back.
 */
export async function getCurrentWorkspaceContext(): Promise<WorkspaceContext | null> {
  const userId = await getCurrentUserId();
  if (!userId) return null;

  const membership = await getWorkspaceMembership(userId);
  if (membership) {
    return { userId, workspaceId: membership.workspace.id, workspace: membership.workspace, role: membership.role };
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const workspace = await ensureWorkspaceForUser(userId, user?.email);
  const joined = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: workspace.id, userId } },
  });
  // No membership, no access: never assume a role.
  if (!joined) return null;
  return { userId, workspaceId: workspace.id, workspace, role: joined.role };
}
