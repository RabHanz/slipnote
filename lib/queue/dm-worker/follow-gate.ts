import { prisma } from "@/lib/db/client";
import { getUserFollowStatus } from "@/lib/meta/client";
import { recordEvent } from "@/lib/spine/record";
import { formatError, LOG } from "./shared";

/**
 * Whether this person follows the account: true, false, or null when Instagram
 * cannot say. A real answer is recorded (who was checked, for which campaign,
 * what Instagram said), once per answer per hour: someone tapping "I'm
 * following" ten times is one fact.
 */
export async function checkFollow(
  campaign: { id: string; workspaceId: string; instagramAccountId: string },
  accessToken: string,
  igsid: string
): Promise<boolean | null> {
  const follows = await getUserFollowStatus(accessToken, igsid);
  if (follows === null || follows === undefined) return follows;
  const now = new Date();
  const hour = now.toISOString().slice(0, 13);
  await recordEvent({
    workspaceId: campaign.workspaceId,
    type: follows ? "follow.confirmed" : "follow.missing",
    key: `follow:${campaign.id}:${igsid}:${follows ? "yes" : "no"}:${hour}`,
    occurredAt: now,
    actor: "system",
    origin: "worker",
    instagramAccountId: campaign.instagramAccountId,
    automationId: campaign.id,
    igsid,
  });
  // Stored on the contact for lib/follow/thanks.ts: a "no" that later turns "yes" is a new follow.
  try {
    await prisma.contact.updateMany({
      where: { instagramAccountId: campaign.instagramAccountId, igsid },
      data: { followsBusiness: follows, followCheckedAt: now },
    });
  } catch (error) {
    console.log(`${LOG} Follow answer not stored:`, formatError(error));
  }
  return follows;
}
