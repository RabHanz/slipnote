import { prisma } from "@/lib/db/client";
import { workspaceHas } from "@/lib/entitlements";

export async function canConnectInstagramAccount({
  workspaceId,
  instagramId,
}: {
  workspaceId: string;
  instagramId: string;
}) {
  const existingAccount = await prisma.instagramAccount.findUnique({
    where: { instagramId },
    select: { workspaceId: true },
  });

  if (existingAccount && existingAccount.workspaceId !== workspaceId) {
    return {
      allowed: false,
      reason: "already_connected" as const,
    };
  }

  // A new account on top of one already here needs the multiple_accounts entitlement.
  if (!existingAccount && !(await workspaceHas(workspaceId, "multiple_accounts"))) {
    const count = await prisma.instagramAccount.count({ where: { workspaceId } });
    if (count > 0) return { allowed: false, reason: "plan_limit" as const };
  }

  return {
    allowed: true,
    reason: null,
  };
}

export async function getWorkspaceInstagramAccount(
  workspaceId: string,
  instagramAccountId?: string | null
) {
  if (instagramAccountId && instagramAccountId !== "all") {
    return prisma.instagramAccount.findFirst({
      where: { id: instagramAccountId, workspaceId },
    });
  }

  return prisma.instagramAccount.findFirst({
    where: { workspaceId },
    orderBy: { connectedAt: "desc" },
  });
}

