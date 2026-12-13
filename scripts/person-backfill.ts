/**
 * Put the words of past DMs on the person record. Before 13 Dec 2026 a
 * message.received event kept no text, and the model's answers were not
 * events at all; both are in the DM decision log (OperationalEvent "DM ...").
 * This adds the inbound words to the matching message.received event (only
 * where it has none) and writes each answer that went out as a message.sent
 * event marked backfill (never sent to a webhook). Safe to run again.
 *
 *   npx tsx scripts/person-backfill.ts          # write
 *   npx tsx scripts/person-backfill.ts --dry    # count only
 */
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { recordEvent } from "@/lib/spine/record";
import { accountPrincipal, modelChain } from "@/lib/person/actor";

const dry = process.argv.includes("--dry");

async function main() {
  const counts = { decisions: 0, textAdded: 0, answers: 0, unmatched: 0 };
  const logs = await prisma.operationalEvent.findMany({
    where: { message: { startsWith: "DM " }, source: "WORKER" },
    orderBy: { createdAt: "asc" },
    select: { id: true, workspaceId: true, createdAt: true, payload: true },
  });
  const accounts = new Map((await prisma.instagramAccount.findMany({ select: { id: true, instagramId: true, workspaceId: true } })).map((a) => [a.instagramId, a]));
  for (const log of logs) {
    const p = (log.payload ?? {}) as { instagramAccountId?: string; userId?: string; message?: string; decision?: { reply?: string | null; category?: string } | null };
    const account = p.instagramAccountId ? accounts.get(p.instagramAccountId) : undefined;
    if (!account || !p.userId || !p.message) continue;
    counts.decisions++;
    const identity = await prisma.personIdentity.findUnique({
      where: { workspaceId_kind_value: { workspaceId: account.workspaceId, kind: "igsid", value: `${account.id}:${p.userId}` } },
      select: { personId: true },
    });
    // The message the decision was about: the person's latest message before it, on this account.
    const inbound = identity
      ? await prisma.journeyEvent.findFirst({
          where: {
            workspaceId: account.workspaceId,
            instagramAccountId: account.id,
            personId: identity.personId,
            type: "message.received",
            occurredAt: { lte: log.createdAt, gte: new Date(log.createdAt.getTime() - 10 * 60_000) },
          },
          orderBy: { occurredAt: "desc" },
          select: { id: true, key: true, data: true },
        })
      : null;
    if (!inbound) {
      counts.unmatched++;
      continue;
    }
    const data = (inbound.data ?? {}) as Record<string, unknown>;
    if (typeof data.text !== "string") {
      counts.textAdded++;
      if (!dry) await prisma.journeyEvent.update({ where: { id: inbound.id }, data: { data: { ...data, text: p.message.slice(0, 2000) } as Prisma.InputJsonValue } });
    }
    const reply = p.decision?.reply;
    if (reply) {
      counts.answers++;
      if (!dry) {
        await recordEvent({
          workspaceId: account.workspaceId,
          type: "message.sent",
          key: `${inbound.key}:answer`,
          occurredAt: new Date(log.createdAt.getTime() + 1000),
          actor: "agent:slipnote-dm",
          origin: "backfill",
          instagramAccountId: account.id,
          igsid: p.userId,
          personId: identity?.personId ?? null,
          parentKey: inbound.key,
          standalone: true,
          data: { text: reply, by: "model", category: p.decision?.category ?? null, actor_chain: modelChain(account.id), principal: accountPrincipal(account.id), from_log: log.id },
        });
      }
    }
  }
  console.log(JSON.stringify({ dry, ...counts }));
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
