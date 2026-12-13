import { slipRef, withSlip } from "./links";
import { recordEvent } from "./record";

/** The key the slip is derived with. Changing it changes every slip, so it follows the instance's own secret. */
function slipSecret(): string {
  return process.env.ENCRYPTION_KEY ?? process.env.NEXTAUTH_SECRET ?? "slipnote";
}

/**
 * Give this person their slip for this campaign and put it on the campaign's
 * links. Called once per recipient, at the one place every send passes through.
 */
export async function issueSlip<
  T extends { id: string; workspaceId: string; instagramAccountId: string; trackedLinks?: Array<{ slug: string }> | null },
>(automation: T, igsid: string): Promise<T> {
  if (!automation.trackedLinks?.length) return automation;
  const slip = slipRef(slipSecret(), automation.id, igsid);
  await recordEvent({
    workspaceId: automation.workspaceId,
    type: "slip.issued",
    key: `slip:${automation.id}:${igsid}`,
    occurredAt: new Date(),
    actor: "system",
    origin: "worker",
    instagramAccountId: automation.instagramAccountId,
    automationId: automation.id,
    igsid,
    slip,
    standalone: true,
  });
  return { ...automation, trackedLinks: withSlip(automation.trackedLinks, slip) };
}
