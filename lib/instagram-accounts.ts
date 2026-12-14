import { prisma } from "@/lib/db/client";
import { workspaceHas } from "@/lib/entitlements";

type ConnectCheck =
  | { allowed: true; reason: null }
  | { allowed: false; reason: "already_connected" | "plan_limit" };

/**
 * Whether this workspace may connect (or reconnect) an Instagram account:
 * never one another workspace holds, and a second one only on a plan with
 * multiple_accounts.
 */
export async function canConnectInstagramAccount({
  workspaceId,
  instagramId,
}: {
  workspaceId: string;
  instagramId: string;
}): Promise<ConnectCheck> {
  const existing = await prisma.instagramAccount.findUnique({
    where: { instagramId },
    select: { workspaceId: true },
  });
  if (existing) {
    return existing.workspaceId === workspaceId
      ? { allowed: true, reason: null }
      : { allowed: false, reason: "already_connected" };
  }

  if (await workspaceHas(workspaceId, "multiple_accounts")) return { allowed: true, reason: null };
  const connected = await prisma.instagramAccount.count({ where: { workspaceId } });
  return connected > 0 ? { allowed: false, reason: "plan_limit" } : { allowed: true, reason: null };
}

/** The named account if it is this workspace's; with no id (or "all"), the newest connection. */
export async function getWorkspaceInstagramAccount(workspaceId: string, instagramAccountId?: string | null) {
  if (instagramAccountId && instagramAccountId !== "all") {
    return prisma.instagramAccount.findFirst({ where: { id: instagramAccountId, workspaceId } });
  }
  return prisma.instagramAccount.findFirst({ where: { workspaceId }, orderBy: { connectedAt: "desc" } });
}
