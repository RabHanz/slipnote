/**
 * The event spine. Everything that happens to a person on the way from a
 * comment to a sale is one row in JourneyEvent, written through recordEvent.
 * Reports, the outgoing webhooks and a person's journey all read this one
 * table, so they cannot disagree.
 */
export const EVENT_TYPES = [
  "comment.received", // every comment Instagram told us about, matched or not
  "comment.matched", // a comment a campaign answers
  "message.received", // an inbound DM, story reply, story mention, ig.me referral or ad click
  "message.matched", // an inbound message a campaign answers
  "reply.sent", // the public reply under the comment
  "dm.sent",
  "dm.failed",
  "dm.skipped",
  "button.tapped", // a tap on a button in the DM
  "follow.confirmed", // the follow gate saw that they follow
  "follow.missing", // the follow gate saw that they do not
  "slip.issued", // this person's link handle for this campaign was minted
  "link.previewed", // a fetch by Instagram's preview or another machine; not a person
  "link.clicked",
  "lead.captured", // an email or phone typed in the DM
  "conversion.recorded", // reported back by the owner's site or CRM: lead, signup, purchase
  "conversion.refunded", // money given back on a recorded purchase, in full or in part; hangs on that sale
  "message.sent", // a DM that no campaign sent: the model's answer for the account, or the owner's own answer
  "escalation.opened", // the owner's input is needed for this person (lib/person/escalate.ts)
  "escalation.answered", // the owner answered it, or set it aside
  "tool.called", // a tool the account allows ran for this person: by the model on the account's behalf, or the owner
  "tool.held", // the model asked for a tool that writes or sends: held for the owner, never run from a DM
  "person.merged",
  "person.split", // a merge undone: the absorbed person and their identities back as they were
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Who did it. */
export type EventActor = "person" | "system" | "owner" | `agent:${string}` | `external:${string}`;
/** How we came to know it. */
export type EventOrigin = "meta.webhook" | "meta.poll" | "worker" | "redirect" | "api" | "backfill";

export type EventInput = {
  workspaceId: string;
  type: EventType;
  /** One real-world fact, one key. A second write with the same key changes nothing. */
  key: string;
  occurredAt: Date;
  actor: EventActor;
  origin: EventOrigin;
  instagramAccountId?: string | null;
  automationId?: string | null;
  /** The person, by any identity we hold at this point. */
  personId?: string | null;
  igsid?: string | null;
  username?: string | null;
  email?: string | null;
  phone?: string | null;
  /** The event that caused this one, by its key. Source fields are inherited from it. */
  parentKey?: string | null;
  /** Take nothing from the person's latest trigger (a slip outlives the comment that minted it). */
  standalone?: boolean;
  keyword?: string | null;
  mediaId?: string | null;
  mediaKind?: string | null;
  mediaPermalink?: string | null;
  partner?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  slip?: string | null;
  valueCents?: number | null;
  currency?: string | null;
  data?: Record<string, unknown>;
};

/** The fields a child takes from its parent or its trigger when it does not carry them itself. */
export const SOURCE_FIELDS = [
  "automationId",
  "keyword",
  "mediaId",
  "mediaKind",
  "mediaPermalink",
  "partner",
  "utmSource",
  "utmMedium",
  "utmCampaign",
  "utmContent",
  "utmTerm",
  "slip",
] as const;
export type SourceField = (typeof SOURCE_FIELDS)[number];

/** Events that start a journey: later events of the same person and campaign hang off the latest one. */
export const TRIGGER_TYPES: EventType[] = ["comment.matched", "message.matched"];

/** Fill what the child lacks from the parent. The child's own values always win. Pure. */
export function inheritSource<T extends Partial<Record<SourceField, string | null | undefined>>>(
  child: T,
  parent: Partial<Record<SourceField, string | null | undefined>> | null | undefined
): T {
  if (!parent) return child;
  const out = { ...child };
  for (const field of SOURCE_FIELDS) {
    if ((out[field] === undefined || out[field] === null) && parent[field]) {
      (out as Record<string, unknown>)[field] = parent[field];
    }
  }
  return out;
}
