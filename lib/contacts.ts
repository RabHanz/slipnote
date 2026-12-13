import { prisma } from "@/lib/db/client";

// Per-person automation state. igUserId is the connected account's Instagram
// id (webhook entry.id); igsid is the other person's Instagram-scoped id.

/** True when the owner has paused automations for this person. */
export async function isAutomationPaused(
  igUserId: string,
  igsid: string
): Promise<boolean> {
  const contact = await prisma.contact.findFirst({
    where: { igsid, instagramAccount: { instagramId: igUserId } },
    select: { automationPaused: true },
  });
  return contact?.automationPaused ?? false;
}

/**
 * Record that this person just wrote, tapped or mentioned the account.
 * Returns firstContact when we had never heard from them before.
 */
export async function recordInbound(
  igUserId: string,
  igsid: string,
  at: Date = new Date()
): Promise<{ firstContact: boolean }> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: igUserId },
    select: { id: true },
  });
  if (!account) return { firstContact: false };
  const where = {
    instagramAccountId_igsid: { instagramAccountId: account.id, igsid },
  };
  const existing = await prisma.contact.findUnique({
    where,
    select: { lastInboundAt: true },
  });
  await prisma.contact.upsert({
    where,
    create: { instagramAccountId: account.id, igsid, lastInboundAt: at },
    update: { lastInboundAt: at },
  });
  return { firstContact: !existing?.lastInboundAt };
}

/** When this person last wrote to the account, or null if never. */
export async function getLastInbound(
  igUserId: string,
  igsid: string
): Promise<Date | null> {
  const contact = await prisma.contact.findFirst({
    where: { igsid, instagramAccount: { instagramId: igUserId } },
    select: { lastInboundAt: true },
  });
  return contact?.lastInboundAt ?? null;
}

export interface AwaitingLead {
  automationId: string;
  attempts: number;
  since: Date;
}

/** The campaign this person still owes an email or phone to, if any. */
export async function getAwaitingLead(
  igUserId: string,
  igsid: string
): Promise<AwaitingLead | null> {
  const c = await prisma.contact.findFirst({
    where: { igsid, instagramAccount: { instagramId: igUserId } },
    select: {
      awaitingLeadAutomationId: true,
      awaitingLeadAttempts: true,
      awaitingLeadSince: true,
    },
  });
  if (!c?.awaitingLeadAutomationId || !c.awaitingLeadSince) return null;
  return {
    automationId: c.awaitingLeadAutomationId,
    attempts: c.awaitingLeadAttempts,
    since: c.awaitingLeadSince,
  };
}

/** Start, update (attempts) or clear (null) waiting for a lead answer. */
export async function setAwaitingLead(
  instagramAccountRowId: string,
  igsid: string,
  automationId: string | null,
  attempts = 0
): Promise<void> {
  const data = {
    awaitingLeadAutomationId: automationId,
    awaitingLeadAttempts: automationId ? attempts : 0,
    awaitingLeadSince: automationId ? new Date() : null,
  };
  await prisma.contact.upsert({
    where: {
      instagramAccountId_igsid: { instagramAccountId: instagramAccountRowId, igsid },
    },
    create: { instagramAccountId: instagramAccountRowId, igsid, ...data },
    update: data,
  });
}

/** Pause or resume automations for one person on one account (by row id). */
/**
 * Give this person's conversation to a workspace member (null: nobody).
 * Returns null when the user is not a member of the workspace.
 */
export async function assignContact(
  workspaceId: string,
  instagramAccountRowId: string,
  igsid: string,
  userId: string | null,
  username?: string | null
): Promise<{ assignedToUserId: string | null } | null> {
  if (userId) {
    const member = await prisma.workspaceMember.findFirst({ where: { workspaceId, userId }, select: { id: true } });
    if (!member) return null;
  }
  const where = { instagramAccountId_igsid: { instagramAccountId: instagramAccountRowId, igsid } };
  return prisma.contact.upsert({
    where,
    create: { instagramAccountId: instagramAccountRowId, igsid, username: username ?? null, assignedToUserId: userId },
    update: { assignedToUserId: userId },
    select: { assignedToUserId: true },
  });
}

export async function setAutomationPaused(
  instagramAccountRowId: string,
  igsid: string,
  paused: boolean,
  username?: string | null
) {
  return prisma.contact.upsert({
    where: {
      instagramAccountId_igsid: {
        instagramAccountId: instagramAccountRowId,
        igsid,
      },
    },
    create: {
      instagramAccountId: instagramAccountRowId,
      igsid,
      username: username ?? null,
      automationPaused: paused,
      pausedAt: paused ? new Date() : null,
    },
    update: {
      automationPaused: paused,
      pausedAt: paused ? new Date() : null,
      ...(username ? { username } : {}),
    },
    select: { automationPaused: true, pausedAt: true },
  });
}

/**
 * Add tags (and answers) to a person, creating the contact if a comment is
 * the first we've seen of them. Tags are kept lower-case and unique.
 */
export async function tagContact(
  instagramAccountRowId: string,
  igsid: string,
  tags: string[],
  fields?: Record<string, string>,
  removeTags: string[] = []
): Promise<void> {
  const norm = (list: string[]) => list.map((t) => t.trim().toLowerCase()).filter(Boolean);
  const clean = norm(tags);
  const drop = new Set(norm(removeTags));
  if (clean.length === 0 && drop.size === 0 && !fields) return;
  const where = { instagramAccountId_igsid: { instagramAccountId: instagramAccountRowId, igsid } };
  const existing = await prisma.contact.findUnique({ where, select: { tags: true, fields: true } });
  const nextTags = [...new Set([...(existing?.tags ?? []), ...clean])].filter((t) => !drop.has(t));
  const nextFields = { ...((existing?.fields as Record<string, string> | null) ?? {}), ...(fields ?? {}) };
  await prisma.contact.upsert({
    where,
    create: { instagramAccountId: instagramAccountRowId, igsid, tags: nextTags, fields: nextFields },
    update: { tags: nextTags, fields: nextFields },
  });
}
