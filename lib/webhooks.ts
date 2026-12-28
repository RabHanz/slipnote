import { createHmac, randomBytes } from "node:crypto";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { workspaceHas } from "@/lib/entitlements";
import { decryptToken, encryptToken } from "@/lib/meta/oauth";
import { postToPublicUrl } from "@/lib/net/public-url";

/**
 * Signed webhooks so agents can react without polling. Each delivery is a row:
 * tried once at once, then retried with backoff by the agent-housekeeping cron,
 * and readable as a delivery log (list_webhook_deliveries).
 */
export const WEBHOOK_EVENTS = [
  "comment.received",
  "comment.matched",
  "dm.sent",
  "dm.failed",
  "lead.captured",
  "link.opened",
  "conversion.recorded",
  "conversion.refunded",
  // The person record (docs/SDTS-COMPATIBILITY.md): the words both ways, the owner's escalations, memory rows, identity.
  "message.received",
  "message.sent",
  "escalation.opened",
  "escalation.answered",
  "memory.written",
  "memory.updated",
  "person.merged",
  "person.split",
  // What an account knows and may use (docs/SDTS-COMPATIBILITY.md, knowledge, skills and tools).
  "tool.called",
  "tool.held",
  "knowledge.changed",
  "skill.changed",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** Backoff after each failed attempt; after the last one the delivery is marked failed. */
const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 8 * 3600_000];
export const MAX_ATTEMPTS = BACKOFF_MS.length + 1;

export function newWebhookSecret() {
  return `whsec_${randomBytes(24).toString("base64url")}`;
}

export function encryptSecret(secret: string) {
  return encryptToken(secret);
}

/** Header value `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, as Stripe does it. */
export function signPayload(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${v1}`;
}

export async function deliver(deliveryId: string): Promise<boolean> {
  const d = await prisma.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { endpoint: true } });
  if (!d || d.status !== "pending") return false;
  const body = JSON.stringify({ id: d.id, type: d.event, created_at: d.createdAt.toISOString(), data: d.payload });
  let code: number | null = null;
  let error: string | null = null;
  try {
    const res = await postToPublicUrl(
      d.endpoint.url,
      {
        "Content-Type": "application/json",
        "User-Agent": "Slipnote-Webhook/2",
        "Slipnote-Event": d.event,
        "Slipnote-Delivery": d.id,
        "Slipnote-Signature": signPayload(decryptToken(d.endpoint.secret), body),
      },
      body
    );
    code = res.status;
    if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const attempts = d.attempts + 1;
  const ok = error === null;
  await prisma.webhookDelivery.update({
    where: { id: d.id },
    data: {
      attempts,
      responseCode: code,
      error,
      status: ok ? "delivered" : attempts >= MAX_ATTEMPTS ? "failed" : "pending",
      deliveredAt: ok ? new Date() : null,
      nextAttemptAt: ok || attempts >= MAX_ATTEMPTS ? null : new Date(Date.now() + BACKOFF_MS[attempts - 1]),
    },
  });
  return ok;
}

/**
 * Queue one event for every active endpoint that wants it and try each once.
 * Never throws: an event is a side note to the real work (a DM, a click).
 */
export async function publishEvent(workspaceId: string, event: WebhookEvent, data: Record<string, unknown>) {
  try {
    const endpoints = await prisma.webhookEndpoint.findMany({
      where: { workspaceId, active: true, events: { has: event } },
      select: { id: true },
    });
    if (endpoints.length === 0 || !(await workspaceHas(workspaceId, "integrations"))) return;
    const rows = await Promise.all(
      endpoints.map((e) =>
        prisma.webhookDelivery.create({
          data: { endpointId: e.id, workspaceId, event, payload: data as Prisma.InputJsonValue, nextAttemptAt: new Date() },
          select: { id: true },
        })
      )
    );
    await Promise.all(rows.map((r) => deliver(r.id)));
  } catch (error) {
    console.log(`[webhooks] ${event} not queued:`, error instanceof Error ? error.message : error);
  }
}

/** Retry what is due. Called by the agent-housekeeping cron. */
export async function retryDueDeliveries(limit = 50) {
  const due = await prisma.webhookDelivery.findMany({
    where: { status: "pending", nextAttemptAt: { lte: new Date() } },
    select: { id: true },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
  });
  let delivered = 0;
  for (const d of due) if (await deliver(d.id)) delivered++;
  return { tried: due.length, delivered };
}
