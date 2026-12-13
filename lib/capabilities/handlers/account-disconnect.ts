import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import {
  canManageWorkspace,
} from "@/lib/workspace-access";

export async function POST(ctx: CapabilityContext, input: Input) {
  const context = ctx;

  if (!canManageWorkspace(context.role)) {
    return json(
      { success: false, error: "Only owners and admins can disconnect accounts" },
      { status: 403 }
    );
  }

  const body = input;
  const instagramAccountId =
    typeof body.instagramAccountId === "string" ? body.instagramAccountId : null;

  await prisma.instagramAccount.deleteMany({
    where: {
      workspaceId: context.workspaceId,
      ...(instagramAccountId ? { id: instagramAccountId } : {}),
    },
  });

  return json({ success: true });
}
