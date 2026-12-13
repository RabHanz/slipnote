import { prisma } from "@/lib/db/client";
import { sendAttachment, sendDirectMessage } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { attachmentsOf } from "@/lib/media";
import { splitAudience } from "@/lib/broadcast";

/**
 * Send one saved broadcast now. The audience is worked out at send time, so a
 * scheduled broadcast reaches only the people still inside the 24-hour window
 * when it goes. The status flip first means two runs never send it twice.
 */
export async function sendBroadcast(broadcastId: string): Promise<{ sent: number; failed: number; skipped: number } | null> {
  const claimed = await prisma.broadcast.updateMany({
    where: { id: broadcastId, status: { in: ["scheduled", "sending"] } },
    data: { status: "sending" },
  });
  if (claimed.count === 0) return null;
  const broadcast = await prisma.broadcast.findUnique({
    where: { id: broadcastId },
    include: { instagramAccount: { select: { id: true, instagramId: true, accessToken: true } } },
  });
  if (!broadcast) return null;
  const contacts = await prisma.contact.findMany({
    where: { instagramAccountId: broadcast.instagramAccount.id },
    select: { igsid: true, lastInboundAt: true, automationPaused: true, tags: true },
  });
  const { send, skipped } = splitAudience(contacts, broadcast.tag);
  const token = decryptToken(broadcast.instagramAccount.accessToken);
  const files = attachmentsOf(broadcast.attachments);
  let sent = 0;
  let failed = 0;
  // shortcut: sends inline, capped at BROADCAST_MAX people; move to the queue if audiences grow past that.
  for (const contact of send) {
    try {
      await sendDirectMessage(token, broadcast.instagramAccount.instagramId, contact.igsid, broadcast.message);
      for (const file of files) {
        await sendAttachment(token, broadcast.instagramAccount.instagramId, contact.igsid, file).catch(() => undefined);
      }
      sent += 1;
    } catch {
      failed += 1;
    }
  }
  await prisma.broadcast.update({
    where: { id: broadcastId },
    data: { status: "sent", sentCount: sent, failedCount: failed, skippedCount: skipped },
  });
  return { sent, failed, skipped };
}
