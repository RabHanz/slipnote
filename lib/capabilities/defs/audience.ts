import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { splitAudience } from "@/lib/broadcast";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { CapabilityError, READ, SEND, WRITE, defineCapability, entityById, json, q } from "../core";
import * as broadcasts from "../handlers/broadcasts";
import * as contactsExport from "../handlers/contacts-export";
import * as leads from "../handlers/leads";
import * as logs from "../handlers/logs";
import * as media from "../handlers/media";
import { provenanceFor } from "../provenance";

const accountId = q().describe("Instagram account id from list_accounts; the first account when left out");

export const audienceCapabilities = [
  defineCapability({
    name: "contacts.list",
    tool: "list_contacts",
    area: "People",
    title: "Find people",
    description:
      "People who wrote to or were answered by your accounts. Filter by username text (q), tag, or only those whose 24-hour window is open now.",
    scope: "read",
    rest: { method: "GET", path: "/contacts" },
    input: z.object({
      q: q(),
      tag: q(),
      instagramAccountId: q(),
      window_open: z.enum(["true", "false"]).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
    }),
    annotations: READ,
    handler: async (ctx, input) => {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const rows = await prisma.contact.findMany({
        where: {
          instagramAccount: { workspaceId: ctx.workspaceId },
          ...(input.instagramAccountId ? { instagramAccountId: input.instagramAccountId } : {}),
          ...(input.tag ? { tags: { has: input.tag.toLowerCase() } } : {}),
          ...(input.q ? { username: { contains: input.q.replace(/^@/, ""), mode: "insensitive" as const } } : {}),
          ...(input.window_open === "true" ? { lastInboundAt: { gte: since } } : {}),
        },
        select: {
          id: true,
          igsid: true,
          username: true,
          tags: true,
          fields: true,
          automationPaused: true,
          assignedToUserId: true,
          lastInboundAt: true,
          instagramAccountId: true,
        },
        orderBy: { updatedAt: "desc" },
        take: input.limit,
      });
      return json({
        success: true,
        data: rows.map((r) => ({ ...r, windowOpen: Boolean(r.lastInboundAt && r.lastInboundAt >= since) })),
      });
    },
  }),
  defineCapability({
    name: "contacts.export",
    tool: "export_contacts",
    area: "People",
    title: "Export people as CSV",
    description: "Everyone as CSV, optionally one tag. The igsid column is what Meta Ads Manager takes for a custom audience.",
    scope: "read",
    rest: { method: "GET", path: "/contacts/export" },
    input: z.object({ tag: q() }),
    annotations: READ,
    handler: contactsExport.GET,
  }),
  defineCapability({
    name: "leads.list",
    tool: "list_leads",
    area: "People",
    title: "List captured emails and phones",
    description: "Emails and phone numbers people sent in DMs, with the campaign that asked. format=csv returns CSV.",
    scope: "read",
    rest: { method: "GET", path: "/leads" },
    input: z.object({ instagramAccountId: accountId, format: z.enum(["json", "csv"]).optional() }),
    annotations: READ,
    handler: leads.GET,
  }),
  defineCapability({
    name: "logs.list",
    tool: "list_logs",
    area: "Activity",
    title: "Message log",
    description: "Every comment that matched and what happened to its DM. Filter by status (SENT, FAILED, PENDING…), account, or text (q) in the name, comment or keyword.",
    scope: "read",
    rest: { method: "GET", path: "/logs" },
    input: z.object({ instagramAccountId: q(), status: q(), page: q(), limit: q(), q: q() }),
    annotations: READ,
    handler: logs.GET,
  }),
  defineCapability({
    name: "broadcasts.list",
    tool: "list_broadcasts",
    area: "Broadcasts",
    title: "List broadcasts",
    description: "Past and scheduled broadcasts, the tags in use, and how many people each would reach right now.",
    scope: "read",
    rest: { method: "GET", path: "/broadcasts" },
    input: z.object({ instagramAccountId: accountId }),
    annotations: READ,
    handler: async (ctx, input) => {
      const result = await broadcasts.GET(ctx, input);
      if (result.kind !== "json" || result.status !== 200) return result;
      const body = result.body as { data: { broadcasts: Array<{ id: string }> } };
      const labels = await provenanceFor(ctx.workspaceId, "broadcast", body.data.broadcasts.map((b) => b.id));
      return json({
        ...body,
        data: { ...body.data, broadcasts: body.data.broadcasts.map((b) => ({ ...b, provenance: labels.get(b.id) ?? null })) },
      });
    },
  }),
  defineCapability({
    name: "broadcasts.send",
    tool: "send_broadcast",
    area: "Broadcasts",
    title: "Send a broadcast",
    description:
      "Message everyone whose 24-hour window is open (optionally one tag), now or at scheduledAt. Agents get a hold with the exact audience count, and must pass an idempotency_key.",
    scope: "send",
    rest: { method: "POST", path: "/broadcasts" },
    input: broadcasts.bodySchema,
    annotations: SEND,
    hold: true,
    sideEffect: true,
    entity: entityById("broadcast"),
    preview: async (ctx, input) => {
      const account = await getWorkspaceInstagramAccount(ctx.workspaceId, input.instagramAccountId);
      if (!account) throw new CapabilityError("not_found", "Account not found");
      const contacts = await prisma.contact.findMany({
        where: { instagramAccountId: account.id },
        select: { igsid: true, lastInboundAt: true, automationPaused: true, tags: true },
      });
      const split = splitAudience(contacts, input.tag?.toLowerCase() || null);
      return {
        action: input.scheduledAt ? `Schedule a broadcast for ${input.scheduledAt}` : "Send a broadcast now",
        account: account.username,
        message: input.message,
        attachments: input.attachments,
        tag: input.tag || null,
        recipients_now: split.send.length,
        skipped_outside_window_or_paused: contacts.length - split.send.length,
      };
    },
    handler: broadcasts.POST,
  }),
  defineCapability({
    name: "media.upload",
    tool: "upload_media",
    area: "Campaigns",
    title: "Upload a file",
    description: "Store an image or PDF to attach to a DM. Agents send filename and content_base64; the reply is the attachment to put in a campaign.",
    scope: "write",
    rest: { method: "POST", path: "/media" },
    input: z.object({
      file: z.any().optional().describe("Multipart upload from the app"),
      filename: z.string().min(1).max(200).optional(),
      content_base64: z.string().max(14_000_000).optional(),
    }),
    annotations: WRITE,
    handler: media.POST,
  }),
];
