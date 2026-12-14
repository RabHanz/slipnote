import * as z from "zod";
import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { splitAudience } from "@/lib/broadcast";
import { sendBroadcast } from "@/lib/broadcast-send";
import { prisma } from "@/lib/db/client";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { attachmentListSchema } from "@/lib/media";

/** A broadcast DMs everyone Instagram still lets the account message (optionally only one tag), now or at a set time. */
export const bodySchema = z.object({
  instagramAccountId: z.string().min(1),
  message: z.string().trim().min(1).max(1000),
  tag: z.string().trim().max(50).optional().nullable(),
  attachments: attachmentListSchema.optional().default([]),
  scheduledAt: z.string().datetime({ offset: true }).optional().nullable(),
});

/** The broadcasts screen shows this many of the latest. */
const RECENT = 20;
/** A time up to this far past counts as "now", so a time that passed while the form was filled in is sent, not refused. */
const PAST_GRACE_MS = 60_000;

/** Past broadcasts, the tags in use, and how many people each would reach now. */
export async function GET(ctx: CapabilityContext, input: Input) {
  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, input["instagramAccountId"] ?? null);
  if (!account) return json({ success: true, data: { broadcasts: [], tags: [], reachable: 0 } });

  const contacts = await prisma.contact.findMany({
    where: { instagramAccountId: account.id },
    select: { igsid: true, lastInboundAt: true, automationPaused: true, tags: true },
  });
  const reachWith = (tag: string | null) => splitAudience(contacts, tag).send.length;
  const tags = [...new Set(contacts.flatMap((contact) => contact.tags))].sort();
  const broadcasts = await prisma.broadcast.findMany({
    where: { workspaceId: ctx.workspaceId, instagramAccountId: account.id },
    orderBy: { createdAt: "desc" },
    take: RECENT,
  });
  return json({
    success: true,
    data: {
      broadcasts,
      tags: tags.map((tag) => ({ tag, reachable: reachWith(tag) })),
      reachable: reachWith(null),
      total: contacts.length,
    },
  });
}

/** Send now, or at scheduledAt, to everyone in the messaging window then (optionally only one tag). */
export async function POST(ctx: CapabilityContext, input: Input) {
  const parsed = bodySchema.safeParse(input);
  if (!parsed.success) {
    return json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  }
  const { instagramAccountId, message, attachments, tag } = parsed.data;
  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, instagramAccountId);
  if (!account) return json({ success: false, error: "Account not found" }, { status: 404 });

  const scheduledAt = parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null;
  if (scheduledAt && scheduledAt.getTime() < Date.now() - PAST_GRACE_MS) {
    return json({ success: false, error: "Pick a time in the future" }, { status: 400 });
  }

  // Stored as scheduled either way: the cron sends a future one, and a send now takes it from here.
  const broadcast = await prisma.broadcast.create({
    data: {
      workspaceId: ctx.workspaceId,
      instagramAccountId: account.id,
      message,
      attachments,
      tag: tag?.toLowerCase() || null,
      scheduledAt,
      status: "scheduled",
    },
  });
  if (scheduledAt && scheduledAt.getTime() > Date.now()) return json({ success: true, data: broadcast }, { status: 201 });

  const outcome = await sendBroadcast(broadcast.id);
  return json(
    {
      success: true,
      data: {
        ...broadcast,
        status: "sent",
        sentCount: outcome?.sent ?? 0,
        failedCount: outcome?.failed ?? 0,
        skippedCount: outcome?.skipped ?? 0,
      },
    },
    { status: 201 }
  );
}
