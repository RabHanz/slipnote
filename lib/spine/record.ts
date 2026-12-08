import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { identitiesOf, resolvePerson } from "./person";
import { eventsOfDmLog, type DmLogRow } from "./project";
import { SOURCE_FIELDS, TRIGGER_TYPES, inheritSource, type EventInput, type SourceField } from "./types";

type Source = Partial<Record<SourceField, string | null>>;
const sourceSelect = Object.fromEntries(SOURCE_FIELDS.map((f) => [f, true])) as Record<SourceField, true>;

/**
 * The one way an event is written. Idempotent on (workspace, key): the second
 * write of the same fact returns the first row and publishes nothing. Never
 * throws: an event is the record of the work, never a reason for it to fail.
 */
export async function recordEvent(input: EventInput): Promise<{ id: string; created: boolean } | null> {
  try {
    const where = { workspaceId_key: { workspaceId: input.workspaceId, key: input.key } };
    const existing = await prisma.journeyEvent.findUnique({ where, select: { id: true } });
    if (existing) return { id: existing.id, created: false };

    const personId =
      input.personId ??
      (await resolvePerson(
        input.workspaceId,
        identitiesOf({
          instagramAccountId: input.instagramAccountId,
          igsid: input.igsid,
          username: input.username,
          email: input.email,
          phone: input.phone,
        })
      ));

    const select = { id: true, rootId: true, personId: true, ...sourceSelect };
    const parent = input.parentKey
      ? await prisma.journeyEvent.findUnique({
          where: { workspaceId_key: { workspaceId: input.workspaceId, key: input.parentKey } },
          select,
        })
      : null;
    const own: Source = Object.fromEntries(SOURCE_FIELDS.map((f) => [f, input[f] ?? null]));
    let source = inheritSource(own, parent);

    // Not hung on a parent: it belongs to this person's latest trigger on this campaign.
    const isTrigger = TRIGGER_TYPES.includes(input.type);
    const who = personId ?? parent?.personId ?? null;
    const trigger =
      !input.standalone && !isTrigger && who && source.automationId && (!parent || !source.mediaId)
        ? await prisma.journeyEvent.findFirst({
            where: {
              workspaceId: input.workspaceId,
              personId: who,
              automationId: source.automationId,
              type: { in: TRIGGER_TYPES },
              occurredAt: { lte: input.occurredAt },
            },
            orderBy: { occurredAt: "desc" },
            select,
          })
        : null;
    source = inheritSource(source, trigger);

    const data = {
      ...(input.igsid ? { contact_id: input.igsid } : {}),
      ...(input.username ? { username: input.username } : {}),
      ...(input.data ?? {}),
    };
    const row = await prisma.journeyEvent
      .create({
        data: {
          workspaceId: input.workspaceId,
          type: input.type,
          key: input.key,
          occurredAt: input.occurredAt,
          actor: input.actor,
          origin: input.origin,
          instagramAccountId: input.instagramAccountId ?? null,
          personId: who,
          parentId: parent?.id ?? trigger?.id ?? null,
          rootId: parent?.rootId ?? trigger?.rootId ?? trigger?.id ?? parent?.id ?? null,
          ...source,
          valueCents: input.valueCents ?? null,
          currency: input.currency ?? null,
          data: data as Prisma.InputJsonValue,
        },
        select: { id: true },
      })
      .catch(async (error: unknown) => {
        // Two writers raced on the same fact: the other one's row is the row.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
        throw error;
      });
    if (!row) {
      const winner = await prisma.journeyEvent.findUnique({ where, select: { id: true } });
      return winner ? { id: winner.id, created: false } : null;
    }
    const { fanOut } = await import("./publish");
    await fanOut(row.id);
    return { id: row.id, created: true };
  } catch (error) {
    console.log(`[spine] ${input.type} ${input.key} not recorded:`, error instanceof Error ? error.message : error);
    return null;
  }
}

/** Projections that are still being written. The db hook starts them; a sender waits for them. */
const pending = new Set<Promise<unknown>>();

/** Per row, in order: a row's SENT state is never projected before its match. */
const rowQueues = new Map<string, Promise<unknown>>();

export function projectDmLog(row: DmLogRow): Promise<void> {
  const previous = rowQueues.get(row.id) ?? Promise.resolve();
  const run = previous
    .catch(() => undefined)
    .then(async () => {
      for (const event of eventsOfDmLog(row)) await recordEvent(event);
    });
  rowQueues.set(row.id, run);
  pending.add(run);
  void run.finally(() => {
    pending.delete(run);
    if (rowQueues.get(row.id) === run) rowQueues.delete(row.id);
  });
  return run;
}

/** Work started outside this module (the db hook's row read) that a sender should also wait for. */
export function trackSpineWork(work: Promise<unknown>): void {
  pending.add(work);
  void work.finally(() => pending.delete(work));
}

/** Wait for every projection in flight, so a webhook built next sees the whole chain. */
export async function settleSpine(): Promise<void> {
  // One turn of the loop first: the db hook registers its work a tick after the write returns.
  await new Promise((resolve) => setImmediate(resolve));
  while (pending.size > 0) await Promise.allSettled([...pending]);
}
