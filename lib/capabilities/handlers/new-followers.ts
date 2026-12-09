/**
 * New followers from an outside, unofficial collector: a to-do list for a
 * welcome sent BY HAND. Slipnote never DMs these people itself: the official
 * API cannot message someone who has not written first, and Slipnote never logs
 * in to Instagram as the owner.
 *
 * Every call refuses unless the account's unofficialFollowerFeedEnabled switch is
 * on, and only the owner can turn it on (handlers/account.ts). Why it is off by
 * default: docs/research/slipnote-gap-register-2026-12-09.md, part 1, methods 5-7.
 */

import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { json, type CapabilityContext } from "../core";

const username = z
  .string()
  .trim()
  .transform((u) => u.replace(/^@/, "").toLowerCase())
  .pipe(z.string().regex(/^[a-z0-9._]{1,30}$/, "Not an Instagram username"));

export const addSchema = z.object({
  id: z.string().min(1),
  usernames: z.array(username).min(1).max(500),
  source: z.string().trim().min(1).max(60),
});
export const markSchema = z.object({
  id: z.string().min(1),
  username,
  status: z.enum(["SENT", "SKIPPED", "QUEUED"]),
});

const OFF = "The unofficial follower feed is off for this account. Only the owner can switch it on, in Settings.";

async function feedAccount(workspaceId: string, id: string) {
  const owned = await getWorkspaceInstagramAccount(workspaceId, id);
  if (!owned || owned.id !== id) return null;
  return prisma.instagramAccount.findUnique({
    where: { id },
    select: { id: true, unofficialFollowerFeedEnabled: true },
  });
}

export async function GET(ctx: CapabilityContext, input: { id: string }) {
  const account = await feedAccount(ctx.workspaceId, input.id);
  if (!account) return json({ success: false, error: "Not found" }, { status: 404 });
  const rows = await prisma.newFollower.findMany({
    where: { instagramAccountId: account.id, status: "QUEUED" },
    orderBy: { detectedAt: "asc" },
    take: 200,
    select: { username: true, detectedAt: true, source: true, status: true },
  });
  return json({ success: true, data: { enabled: account.unofficialFollowerFeedEnabled, queued: rows } });
}

export async function POST(ctx: CapabilityContext, input: z.input<typeof addSchema>) {
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) {
    return json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  }
  const account = await feedAccount(ctx.workspaceId, parsed.data.id);
  if (!account) return json({ success: false, error: "Not found" }, { status: 404 });
  if (!account.unofficialFollowerFeedEnabled) return json({ success: false, error: OFF }, { status: 409 });

  const unique = [...new Set(parsed.data.usernames)];
  const { count } = await prisma.newFollower.createMany({
    data: unique.map((u) => ({ instagramAccountId: account.id, username: u, source: parsed.data.source })),
    skipDuplicates: true,
  });
  return json({ success: true, data: { received: unique.length, added: count, alreadyKnown: unique.length - count } });
}

export async function PATCH(ctx: CapabilityContext, input: z.input<typeof markSchema>) {
  const parsed = markSchema.safeParse(input);
  if (!parsed.success) {
    return json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  }
  const account = await feedAccount(ctx.workspaceId, parsed.data.id);
  if (!account) return json({ success: false, error: "Not found" }, { status: 404 });
  if (!account.unofficialFollowerFeedEnabled) return json({ success: false, error: OFF }, { status: 409 });
  const { count } = await prisma.newFollower.updateMany({
    where: { instagramAccountId: account.id, username: parsed.data.username },
    data: { status: parsed.data.status, handledAt: parsed.data.status === "QUEUED" ? null : new Date() },
  });
  if (count === 0) return json({ success: false, error: "Not in the list" }, { status: 404 });
  return json({ success: true });
}
