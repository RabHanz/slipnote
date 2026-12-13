import { prisma } from "@/lib/db/client";

/**
 * The chain behind an event, as it leaves the building: who the person is,
 * what started it (post, keyword, campaign, partner, tags), and every step
 * since, oldest first. This object is the public contract; version it.
 */
export const PROVENANCE_VERSION = 1;
const CHAIN_LIMIT = 40;

export type ChainRow = {
  id: string;
  type: string;
  occurredAt: Date;
  actor: string;
  origin: string;
  rootId: string | null;
  personId: string | null;
  automationId: string | null;
  keyword: string | null;
  mediaId: string | null;
  mediaKind: string | null;
  mediaPermalink: string | null;
  partner: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  slip: string | null;
  valueCents: number | null;
  currency: string | null;
};

export type Provenance = {
  version: number;
  person_id: string | null;
  slip: string | null;
  source: {
    trigger: "comment" | "message" | null;
    post_id: string | null;
    post_kind: string | null;
    post_permalink: string | null;
    keyword: string | null;
    campaign_id: string | null;
    partner: string | null;
    utm: { source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null };
  };
  first_touch_at: string | null;
  chain: Array<{ id: string; type: string; at: string; actor: string; origin: string; value_cents?: number; currency?: string }>;
};

/** Pure: shape the chain for one event from its journey's rows. */
export function shapeProvenance(event: ChainRow, journey: ChainRow[]): Provenance {
  const rows = [...new Map([...journey, event].map((r) => [r.id, r])).values()]
    .filter((r) => r.type !== "slip.issued" && r.type !== "link.previewed")
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id));
  const first = rows.find((r) => r.type === "comment.received" || r.type === "message.received") ?? rows[0] ?? event;
  return {
    version: PROVENANCE_VERSION,
    person_id: event.personId,
    slip: event.slip ?? rows.find((r) => r.slip)?.slip ?? null,
    source: {
      trigger: first.type.startsWith("comment") ? "comment" : first.type.startsWith("message") ? "message" : null,
      post_id: event.mediaId,
      post_kind: event.mediaKind,
      post_permalink: event.mediaPermalink,
      keyword: event.keyword,
      campaign_id: event.automationId,
      partner: event.partner,
      utm: { source: event.utmSource, medium: event.utmMedium, campaign: event.utmCampaign, content: event.utmContent, term: event.utmTerm },
    },
    first_touch_at: first.occurredAt.toISOString(),
    chain: rows.slice(-CHAIN_LIMIT).map((r) => ({
      id: r.id,
      type: r.type,
      at: r.occurredAt.toISOString(),
      actor: r.actor,
      origin: r.origin,
      ...(r.valueCents !== null ? { value_cents: r.valueCents, currency: r.currency ?? "USD" } : {}),
    })),
  };
}

const chainSelect = {
  id: true,
  type: true,
  occurredAt: true,
  actor: true,
  origin: true,
  rootId: true,
  personId: true,
  automationId: true,
  keyword: true,
  mediaId: true,
  mediaKind: true,
  mediaPermalink: true,
  partner: true,
  utmSource: true,
  utmMedium: true,
  utmCampaign: true,
  utmContent: true,
  utmTerm: true,
  slip: true,
  valueCents: true,
  currency: true,
} as const;

/** The journey an event belongs to: everything under the same root, plus the root itself. */
export async function provenanceOf(eventId: string): Promise<Provenance | null> {
  const event = await prisma.journeyEvent.findUnique({ where: { id: eventId }, select: { ...chainSelect, workspaceId: true } });
  if (!event) return null;
  const root = event.rootId ?? event.id;
  const journey = await prisma.journeyEvent.findMany({
    where: { workspaceId: event.workspaceId, OR: [{ rootId: root }, { id: root }] },
    select: chainSelect,
    orderBy: { occurredAt: "asc" },
    take: 200,
  });
  return shapeProvenance(event, journey);
}

/** One person's whole history, newest first: the People page and `get_journey`. */
export async function journeyOf(workspaceId: string, personId: string, limit = 200) {
  const [identities, events] = await Promise.all([
    prisma.personIdentity.findMany({ where: { workspaceId, personId }, select: { kind: true, value: true }, orderBy: { createdAt: "asc" } }),
    prisma.journeyEvent.findMany({
      where: { workspaceId, personId },
      select: { ...chainSelect, parentId: true, data: true, instagramAccountId: true },
      orderBy: { occurredAt: "desc" },
      take: limit,
    }),
  ]);
  return { person_id: personId, identities, events };
}
