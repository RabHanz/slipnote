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

export const NAME_THE_ACCOUNT = "Choose the Instagram account this goes out from. More than one is connected here.";

/**
 * The account a send or a change is for. Unlike a read it never guesses: with
 * several accounts connected and none named, the answer is a refusal, because
 * the wrong guess speaks to people in somebody else's name.
 */
export async function accountToActAs(workspaceId: string, instagramAccountId?: string | null) {
  if (instagramAccountId && instagramAccountId !== "all") {
    const account = await getWorkspaceInstagramAccount(workspaceId, instagramAccountId);
    return account ? { account } : { account: null, error: "Instagram account not connected." };
  }
  const [only, another] = await prisma.instagramAccount.findMany({ where: { workspaceId }, take: 2 });
  if (another) return { account: null, error: NAME_THE_ACCOUNT };
  return only ? { account: only } : { account: null, error: "Instagram account not connected." };
}

/** For reading. The named account if it is this workspace's; with no id (or "all"), the newest connection. */
export async function getWorkspaceInstagramAccount(workspaceId: string, instagramAccountId?: string | null) {
  if (instagramAccountId && instagramAccountId !== "all") {
    return prisma.instagramAccount.findFirst({ where: { id: instagramAccountId, workspaceId } });
  }
  return prisma.instagramAccount.findFirst({ where: { workspaceId }, orderBy: { connectedAt: "desc" } });
}
