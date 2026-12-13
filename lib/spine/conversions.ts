import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { identitiesOf, resolvePerson, type Identity } from "./person";
import { isSlip } from "./links";
import { recordEvent } from "./record";
import { TRIGGER_TYPES, type EventActor } from "./types";

/**
 * What happened after the click, reported back by the owner's site or CRM:
 * an email signup, a qualified lead, a purchase. The join key is the slip
 * (`sn_ref` on the link); an email works when the slip was lost on the way.
 * This is what puts revenue on a post and a keyword.
 */
export const conversionInput = z.object({
  kind: z.enum(["email", "lead", "purchase", "booking", "other"]),
  /** The caller's own id for this fact. The same id twice is recorded once. */
  external_id: z.string().min(1).max(200),
  /** Who is reporting, e.g. "rabee.dev". Part of the idempotency key. */
  source: z.string().min(1).max(80),
  ref: z.string().max(64).optional(),
  email: z.string().email().max(320).optional(),
  value_cents: z.number().int().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  occurred_at: z.string().datetime().optional(),
  name: z.string().max(200).optional(),
  utm: z
    .object({ source: z.string().max(200), medium: z.string().max(200), campaign: z.string().max(200), content: z.string().max(200), term: z.string().max(200) })
    .partial()
    .optional(),
});
export type ConversionInput = z.infer<typeof conversionInput>;

export async function recordConversion(
  workspaceId: string,
  input: ConversionInput,
  actor: EventActor,
  /** The caller already knows the Instagram contact (the service purchase route). */
  contact?: { instagramAccountId: string; igsid: string }
) {
  const slipEvent = isSlip(input.ref)
    ? await prisma.journeyEvent.findFirst({
        where: { workspaceId, type: "slip.issued", slip: input.ref },
        select: { key: true, personId: true, instagramAccountId: true, automationId: true },
      })
    : null;

  // The email they used on the site is one more name for the person who commented; if that email
  // already belonged to someone else here, the two are the same person and are folded together.
  const emailIds = identitiesOf({ email: input.email });
  const knownByEmail =
    emailIds.length > 0
      ? await prisma.personIdentity.findFirst({ where: { workspaceId, kind: "email", value: emailIds[0].value }, select: { id: true } })
      : null;
  let personId = slipEvent?.personId ?? (contact ? await resolvePerson(workspaceId, identitiesOf(contact)) : null);
  if (emailIds.length > 0) {
    const known = personId
      ? await prisma.personIdentity.findFirst({ where: { workspaceId, personId }, select: { kind: true, value: true } })
      : null;
    personId = (await resolvePerson(workspaceId, [...(known ? [known as Identity] : []), ...emailIds])) ?? personId;
  }
  const matchedBy = slipEvent ? "slip" : contact ? "contact" : knownByEmail ? "email" : "none";
  // No slip: credit the person's latest trigger on Instagram, if they have one.
  const lastTrigger =
    !slipEvent && personId
      ? await prisma.journeyEvent.findFirst({
          where: { workspaceId, personId, type: { in: TRIGGER_TYPES } },
          orderBy: { occurredAt: "desc" },
          select: { key: true, instagramAccountId: true },
        })
      : null;

  const result = await recordEvent({
    workspaceId,
    type: "conversion.recorded",
    key: `conv:${input.source}:${input.external_id}`,
    occurredAt: input.occurred_at ? new Date(input.occurred_at) : new Date(),
    actor,
    origin: "api",
    personId,
    instagramAccountId: slipEvent?.instagramAccountId ?? lastTrigger?.instagramAccountId ?? null,
    automationId: slipEvent?.automationId ?? null,
    parentKey: slipEvent?.key ?? lastTrigger?.key ?? null,
    slip: slipEvent ? input.ref : null,
    // Tags the site saw on arrival fill what the chain does not already say.
    utmSource: input.utm?.source ?? null,
    utmMedium: input.utm?.medium ?? null,
    utmCampaign: input.utm?.campaign ?? null,
    utmContent: input.utm?.content ?? null,
    utmTerm: input.utm?.term ?? null,
    valueCents: input.value_cents ?? null,
    currency: input.currency?.toUpperCase() ?? null,
    data: { kind: input.kind, source: input.source, external_id: input.external_id, name: input.name ?? null, matched_by: matchedBy },
  });
  return { recorded: result?.created ?? false, event_id: result?.id ?? null, matched_by: matchedBy };
}
