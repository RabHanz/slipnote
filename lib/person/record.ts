import { prisma } from "@/lib/db/client";
import { journeyOf } from "@/lib/spine/provenance";
import { identitiesOf } from "@/lib/spine/person";
import { conversationOf } from "./conversation";
import { insightsOf } from "./insights";

/**
 * The 360 view of one person (SDTS V5 9.1 step 1, "the dossier"): who they are
 * across every account and channel Slipnote sees, every touch, everything
 * remembered (closed rows too, marked closed: the owner sees all that is
 * stored), every escalation, and the insights read from them. With an account
 * id it is that account's view only.
 */
export async function findPersonId(workspaceId: string, input: { person_id?: string; username?: string; email?: string; contact_id?: string; instagramAccountId?: string }) {
  if (input.person_id) {
    const p = await prisma.person.findFirst({ where: { id: input.person_id, workspaceId }, select: { id: true, mergedIntoId: true } });
    return p ? (p.mergedIntoId ?? p.id) : null;
  }
  const ids = identitiesOf({ username: input.username, email: input.email, igsid: input.contact_id, instagramAccountId: input.instagramAccountId });
  if (ids.length === 0) return null;
  const held = await prisma.personIdentity.findFirst({ where: { workspaceId, OR: ids.map((i) => ({ kind: i.kind, value: i.value })) }, select: { personId: true } });
  return held?.personId ?? null;
}

export async function personView(workspaceId: string, personId: string, instagramAccountId?: string | null) {
  const scope = instagramAccountId ? { instagramAccountId } : {};
  const [journey, memory, escalations, merges] = await Promise.all([
    journeyOf(workspaceId, personId, 500),
    prisma.memoryRow.findMany({ where: { workspaceId, personId, ...scope }, orderBy: { recordedAt: "desc" }, take: 200 }),
    prisma.escalation.findMany({ where: { workspaceId, personId, ...scope }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.journeyEvent.findMany({ where: { workspaceId, personId, type: { in: ["person.merged", "person.split"] } }, select: { id: true, type: true, occurredAt: true, data: true } }),
  ]);
  const events = journey.events.filter((e) => !instagramAccountId || e.instagramAccountId === instagramAccountId);
  const accountIds = [...new Set(journey.events.map((e) => e.instagramAccountId).filter((x): x is string => Boolean(x)))];
  const campaignIds = [...new Set(events.map((e) => e.automationId).filter((x): x is string => Boolean(x)))];
  const [accounts, campaigns] = await Promise.all([
    prisma.instagramAccount.findMany({ where: { workspaceId, id: { in: accountIds } }, select: { id: true, username: true } }),
    prisma.automation.findMany({ where: { workspaceId, id: { in: campaignIds } }, select: { id: true, name: true } }),
  ]);
  const commentIds = events.filter((e) => e.type === "comment.received").map((e) => String((e.data as { comment_id?: string } | null)?.comment_id ?? ""));
  const replies = await prisma.smartReply.findMany({
    where: { workspaceId, commentId: { in: commentIds } },
    orderBy: { createdAt: "asc" },
    select: { commentId: true, publicReply: true, status: true, note: true, evidence: true },
  });
  const username = journey.identities.find((i) => i.kind === "username")?.value ?? null;
  const now = Date.now();
  const live = memory.filter((m) => !m.validTo && m.hold === "none" && (!m.expiresAt || m.expiresAt.getTime() > now));
  const insights = insightsOf({
    username,
    events,
    memory: live,
    escalations,
    campaignNames: Object.fromEntries(campaigns.map((c) => [c.id, c.name])),
  });
  return {
    person_id: personId,
    username,
    identities: journey.identities,
    accounts: accounts.map((a) => ({ id: a.id, username: a.username })),
    insights,
    memory: memory.map((m) => ({
      ...m,
      state: m.validTo ? (m.closedBy ?? "closed") : m.hold !== "none" ? `held: ${m.hold}` : m.expiresAt && m.expiresAt.getTime() <= now ? "expired" : "live",
    })),
    escalations,
    // Every touch in order, with why each of our replies says what it says.
    conversation: conversationOf({ events, replies, memory, accounts: Object.fromEntries(accounts.map((a) => [a.id, a.username])) }),
    identity_trail: merges,
    events,
  };
}
