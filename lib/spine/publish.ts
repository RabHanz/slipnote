import { prisma } from "@/lib/db/client";
import { emitEvent, type OutgoingEvent } from "@/lib/outgoing-webhook";
import { publishEvent, type WebhookEvent } from "@/lib/webhooks";
import { provenanceOf, type Provenance } from "./provenance";

/**
 * Every outgoing notice leaves from here, once per new event, so the signed
 * webhooks and the per-account webhook can never report different things.
 * Both carry the same `provenance` object.
 */
const SIGNED: Record<string, WebhookEvent> = {
  // Every comment, matched or not, with its post: the top of the funnel for a downstream reader.
  "comment.received": "comment.received",
  "message.received": "message.received",
  "message.sent": "message.sent",
  "escalation.opened": "escalation.opened",
  "escalation.answered": "escalation.answered",
  "person.merged": "person.merged",
  "person.split": "person.split",
  "tool.called": "tool.called",
  "tool.held": "tool.held",
  "comment.matched": "comment.matched",
  "dm.sent": "dm.sent",
  "dm.failed": "dm.failed",
  "lead.captured": "lead.captured",
  "link.clicked": "link.opened",
  "conversion.recorded": "conversion.recorded",
  "conversion.refunded": "conversion.refunded",
};
const ACCOUNT_HOOK: Record<string, OutgoingEvent["event"]> = {
  "dm.sent": "dm_sent",
  "lead.captured": "lead_captured",
  "conversion.recorded": "conversion_recorded",
};

type Row = {
  id: string;
  type: string;
  occurredAt: Date;
  instagramAccountId: string | null;
  automationId: string | null;
  keyword: string | null;
  valueCents: number | null;
  currency: string | null;
  data: unknown;
};

/** Pure: the signed webhook's `data`. Field names older consumers read are kept; provenance is added. */
export function signedPayload(row: Row, provenance: Provenance | null): Record<string, unknown> {
  const d = (row.data ?? {}) as Record<string, unknown>;
  return {
    event_id: row.id,
    occurred_at: row.occurredAt.toISOString(),
    campaign_id: row.automationId,
    instagram_account_id: row.instagramAccountId,
    contact_id: d.contact_id ?? null,
    commenter_id: d.contact_id ?? null,
    commenter_name: d.username ?? null,
    username: d.username ?? null,
    keyword: row.keyword,
    ...(row.valueCents !== null ? { value_cents: row.valueCents, currency: row.currency ?? "USD" } : {}),
    ...d,
    provenance,
  };
}

/** Pure: the per-account webhook's body. The first seven fields are the body consumers already parse. */
export function accountHookBody(
  event: OutgoingEvent["event"],
  row: Row,
  account: { username: string },
  campaign: { name: string } | null,
  provenance: Provenance | null
): OutgoingEvent {
  const d = (row.data ?? {}) as Record<string, unknown>;
  const { contact_id, username, ...rest } = d;
  return {
    event,
    account: account.username,
    campaignId: row.automationId ?? "",
    campaignName: campaign?.name ?? "",
    contactId: typeof contact_id === "string" ? contact_id : "",
    username: typeof username === "string" ? username : null,
    data: {
      ...rest,
      ...(row.valueCents !== null ? { value_cents: row.valueCents, currency: row.currency ?? "USD" } : {}),
    },
    at: row.occurredAt.toISOString(),
    provenance,
  };
}

export async function fanOut(eventId: string): Promise<void> {
  try {
    const row = await prisma.journeyEvent.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        workspaceId: true,
        type: true,
        occurredAt: true,
        origin: true,
        instagramAccountId: true,
        automationId: true,
        keyword: true,
        valueCents: true,
        currency: true,
        data: true,
      },
    });
    // History being backfilled is not news.
    if (!row || row.origin === "backfill") return;
    const signed = SIGNED[row.type];
    const hook = ACCOUNT_HOOK[row.type];
    if (!signed && !hook) return;
    const provenance = await provenanceOf(row.id);
    if (signed) await publishEvent(row.workspaceId, signed, signedPayload(row, provenance));
    if (hook && row.instagramAccountId) {
      const [account, campaign] = await Promise.all([
        prisma.instagramAccount.findUnique({ where: { id: row.instagramAccountId }, select: { username: true, outgoingWebhookUrl: true } }),
        row.automationId ? prisma.automation.findUnique({ where: { id: row.automationId }, select: { name: true } }) : null,
      ]);
      if (account?.outgoingWebhookUrl) {
        await emitEvent(account.outgoingWebhookUrl, accountHookBody(hook, row, account, campaign, provenance), row.workspaceId);
      }
    }
  } catch (error) {
    console.log(`[spine] ${eventId} not published:`, error instanceof Error ? error.message : error);
  }
}
