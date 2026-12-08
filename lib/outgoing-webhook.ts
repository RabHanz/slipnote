import { workspaceHas } from "@/lib/entitlements";
import { postToPublicUrl } from "@/lib/net/public-url";

/**
 * Tell the owner's own systems what happened (Zapier, Make, n8n, a Google
 * Sheets Apps Script): one JSON POST per event to the account's webhook URL.
 * Best effort with a short timeout; a slow or broken endpoint never holds up a DM.
 */
export type OutgoingEvent = {
  event: "dm_sent" | "lead_captured" | "conversion_recorded" | "dm_feedback" | "dm_escalation";
  account: string;
  campaignId: string;
  campaignName: string;
  contactId: string;
  username?: string | null;
  data?: Record<string, unknown>;
  /** When it happened; now, if the caller does not know better. */
  at?: string;
  /** The chain behind the event (lib/spine/provenance.ts). Absent on dm_feedback and dm_escalation. */
  provenance?: unknown;
};

export async function emitEvent(
  url: string | null | undefined,
  event: OutgoingEvent,
  workspaceId: string
): Promise<void> {
  if (!url || !(await workspaceHas(workspaceId, "integrations"))) return;
  try {
    await postToPublicUrl(
      url,
      { "Content-Type": "application/json", "User-Agent": "Slipnote-Webhook/1" },
      JSON.stringify({ ...event, at: event.at ?? new Date().toISOString() })
    );
  } catch (error) {
    console.log(`[webhook] ${event.event} not delivered:`, error instanceof Error ? error.message : error);
  }
}
