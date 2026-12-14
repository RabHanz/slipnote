import { slipRef, withSlip } from "./links";
import { recordEvent } from "./record";

/** What a campaign needs for its links to carry a slip. */
type SlippableCampaign = {
  id: string;
  workspaceId: string;
  instagramAccountId: string;
  trackedLinks?: Array<{ slug: string }> | null;
};

/**
 * The key slips are derived with: the instance's own secret, so slips differ
 * between instances. Changing it changes every slip from then on, so it is read,
 * in this order, from settings that already never change.
 */
function slipSecret(): string {
  return process.env.ENCRYPTION_KEY ?? process.env.NEXTAUTH_SECRET ?? "slipnote";
}

/**
 * Hand one person their slip for one campaign, and return the campaign with that
 * slip on every tracked link. Every send passes through here once per recipient.
 * The issue is recorded before any link goes out, under a key that makes a
 * retried send record it only once; a campaign with no links gets no slip.
 */
export async function issueSlip<T extends SlippableCampaign>(campaign: T, igsid: string): Promise<T> {
  const { id: automationId, workspaceId, instagramAccountId, trackedLinks } = campaign;
  if (!trackedLinks?.length) return campaign;

  const slip = slipRef(slipSecret(), automationId, igsid);
  await recordEvent({
    workspaceId,
    type: "slip.issued",
    key: `slip:${automationId}:${igsid}`,
    occurredAt: new Date(),
    actor: "system",
    origin: "worker",
    instagramAccountId,
    automationId,
    igsid,
    slip,
    standalone: true,
  });
  return { ...campaign, trackedLinks: withSlip(trackedLinks, slip) };
}
