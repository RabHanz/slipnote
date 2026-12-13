import { z } from "zod";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { isHosted } from "@/lib/entitlements";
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
} from "../core";
import { mintKey } from "../keys";
import { provenanceLabel } from "../provenance";
import { assertPublicUrl } from "@/lib/net/public-url";
import { WEBHOOK_EVENTS, deliver, encryptSecret, newWebhookSecret } from "@/lib/webhooks";
import { runCapability } from "../run";
import { getCapability } from "../registry";

const holdId = z.object({ hold_id: z.string().min(1) });

function managersOnly(role: Parameters<typeof canManageWorkspace>[0]) {
  if (!canManageWorkspace(role)) throw new CapabilityError("forbidden", "Only owners and admins can do this.");
}

/** https only, except plain http to this machine on a self-hosted install (local testing). */
const webhookUrl = z
  .string()
  .url()
  .refine((u) => {
    const url = new URL(u);
    if (url.protocol === "https:") return true;
    return !isHosted() && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  }, "Use an https:// URL");

export const agentCapabilities = [
  defineCapability({
    name: "holds.list",
    tool: "list_holds",
    area: "Agents",
    title: "Proposals waiting for a confirm",
    description: "Held agent actions (deletes, broadcasts, disconnects) with their exact preview. Pending ones expire after 24 hours.",
    scope: "read",
    rest: { method: "GET", path: "/holds" },
    input: z.object({ status: z.enum(["pending", "confirmed", "cancelled", "expired", "failed"]).optional() }),
    annotations: READ,
    handler: async (ctx, input) => {
      await prisma.heldAction.updateMany({
        where: { workspaceId: ctx.workspaceId, status: "pending", expiresAt: { lte: new Date() } },
        data: { status: "expired" },
      });
      const rows = await prisma.heldAction.findMany({
        where: { workspaceId: ctx.workspaceId, ...(input.status ? { status: input.status } : {}) },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      return json({ success: true, data: rows.map((r) => ({ ...r, title: getCapability(r.capability)?.title ?? r.capability })) });
    },
  }),
  defineCapability({
    name: "holds.confirm",
    tool: "confirm_hold",
    area: "Agents",
    title: "Confirm a held action",
    description: "Run a held action exactly as previewed. Only confirm after the person has seen the preview or asked for it.",
    scope: "write",
    rest: { method: "POST", path: "/holds/{hold_id}/confirm" },
    input: holdId,
    annotations: { ...WRITE, destructiveHint: true },
    handler: async (ctx, input) => {
      // Claim it atomically, so two confirms cannot both run it.
      const claimed = await prisma.heldAction.updateMany({
        where: { id: input.hold_id, workspaceId: ctx.workspaceId, status: "pending", expiresAt: { gt: new Date() } },
        data: { status: "confirmed", decidedAt: new Date() },
      });
      const hold = await prisma.heldAction.findFirst({ where: { id: input.hold_id, workspaceId: ctx.workspaceId } });
      if (!hold) throw new CapabilityError("not_found", "No hold with that id");
      if (claimed.count === 0) throw new CapabilityError("hold_not_pending", `This hold is ${hold.status === "pending" ? "expired" : hold.status}.`);
      try {
        const result = await runCapability(hold.capability, ctx, hold.input, {
          reason: hold.reason ?? "confirmed hold",
          fromHold: hold.id,
          idempotencyKey: `hold:${hold.id}`,
        });
        const body = result.kind === "raw" ? { raw: true } : result.body;
        await prisma.heldAction.update({ where: { id: hold.id }, data: { result: body as Prisma.InputJsonValue } });
        return json({ success: true, data: { hold_id: hold.id, status: "confirmed", result: body } });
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
    area: "Agents",
    title: "Cancel a held action",
    description: "Drop a held action. Nothing runs.",
    scope: "write",
    rest: { method: "POST", path: "/holds/{hold_id}/cancel" },
    input: holdId,
    annotations: UPDATE,
    handler: async (ctx, input) => {
      const done = await prisma.heldAction.updateMany({
        where: { id: input.hold_id, workspaceId: ctx.workspaceId, status: "pending" },
        data: { status: "cancelled", decidedAt: new Date() },
      });
      if (done.count === 0) throw new CapabilityError("hold_not_pending", "This hold is not pending.");
      return json({ success: true, data: { hold_id: input.hold_id, status: "cancelled" } });
    },
  }),
  defineCapability({
    name: "activity.list",
    tool: "list_agent_activity",
    area: "Agents",
    title: "What agents did",
    description: "Every write, hold, dry run and refusal by an agent in this workspace, newest first, with its reason.",
    scope: "read",
    rest: { method: "GET", path: "/activity" },
    input: z.object({ entityType: q(), entityId: q(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
    annotations: READ,
    handler: async (ctx, input) => {
      const rows = await prisma.agentAction.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          ...(input.entityType ? { entityType: input.entityType } : {}),
          ...(input.entityId ? { entityId: input.entityId } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: input.limit,
      });
      return json({ success: true, data: rows.map((r) => ({ ...r, label: provenanceLabel(r) })) });
    },
  }),

  // ---- API keys: made and revoked by a signed-in person only. ----
  defineCapability({
    name: "keys.list",
    tool: "list_api_keys",
    area: "Agents",
    title: "API keys",
    description: "The workspace's API keys and signed-in MCP clients (never the secrets).",
    scope: "read",
    rest: { method: "GET", path: "/keys" },
    input: z.object({}),
    annotations: READ,
    humanOnly: "API keys are listed in Settings → Agents by a signed-in person.",
    handler: async (ctx) => {
      const rows = await prisma.apiKey.findMany({
        where: { workspaceId: ctx.workspaceId },
        select: { id: true, name: true, kind: true, client: true, prefix: true, scopes: true, lastUsedAt: true, expiresAt: true, revokedAt: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      });
      return json({ success: true, data: rows });
    },
  }),
  defineCapability({
    name: "keys.create",
    tool: "create_api_key",
    area: "Agents",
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
    handler: async (ctx, input) => {
      managersOnly(ctx.role);
      const { secret, key } = await mintKey({ workspaceId: ctx.workspaceId, userId: ctx.userId, name: input.name, scopes: input.scopes });
      return json({ success: true, data: { id: key.id, name: key.name, scopes: key.scopes, secret } }, { status: 201 });
    },
  }),
  defineCapability({
    name: "keys.revoke",
    tool: "revoke_api_key",
    area: "Agents",
    title: "Revoke an API key",
    description: "Stop a key or a signed-in MCP client at once.",
    scope: "write",
    rest: { method: "DELETE", path: "/keys/{id}" },
    input: z.object({ id: z.string().min(1) }),
    annotations: DESTRUCTIVE,
    humanOnly: "Keys are revoked by a signed-in person in Settings → Agents.",
    handler: async (ctx, input) => {
      managersOnly(ctx.role);
      const done = await prisma.apiKey.updateMany({
        where: { id: input.id, workspaceId: ctx.workspaceId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (done.count === 0) throw new CapabilityError("not_found", "No active key with that id");
      return json({ success: true, data: { id: input.id, revoked: true } });
    },
  }),

  // ---- Webhooks ----
  defineCapability({
    name: "webhooks.list",
    tool: "list_webhooks",
    area: "Agents",
    title: "Webhook endpoints",
    description: `Endpoints Slipnote posts events to. Events: ${WEBHOOK_EVENTS.join(", ")}.`,
    scope: "read",
    rest: { method: "GET", path: "/webhooks" },
    input: z.object({}),
    annotations: READ,
    feature: "integrations",
    handler: async (ctx) => {
      const rows = await prisma.webhookEndpoint.findMany({
        where: { workspaceId: ctx.workspaceId },
        select: { id: true, url: true, events: true, description: true, active: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      });
      return json({ success: true, data: rows });
    },
  }),
  defineCapability({
    name: "webhooks.create",
    tool: "create_webhook",
    area: "Agents",
    title: "Add a webhook endpoint",
    description:
      "Subscribe an https URL to events. Each POST carries Slipnote-Signature: t=<unix>,v1=<HMAC-SHA256 of '<t>.<body>' with the secret>. The secret is shown once.",
    scope: "write",
    rest: { method: "POST", path: "/webhooks" },
    input: z.object({
      url: webhookUrl,
      events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
      description: z.string().trim().max(100).optional(),
    }),
    annotations: WRITE,
    feature: "integrations",
    entity: entityById("webhook"),
    handler: async (ctx, input) => {
      managersOnly(ctx.role);
      await assertPublicUrl(input.url).catch((e: Error) => {
        throw new CapabilityError("invalid_input", e.message);
      });
      const secret = newWebhookSecret();
      const row = await prisma.webhookEndpoint.create({
        data: { workspaceId: ctx.workspaceId, url: input.url, events: input.events, description: input.description, secret: encryptSecret(secret) },
        select: { id: true, url: true, events: true, description: true, active: true },
      });
      return json({ success: true, data: { ...row, secret } }, { status: 201 });
    },
  }),
  defineCapability({
    name: "webhooks.update",
    tool: "update_webhook",
    area: "Agents",
    title: "Change a webhook endpoint",
    description: "Change its events or description, or switch it off and on.",
    scope: "write",
    rest: { method: "PATCH", path: "/webhooks/{id}" },
    input: z.object({
      id: z.string().min(1),
      events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
      description: z.string().trim().max(100).optional(),
      active: z.boolean().optional(),
    }),
    annotations: UPDATE,
    feature: "integrations",
    entity: entityById("webhook"),
    handler: async (ctx, input) => {
      managersOnly(ctx.role);
      const { id, ...data } = input;
      const done = await prisma.webhookEndpoint.updateMany({ where: { id, workspaceId: ctx.workspaceId }, data });
      if (done.count === 0) throw new CapabilityError("not_found", "No webhook with that id");
      return json({ success: true, data: { id, ...data } });
    },
  }),
  defineCapability({
    name: "webhooks.delete",
    tool: "delete_webhook",
    area: "Agents",
    title: "Remove a webhook endpoint",
    description: "Stop sending events to this URL and drop its delivery log. Agents get a hold to confirm first.",
    scope: "write",
    rest: { method: "DELETE", path: "/webhooks/{id}" },
    input: z.object({ id: z.string().min(1) }),
    annotations: DESTRUCTIVE,
    hold: true,
    feature: "integrations",
    entity: entityById("webhook"),
    preview: async (ctx, input) => {
      const row = await prisma.webhookEndpoint.findFirst({
        where: { id: input.id, workspaceId: ctx.workspaceId },
        select: { id: true, url: true, events: true },
      });
      if (!row) throw new CapabilityError("not_found", "No webhook with that id");
      return { action: "Remove this webhook endpoint and its delivery log", webhook: row };
    },
    handler: async (ctx, input) => {
      managersOnly(ctx.role);
      const done = await prisma.webhookEndpoint.deleteMany({ where: { id: input.id, workspaceId: ctx.workspaceId } });
      if (done.count === 0) throw new CapabilityError("not_found", "No webhook with that id");
      return json({ success: true, data: { id: input.id, deleted: true } });
    },
  }),
  defineCapability({
    name: "webhooks.deliveries",
    tool: "list_webhook_deliveries",
    area: "Agents",
    title: "Webhook delivery log",
    description: "Recent deliveries for one endpoint: event, status, attempts, response code and error.",
    scope: "read",
    rest: { method: "GET", path: "/webhooks/{id}/deliveries" },
    input: z.object({ id: z.string().min(1), status: z.enum(["pending", "delivered", "failed"]).optional() }),
    annotations: READ,
    feature: "integrations",
    handler: async (ctx, input) => {
      const rows = await prisma.webhookDelivery.findMany({
        where: { endpointId: input.id, workspaceId: ctx.workspaceId, ...(input.status ? { status: input.status } : {}) },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      return json({ success: true, data: rows });
    },
  }),
  defineCapability({
    name: "webhooks.test",
    tool: "test_webhook",
    area: "Agents",
    title: "Send a test event",
    description: "Post a signed test event to the endpoint now and report what it answered.",
    scope: "write",
    rest: { method: "POST", path: "/webhooks/{id}/test" },
    input: z.object({ id: z.string().min(1) }),
    annotations: { ...WRITE, openWorldHint: true },
    feature: "integrations",
    handler: async (ctx, input) => {
      const endpoint = await prisma.webhookEndpoint.findFirst({ where: { id: input.id, workspaceId: ctx.workspaceId } });
      if (!endpoint) throw new CapabilityError("not_found", "No webhook with that id");
      const row = await prisma.webhookDelivery.create({
        data: { endpointId: endpoint.id, workspaceId: ctx.workspaceId, event: "test", payload: { test: true }, attempts: 5 },
      });
      // attempts preset to the last try: a test is never retried.
      await deliver(row.id);
      const after = await prisma.webhookDelivery.findUnique({ where: { id: row.id } });
      return json({ success: true, data: after });
    },
  }),
];
