/**
 * POST /api/workspace/invitations/accept { token }: the invite page's "Join"
 * button. The signed-in person joins the invitation's workspace with its role,
 * provided they signed in with the invited address and the invitation is still
 * pending and in date.
 */
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { normalizeInvitationEmail } from "@/lib/workspace-invitations";

const refuse = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });
const GONE = "Invitation is no longer available";

export async function POST(request: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  const email = session?.user?.email;
  if (!userId || !email) return refuse("Sign in with the invited email first", 401);

  const body = await request.json().catch(() => ({}));
  const token = typeof body?.token === "string" ? body.token : null;
  if (!token) return refuse("Missing invitation token", 400);

  const invitation = await prisma.workspaceInvitation.findUnique({
    where: { token },
    include: { workspace: { select: { name: true } } },
  });
  if (!invitation || invitation.status !== "PENDING") return refuse(GONE, 404);

  if (invitation.expiresAt <= new Date()) {
    await prisma.workspaceInvitation.update({ where: { id: invitation.id }, data: { status: "EXPIRED" } });
    return refuse("Invitation has expired", 410);
  }
  if (normalizeInvitationEmail(email) !== invitation.email) {
    return refuse("This invitation is for a different email", 403);
  }

  const { id, workspaceId, role } = invitation;
  const joined = await prisma.$transaction(async (tx) => {
    // Claimed only while still pending, so an invitation revoked a moment ago can't be used.
    const claimed = await tx.workspaceInvitation.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "ACCEPTED", acceptedAt: new Date() },
    });
    if (claimed.count === 0) return false;

    // An invitation never changes an owner's role: one sent to the owner's own address would demote them.
    const current = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    if (current?.role !== "OWNER") {
      await tx.workspaceMember.upsert({
        where: { workspaceId_userId: { workspaceId, userId } },
        create: { workspaceId, userId, role },
        update: { role },
      });
    }
    return true;
  });
  if (!joined) return refuse(GONE, 404);

  return NextResponse.json({ success: true, data: { workspaceName: invitation.workspace.name } });
}
