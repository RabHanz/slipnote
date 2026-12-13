import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getDMQueue } from "@/lib/queue/client";

export const bodySchema = z.object({
  action: z.enum(["approve", "reject"]),
  // The owner may edit the words before approving.
  publicReply: z.string().trim().max(300).optional().nullable(),
  dmOpener: z.string().trim().max(300).optional().nullable(),
});


// Approve (optionally edited) or reject one Smart reply waiting in the inbox.
// Approving hands the comment back to the worker, which sends exactly what was
// approved: the public reply first, then the DM.
export async function POST(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;
  const { id } = input;
  const parsed = bodySchema.safeParse(input);
  if (!parsed.success) {
    return json({ success: false, error: "Invalid request" }, { status: 400 });
  }

  const row = await prisma.smartReply.findFirst({
    where: { id, workspaceId },
    include: { instagramAccount: { select: { instagramId: true } } },
  });
  if (!row) {
    return json({ success: false, error: "Not found" }, { status: 404 });
  }
  if (row.status !== "PENDING_APPROVAL") {
    return json(
      { success: false, error: "This reply was already handled." },
      { status: 409 }
    );
  }

  if (parsed.data.action === "reject") {
    await prisma.smartReply.update({ where: { id }, data: { status: "REJECTED" } });
    return json({ success: true, data: { status: "REJECTED" } });
  }

  const publicReply =
    parsed.data.publicReply === undefined ? row.publicReply : parsed.data.publicReply || null;
  const dmOpener =
    parsed.data.dmOpener === undefined ? row.dmOpener : parsed.data.dmOpener || null;
  await prisma.smartReply.update({
    where: { id },
    data: { status: "APPROVED", approvedAt: new Date(), publicReply, dmOpener },
  });

  await getDMQueue().add(
    "process-comment",
    {
      instagramAccountId: row.instagramAccount.instagramId,
      commentId: row.commentId,
      commentText: row.commentText,
      commenterId: row.commenterId,
      commenterName: row.commenterName ?? undefined,
      mediaId: row.mediaId,
      source: "WEBHOOK",
    },
    { jobId: `comment_${row.instagramAccount.instagramId}_${row.commentId}_approved_${id}` }
  );
  return json({ success: true, data: { status: "APPROVED" } });
}
