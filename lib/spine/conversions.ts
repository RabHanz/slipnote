import * as z from "zod";
import { prisma } from "@/lib/db/client";
import { isSlip } from "./links";
import { identitiesOf, resolvePerson, type Identity } from "./person";
import { recordEvent } from "./record";
import { TRIGGER_TYPES, type EventActor } from "./types";

/**
 * What happened after the click, reported back by the owner's site or CRM: an
 * email signup, a qualified lead, a purchase. It joins the person by their
 * slip (`sn_ref` on the link) when it came back, else by the email, and is
 * what puts revenue on a post and a keyword.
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
    .object({
      source: z.string().max(200),
      medium: z.string().max(200),
      campaign: z.string().max(200),
      content: z.string().max(200),
      term: z.string().max(200),
    })
    .partial()
    .optional(),
});
export type ConversionInput = z.infer<typeof conversionInput>;

type KnownContact = { instagramAccountId: string; igsid: string };
type MatchedBy = "slip" | "contact" | "email" | "none";

/** Where the slip was issued: the person, account, campaign and event the conversion hangs from. */
async function slipIssue(workspaceId: string, ref: string | undefined) {
  if (!isSlip(ref)) return null;
  return prisma.journeyEvent.findFirst({
    where: { workspaceId, type: "slip.issued", slip: ref },
    select: { key: true, personId: true, instagramAccountId: true, automationId: true },
  });
}

/**
 * The person who converted. The email they used on the site is one more name
 * for them; if it already belonged to someone else here, the two are the same
 * person and resolvePerson folds them together.
 */
async function converter(workspaceId: string, slipPersonId: string | null, contact: KnownContact | undefined, emailIds: Identity[]) {
  let personId = slipPersonId ?? (contact ? await resolvePerson(workspaceId, identitiesOf(contact)) : null);
  if (emailIds.length === 0) return personId;
  // One identity the person already has, so the email joins them rather than starting someone new.
  const theirs = personId
    ? await prisma.personIdentity.findFirst({ where: { workspaceId, personId }, select: { kind: true, value: true } })
    : null;
  personId = (await resolvePerson(workspaceId, theirs ? [theirs as Identity, ...emailIds] : emailIds)) ?? personId;
  return personId;
}

/** With no slip, the person's latest comment or DM that set a campaign off gets the credit. */
async function latestTrigger(workspaceId: string, personId: string) {
  return prisma.journeyEvent.findFirst({
    where: { workspaceId, personId, type: { in: TRIGGER_TYPES } },
    orderBy: { occurredAt: "desc" },
    select: { key: true, instagramAccountId: true },
  });
}

export async function recordConversion(
  workspaceId: string,
  input: ConversionInput,
  actor: EventActor,
  /** The Instagram contact, when the caller already knows it (the service purchase route). */
  contact?: KnownContact
) {
  const slip = await slipIssue(workspaceId, input.ref);
  const emailIds = identitiesOf({ email: input.email });
  // Read before the person is resolved, which adds the email: this asks whether someone here already had it.
  const emailWasKnown =
    emailIds.length > 0
      ? Boolean(await prisma.personIdentity.findFirst({ where: { workspaceId, kind: "email", value: emailIds[0].value }, select: { id: true } }))
      : false;
  const personId = await converter(workspaceId, slip?.personId ?? null, contact, emailIds);
  const matchedBy: MatchedBy = slip ? "slip" : contact ? "contact" : emailWasKnown ? "email" : "none";
  const trigger = !slip && personId ? await latestTrigger(workspaceId, personId) : null;

  const { utm } = input;
  const recorded = await recordEvent({
    workspaceId,
    type: "conversion.recorded",
    key: `conv:${input.source}:${input.external_id}`,
    occurredAt: input.occurred_at ? new Date(input.occurred_at) : new Date(),
    actor,
    origin: "api",
    personId,
    instagramAccountId: slip?.instagramAccountId ?? trigger?.instagramAccountId ?? null,
    automationId: slip?.automationId ?? null,
    parentKey: slip?.key ?? trigger?.key ?? null,
    slip: slip ? input.ref : null,
    // The tags the site saw on arrival fill in what the chain doesn't already say.
    utmSource: utm?.source ?? null,
    utmMedium: utm?.medium ?? null,
    utmCampaign: utm?.campaign ?? null,
    utmContent: utm?.content ?? null,
    utmTerm: utm?.term ?? null,
    valueCents: input.value_cents ?? null,
    currency: input.currency?.toUpperCase() ?? null,
    data: { kind: input.kind, source: input.source, external_id: input.external_id, name: input.name ?? null, matched_by: matchedBy },
  });
  return { recorded: recorded?.created ?? false, event_id: recorded?.id ?? null, matched_by: matchedBy };
}
