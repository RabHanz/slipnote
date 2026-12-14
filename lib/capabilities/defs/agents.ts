import * as z from "zod";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { isHosted } from "@/lib/entitlements";
import { assertPublicUrl } from "@/lib/net/public-url";
import { WEBHOOK_EVENTS, deliver, encryptSecret, newWebhookSecret } from "@/lib/webhooks";
import { canManageWorkspace } from "@/lib/workspace-access";
import {
  CapabilityError,
  DESTRUCTIVE,
  READ,
  SCOPES,
  UPDATE,
  WRITE,
  defineCapability,
  entityById,
  json,
  q,
  type CapabilityContext,
} from "../core";
import { mintKey } from "../keys";
import { provenanceLabel } from "../provenance";
import { getCapability } from "../registry";
import { runCapability } from "../run";

/**
 * The capabilities for working with agents themselves: the holds they leave
 * for a person to confirm, the log of what they did, the API keys they use,
 * and the webhooks that tell other systems what happened.
 */

const AREA = "Agents";
/** Lists show the newest 50. */
const PAGE = 50;

const byId = z.object({ id: z.string().min(1) });
const byHoldId = z.object({ hold_id: z.string().min(1) });

/** Keys, and changes to webhooks, are for owners and admins. */
function requireManager(ctx: CapabilityContext): void {
  if (!canManageWorkspace(ctx.role)) throw new CapabilityError("forbidden", "Only owners and admins can do this.");
}

// ---- Holds: an agent's destructive or outward action waits here for a person. ----

const holdCapabilities = [
  defineCapability({
    name: "holds.list",
    tool: "list_holds",
    area: AREA,
    title: "Proposals waiting for a confirm",
    description: "Held agent actions (deletes, broadcasts, disconnects) with their exact preview. Pending ones expire after 24 hours.",
    scope: "read",
    rest: { method: "GET", path: "/holds" },
    input: z.object({ status: z.enum(["pending", "confirmed", "cancelled", "expired", "failed"]).optional() }),
    annotations: READ,
    handler: async (ctx, { status }) => {
      // Expire on read, so the list never shows a pending hold that can no longer be confirmed.
      await prisma.heldAction.updateMany({
        where: { workspaceId: ctx.workspaceId, status: "pending", expiresAt: { lte: new Date() } },
        data: { status: "expired" },
      });
      const holds = await prisma.heldAction.findMany({
        where: { workspaceId: ctx.workspaceId, ...(status ? { status } : {}) },
        orderBy: { createdAt: "desc" },
        take: PAGE,
      });
      const titled = holds.map((hold) => ({ ...hold, title: getCapability(hold.capability)?.title ?? hold.capability }));
      return json({ success: true, data: titled });
    },
  }),
  defineCapability({
    name: "holds.confirm",
    tool: "confirm_hold",
    area: AREA,
    title: "Confirm a held action",
    description: "Run a held action exactly as previewed. Only confirm after the person has seen the preview or asked for it.",
    scope: "write",
    rest: { method: "POST", path: "/holds/{hold_id}/confirm" },
    input: byHoldId,
    annotations: { ...WRITE, destructiveHint: true },
    handler: async (ctx, { hold_id }) => {
      const now = new Date();
      // One update both checks and claims the hold, so two confirms can never both run it.
      const claim = await prisma.heldAction.updateMany({
        where: { id: hold_id, workspaceId: ctx.workspaceId, status: "pending", expiresAt: { gt: now } },
        data: { status: "confirmed", decidedAt: now },
      });
      const hold = await prisma.heldAction.findFirst({ where: { id: hold_id, workspaceId: ctx.workspaceId } });
      if (!hold) throw new CapabilityError("not_found", "No hold with that id");
      if (claim.count === 0) {
        // Still "pending" here means it ran out of time.
        throw new CapabilityError("hold_not_pending", `This hold is ${hold.status === "pending" ? "expired" : hold.status}.`);
      }

      try {
        const run = await runCapability(hold.capability, ctx, hold.input, {
          reason: hold.reason ?? "confirmed hold",
          fromHold: hold.id,
          idempotencyKey: `hold:${hold.id}`,
        });
        const result = run.kind === "raw" ? { raw: true } : run.body;
        await prisma.heldAction.update({ where: { id: hold.id }, data: { result: result as Prisma.InputJsonValue } });
        return json({ success: true, data: { hold_id: hold.id, status: "confirmed", result } });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await prisma.heldAction.update({ where: { id: hold.id }, data: { status: "failed", result: { error: message } } });
        throw error;
      }
    },
  }),
  defineCapability({
    name: "holds.cancel",
    tool: "cancel_hold",
    area: AREA,
    title: "Cancel a held action",
    description: "Drop a held action. Nothing runs.",
    scope: "write",
    rest: { method: "POST", path: "/holds/{hold_id}/cancel" },
    input: byHoldId,
    annotations: UPDATE,
    handler: async (ctx, { hold_id }) => {
      const cancelled = await prisma.heldAction.updateMany({
        where: { id: hold_id, workspaceId: ctx.workspaceId, status: "pending" },
        data: { status: "cancelled", decidedAt: new Date() },
      });
      if (cancelled.count === 0) throw new CapabilityError("hold_not_pending", "This hold is not pending.");
      return json({ success: true, data: { hold_id, status: "cancelled" } });
    },
  }),
];

// ---- The agent log ----

const activityCapability = defineCapability({
  name: "activity.list",
  tool: "list_agent_activity",
  area: AREA,
  title: "What agents did",
  description: "Every write, hold, dry run and refusal by an agent in this workspace, newest first, with its reason.",
  scope: "read",
  rest: { method: "GET", path: "/activity" },
  input: z.object({ entityType: q(), entityId: q(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  annotations: READ,
  handler: async (ctx, { entityType, entityId, limit }) => {
    const actions = await prisma.agentAction.findMany({
      where: { workspaceId: ctx.workspaceId, ...(entityType ? { entityType } : {}), ...(entityId ? { entityId } : {}) },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return json({ success: true, data: actions.map((action) => ({ ...action, label: provenanceLabel(action) })) });
  },
});

// ---- API keys: listed, made and revoked by a signed-in person only, so no agent can grant itself access. ----

const keyCapabilities = [
  defineCapability({
    name: "keys.list",
    tool: "list_api_keys",
    area: AREA,
    title: "API keys",
    description: "The workspace's API keys and signed-in MCP clients (never the secrets).",
    scope: "read",
    rest: { method: "GET", path: "/keys" },
    input: z.object({}),
    annotations: READ,
    humanOnly: "API keys are listed in Settings → Agents by a signed-in person.",
    handler: async (ctx) => {
      const keys = await prisma.apiKey.findMany({
        where: { workspaceId: ctx.workspaceId },
        select: {
          id: true,
          name: true,
          kind: true,
          client: true,
          prefix: true,
          scopes: true,
          lastUsedAt: true,
          expiresAt: true,
          revokedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
      });
      return json({ success: true, data: keys });
    },
  }),
  defineCapability({
    name: "keys.create",
    tool: "create_api_key",
    area: AREA,
    title: "Make an API key",
    description: "A key for one agent with the scopes it needs. The secret is shown once.",
    scope: "write",
    rest: { method: "POST", path: "/keys" },
    input: z.object({
      name: z.string().trim().min(1).max(40).describe("The agent's name, shown beside what it changes"),
      scopes: z.array(z.enum(SCOPES as [string, ...string[]])).min(1),
    }),
    annotations: WRITE,
    humanOnly: "Keys are made by a signed-in person in Settings → Agents, so an agent can never mint itself more access.",
    handler: async (ctx, { name, scopes }) => {
      requireManager(ctx);
      const { secret, key } = await mintKey({ workspaceId: ctx.workspaceId, userId: ctx.userId, name, scopes });
      return json({ success: true, data: { id: key.id, name: key.name, scopes: key.scopes, secret } }, { status: 201 });
    },
  }),
  defineCapability({
    name: "keys.revoke",
    tool: "revoke_api_key",
    area: AREA,
    title: "Revoke an API key",
    description: "Stop a key or a signed-in MCP client at once.",
    scope: "write",
    rest: { method: "DELETE", path: "/keys/{id}" },
    input: byId,
    annotations: DESTRUCTIVE,
    humanOnly: "Keys are revoked by a signed-in person in Settings → Agents.",
    handler: async (ctx, { id }) => {
      requireManager(ctx);
      const revoked = await prisma.apiKey.updateMany({
        where: { id, workspaceId: ctx.workspaceId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count === 0) throw new CapabilityError("not_found", "No active key with that id");
      return json({ success: true, data: { id, revoked: true } });
    },
  }),
];

// ---- Webhooks: on the plans with integrations. ----

/** https only, except plain http to this machine on a self-hosted install (for local testing). */
const webhookUrl = z
  .string()
  .url()
  .refine((value) => {
    const { protocol, hostname } = new URL(value);
    if (protocol === "https:") return true;
    return protocol === "http:" && !isHosted() && (hostname === "localhost" || hostname === "127.0.0.1");
  }, "Use an https:// URL");
const webhookEvents = z.array(z.enum(WEBHOOK_EVENTS)).min(1);
const webhookDescription = z.string().trim().max(100).optional();

const noWebhook = () => new CapabilityError("not_found", "No webhook with that id");

const webhookCapabilities = [
  defineCapability({
    name: "webhooks.list",
    tool: "list_webhooks",
    area: AREA,
    title: "Webhook endpoints",
    description: `Endpoints Slipnote posts events to. Events: ${WEBHOOK_EVENTS.join(", ")}.`,
    scope: "read",
    rest: { method: "GET", path: "/webhooks" },
    input: z.object({}),
    annotations: READ,
    feature: "integrations",
    handler: async (ctx) => {
      const endpoints = await prisma.webhookEndpoint.findMany({
        where: { workspaceId: ctx.workspaceId },
        select: { id: true, url: true, events: true, description: true, active: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      });
      return json({ success: true, data: endpoints });
    },
  }),
  defineCapability({
    name: "webhooks.create",
    tool: "create_webhook",
    area: AREA,
    title: "Add a webhook endpoint",
    description:
      "Subscribe an https URL to events. Each POST carries Slipnote-Signature: t=<unix>,v1=<HMAC-SHA256 of '<t>.<body>' with the secret>. The secret is shown once.",
    scope: "write",
    rest: { method: "POST", path: "/webhooks" },
    input: z.object({ url: webhookUrl, events: webhookEvents, description: webhookDescription }),
    annotations: WRITE,
    feature: "integrations",
    entity: entityById("webhook"),
    handler: async (ctx, { url, events, description }) => {
      requireManager(ctx);
      // The schema checks the URL's form; this checks where it really points (no private or metadata addresses).
      await assertPublicUrl(url).catch((error: Error) => {
        throw new CapabilityError("invalid_input", error.message);
      });
      const secret = newWebhookSecret();
      const endpoint = await prisma.webhookEndpoint.create({
        data: { workspaceId: ctx.workspaceId, url, events, description, secret: encryptSecret(secret) },
        select: { id: true, url: true, events: true, description: true, active: true },
      });
      return json({ success: true, data: { ...endpoint, secret } }, { status: 201 });
    },
  }),
  defineCapability({
    name: "webhooks.update",
    tool: "update_webhook",
    area: AREA,
    title: "Change a webhook endpoint",
    description: "Change its events or description, or switch it off and on.",
    scope: "write",
    rest: { method: "PATCH", path: "/webhooks/{id}" },
    input: byId.extend({ events: webhookEvents.optional(), description: webhookDescription, active: z.boolean().optional() }),
    annotations: UPDATE,
    feature: "integrations",
    entity: entityById("webhook"),
    handler: async (ctx, { id, ...changes }) => {
      requireManager(ctx);
      const updated = await prisma.webhookEndpoint.updateMany({ where: { id, workspaceId: ctx.workspaceId }, data: changes });
      if (updated.count === 0) throw noWebhook();
      return json({ success: true, data: { id, ...changes } });
    },
  }),
  defineCapability({
    name: "webhooks.delete",
    tool: "delete_webhook",
    area: AREA,
    title: "Remove a webhook endpoint",
    description: "Stop sending events to this URL and drop its delivery log. Agents get a hold to confirm first.",
    scope: "write",
    rest: { method: "DELETE", path: "/webhooks/{id}" },
    input: byId,
    annotations: DESTRUCTIVE,
    hold: true,
    feature: "integrations",
    entity: entityById("webhook"),
    preview: async (ctx, { id }) => {
      const webhook = await prisma.webhookEndpoint.findFirst({
        where: { id, workspaceId: ctx.workspaceId },
        select: { id: true, url: true, events: true },
      });
      if (!webhook) throw noWebhook();
      return { action: "Remove this webhook endpoint and its delivery log", webhook };
    },
    handler: async (ctx, { id }) => {
      requireManager(ctx);
      const removed = await prisma.webhookEndpoint.deleteMany({ where: { id, workspaceId: ctx.workspaceId } });
      if (removed.count === 0) throw noWebhook();
      return json({ success: true, data: { id, deleted: true } });
    },
  }),
  defineCapability({
    name: "webhooks.deliveries",
    tool: "list_webhook_deliveries",
    area: AREA,
    title: "Webhook delivery log",
    description: "Recent deliveries for one endpoint: event, status, attempts, response code and error.",
    scope: "read",
    rest: { method: "GET", path: "/webhooks/{id}/deliveries" },
    input: byId.extend({ status: z.enum(["pending", "delivered", "failed"]).optional() }),
    annotations: READ,
    feature: "integrations",
    handler: async (ctx, { id, status }) => {
      const deliveries = await prisma.webhookDelivery.findMany({
        where: { endpointId: id, workspaceId: ctx.workspaceId, ...(status ? { status } : {}) },
        orderBy: { createdAt: "desc" },
        take: PAGE,
      });
      return json({ success: true, data: deliveries });
    },
  }),
  defineCapability({
    name: "webhooks.test",
    tool: "test_webhook",
    area: AREA,
    title: "Send a test event",
    description: "Post a signed test event to the endpoint now and report what it answered.",
    scope: "write",
    rest: { method: "POST", path: "/webhooks/{id}/test" },
    input: byId,
    annotations: { ...WRITE, openWorldHint: true },
    feature: "integrations",
    handler: async (ctx, { id }) => {
      const endpoint = await prisma.webhookEndpoint.findFirst({ where: { id, workspaceId: ctx.workspaceId } });
      if (!endpoint) throw noWebhook();
      // Created as if on its last try, so a failed test is never retried.
      const delivery = await prisma.webhookDelivery.create({
        data: { endpointId: endpoint.id, workspaceId: ctx.workspaceId, event: "test", payload: { test: true }, attempts: 5 },
      });
      await deliver(delivery.id);
      return json({ success: true, data: await prisma.webhookDelivery.findUnique({ where: { id: delivery.id } }) });
    },
  }),
];

export const agentCapabilities = [...holdCapabilities, activityCapability, ...keyCapabilities, ...webhookCapabilities];
