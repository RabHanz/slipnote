import { prisma } from "@/lib/db/client";

/**
 * One person across accounts. Instagram gives every account its own id for the
 * same human, so identity is a set: the scoped id per account, the username,
 * and any email or phone they gave. Two people that turn out to share an
 * identity are folded into the older one, and the fold is itself an event.
 */
export type Identity = { kind: "igsid" | "username" | "email" | "phone" | "external"; value: string };

export function identitiesOf(input: {
  instagramAccountId?: string | null;
  igsid?: string | null;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  external?: string | null;
}): Identity[] {
  const out: Identity[] = [];
  if (input.instagramAccountId && input.igsid) out.push({ kind: "igsid", value: `${input.instagramAccountId}:${input.igsid}` });
  const username = input.username?.trim().replace(/^@/, "").toLowerCase();
  if (username && /^[a-z0-9._]{1,30}$/.test(username)) out.push({ kind: "username", value: username });
  const email = input.email?.trim().toLowerCase();
  if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) out.push({ kind: "email", value: email });
  const phone = input.phone?.replace(/[^\d+]/g, "");
  if (phone && phone.replace(/\D/g, "").length >= 7) out.push({ kind: "phone", value: phone });
  if (input.external?.trim()) out.push({ kind: "external", value: input.external.trim() });
  return out;
}

/** Pure. The oldest person survives; ties break on id so two workers always agree. */
export function planMerge(found: Array<{ id: string; createdAt: Date }>): { survivor: string | null; absorbed: string[] } {
  const unique = [...new Map(found.map((p) => [p.id, p])).values()].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)
  );
  return { survivor: unique[0]?.id ?? null, absorbed: unique.slice(1).map((p) => p.id) };
}

export async function resolvePerson(workspaceId: string, identities: Identity[]): Promise<string | null> {
  if (identities.length === 0) return null;
  const held = await prisma.personIdentity.findMany({
    where: { workspaceId, OR: identities.map((i) => ({ kind: i.kind, value: i.value })) },
    select: { kind: true, value: true, person: { select: { id: true, createdAt: true } } },
  });
  const plan = planMerge(held.map((h) => h.person));
  let personId = plan.survivor;
  if (!personId) personId = (await prisma.person.create({ data: { workspaceId }, select: { id: true } })).id;

  const missing = identities.filter((i) => !held.some((h) => h.kind === i.kind && h.value === i.value));
  if (missing.length > 0) {
    await prisma.personIdentity.createMany({
      data: missing.map((i) => ({ workspaceId, personId: personId as string, kind: i.kind, value: i.value })),
      skipDuplicates: true,
    });
    // Another worker may have claimed one of these a moment ago: whoever holds it now is the person.
    const first = await prisma.personIdentity.findUnique({
      where: { workspaceId_kind_value: { workspaceId, kind: identities[0].kind, value: identities[0].value } },
      select: { personId: true },
    });
    if (first && first.personId !== personId && plan.survivor === null) {
      await prisma.person.delete({ where: { id: personId } }).catch(() => undefined);
      return first.personId;
    }
  }

  for (const absorbed of plan.absorbed) {
    await prisma.$transaction([
      prisma.personIdentity.updateMany({ where: { workspaceId, personId: absorbed }, data: { personId } }),
      prisma.journeyEvent.updateMany({ where: { workspaceId, personId: absorbed }, data: { personId } }),
      prisma.person.update({ where: { id: absorbed }, data: { mergedIntoId: personId } }),
      prisma.journeyEvent.createMany({
        data: [
          {
            workspaceId,
            type: "person.merged",
            key: `merge:${absorbed}`,
            occurredAt: new Date(),
            actor: "system",
            origin: "worker",
            personId,
            data: { absorbed, because: missing.length > 0 ? missing.map((m) => m.kind) : identities.map((i) => i.kind) },
          },
        ],
        skipDuplicates: true,
      }),
    ]);
  }
  return personId;
}
