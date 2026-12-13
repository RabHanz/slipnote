import { prisma } from "@/lib/db/client";
import { tokens } from "@/lib/smart/dm-answer";

/**
 * The person record's context assembler (SDTS V5 31.9). One function builds
 * what any model call about a person sees, for one account: the DM answerer,
 * comment replies and DM openers all read it. Six slots, of which this fills
 * [4] the owner's rulings and taught answers, [5] what is remembered about this
 * person, and [6] the timeline (both directions of the thread, what we sent,
 * what they did). [1] to [3] are the caller's own rules.
 *
 * The fence: every read carries the account row id, so one account's context
 * never holds another account's events, notes or answers, even for the same
 * person (two accounts of one workspace share the person map, SDTS 6.2, but a
 * brand view is a projection of what that brand saw).
 */
export type EventRow = {
  id: string;
  type: string;
  occurredAt: Date;
  actor: string;
  automationId: string | null;
  keyword: string | null;
  mediaPermalink: string | null;
  data: unknown;
};
export type MemoryRead = {
  id: string;
  personId: string | null;
  layer: string;
  kind: string;
  statement: string;
  question: string | null;
  tier: string;
  recordedAt: Date;
  expiresAt: Date | null;
  quoteRef: string | null;
};
export type CampaignText = { id: string; name: string; dmMessage: string; openingDmEnabled: boolean; openingDmMessage: string | null; followUpMessage: string | null };

export type PersonRecord = {
  workspaceId: string;
  instagramAccountId: string;
  personId: string | null;
  igsid: string;
  username: string | null;
  events: EventRow[];
  notes: MemoryRead[];
  knowledge: MemoryRead[];
  campaigns: CampaignText[];
  openEscalations: Array<{ id: string; reason: string; message: string; createdAt: Date }>;
};

/** Character budgets per slot (about 4 characters a token; the support agent's row of V5 31.9). */
export const BUDGETS = { rulings: 6_000, recall: 6_000, timeline: 24_000 } as const;

export type Assembled = {
  /** Slot [4]: the owner's taught answers that match this message, in their own block. */
  rulings: string;
  /** Slot [5]: what is remembered about this person, each line with its tier and date. */
  recall: string;
  /** Slot [6]: the timeline, oldest first, the newest kept when it is too long. */
  timeline: string;
  /** Rows loaded, for the run record (31.6 rule 6). */
  used: { events: string[]; memory: string[] };
  /** What the budgets dropped. */
  dropped: { events: number; memory: number };
  /** The best owner answer for this message, with how much of the question it covers (0 to 1). */
  learned: { id: string; question: string; answer: string; overlap: number } | null;
  /** Facts the deterministic rules read from the timeline. */
  facts: { gotCampaignDm: boolean; clickedLink: boolean; lastCampaign: string | null; inboundCount: number };
};

/** Read one person's record as one account saw it. */
export async function loadRecord(input: { workspaceId: string; instagramAccountId: string; igsid: string; now?: Date }): Promise<PersonRecord> {
  const now = input.now ?? new Date();
  const identity = await prisma.personIdentity.findUnique({
    where: { workspaceId_kind_value: { workspaceId: input.workspaceId, kind: "igsid", value: `${input.instagramAccountId}:${input.igsid}` } },
    select: { personId: true },
  });
  const personId = identity?.personId ?? null;
  const fence = { workspaceId: input.workspaceId, instagramAccountId: input.instagramAccountId };
  const live = { validTo: null, hold: "none", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
  const [events, notes, knowledge, escalations, usernameRow] = await Promise.all([
    personId
      ? prisma.journeyEvent.findMany({
          where: { ...fence, personId },
          select: { id: true, type: true, occurredAt: true, actor: true, automationId: true, keyword: true, mediaPermalink: true, data: true },
          orderBy: { occurredAt: "desc" },
          take: 300,
        })
      : Promise.resolve([]),
    personId
      ? prisma.memoryRow.findMany({ where: { ...fence, personId, ...live }, orderBy: { recordedAt: "desc" }, take: 100, select: MEMORY_SELECT })
      : Promise.resolve([]),
    prisma.memoryRow.findMany({ where: { ...fence, personId: null, layer: { in: ["knowledge", "ruling"] }, ...live }, orderBy: { recordedAt: "desc" }, take: 500, select: MEMORY_SELECT }),
    personId
      ? prisma.escalation.findMany({ where: { ...fence, personId, status: "open" }, select: { id: true, reason: true, message: true, createdAt: true } })
      : Promise.resolve([]),
    personId ? prisma.personIdentity.findFirst({ where: { workspaceId: input.workspaceId, personId, kind: "username" }, select: { value: true } }) : Promise.resolve(null),
  ]);
  const ids = [...new Set(events.map((e) => e.automationId).filter((x): x is string => Boolean(x)))];
  const campaigns = ids.length
    ? await prisma.automation.findMany({
        where: { id: { in: ids }, ...fence },
        select: { id: true, name: true, dmMessage: true, openingDmEnabled: true, openingDmMessage: true, followUpMessage: true },
      })
    : [];
  return {
    ...fence,
    personId,
    igsid: input.igsid,
    username: usernameRow?.value ?? null,
    events: events.reverse(),
    notes,
    knowledge,
    campaigns,
    openEscalations: escalations,
  };
}

const MEMORY_SELECT = {
  id: true,
  personId: true,
  layer: true,
  kind: true,
  statement: true,
  question: true,
  tier: true,
  recordedAt: true,
  expiresAt: true,
  quoteRef: true,
} as const;

const day = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Pure: what the campaign DM said at a step, from the campaign's own text. */
export function campaignText(c: CampaignText | undefined, step: string): string | null {
  if (!c) return null;
  if (step === "first") return c.openingDmEnabled && c.openingDmMessage ? c.openingDmMessage : c.dmMessage;
  if (step === "reveal") return c.dmMessage;
  if (step.startsWith("follow")) return c.followUpMessage;
  return null;
}

/** Pure: one line per meaningful event, oldest first. Plumbing (slips, previews, merges) is left out; repeated clicks fold into one line. */
export function timelineLines(events: EventRow[], campaigns: CampaignText[]): Array<{ id: string; line: string }> {
  const byId = new Map(campaigns.map((c) => [c.id, c]));
  const out: Array<{ id: string; line: string }> = [];
  let clicks: { id: string; first: Date; n: number; url: string } | null = null;
  const flush = () => {
    if (clicks) out.push({ id: clicks.id, line: `${day(clicks.first)} they opened ${clicks.url}${clicks.n > 1 ? ` (${clicks.n} times)` : ""}` });
    clicks = null;
  };
  for (const e of events) {
    const d = (e.data ?? {}) as Record<string, unknown>;
    if (e.type === "link.clicked") {
      const url = str(d.destination_url).replace(/[?#].*$/, "") || "the link";
      if (clicks && clicks.url === url) clicks.n++;
      else {
        flush();
        clicks = { id: e.id, first: e.occurredAt, n: 1, url };
      }
      continue;
    }
    flush();
    const at = day(e.occurredAt);
    const camp = e.automationId ? byId.get(e.automationId) : undefined;
    switch (e.type) {
      case "comment.received":
        out.push({ id: e.id, line: `${at} THEM (comment${e.mediaPermalink ? ` on ${e.mediaPermalink}` : ""}): "${clip(str(d.comment_text), 300)}"` });
        break;
      case "reply.sent":
        out.push({ id: e.id, line: `${at} US (public reply): "${clip(str(d.text), 300)}"` });
        break;
      case "dm.sent": {
        const step = str(d.step) || "first";
        const text = campaignText(camp, step);
        out.push({ id: e.id, line: `${at} US (campaign "${camp?.name ?? e.keyword ?? "a campaign"}", ${step} DM)${text ? `: "${clip(text, 700)}"` : ""}` });
        break;
      }
      case "button.tapped":
        out.push({ id: e.id, line: `${at} they tapped the "${str(d.button) || "button"}" button` });
        break;
      case "message.received":
        out.push({ id: e.id, line: `${at} THEM (DM): ${str(d.text) ? `"${clip(str(d.text), 600)}"` : `(${str(d.kind) || "a message"}, words not kept)`}` });
        break;
      case "message.sent":
        out.push({ id: e.id, line: `${at} US (${d.by === "owner" ? "the owner" : "answer"}): "${clip(str(d.text), 600)}"` });
        break;
      case "lead.captured":
        out.push({ id: e.id, line: `${at} they gave their ${str(d.kind) || "email"}` });
        break;
      case "conversion.recorded":
        out.push({ id: e.id, line: `${at} conversion: ${str(d.kind) || "converted"}` });
        break;
      case "follow.missing":
        out.push({ id: e.id, line: `${at} asked to follow first` });
        break;
      case "escalation.opened":
        out.push({ id: e.id, line: `${at} the owner was asked (${str(d.reason)})` });
        break;
      case "escalation.answered":
        out.push({ id: e.id, line: `${at} the owner ${d.status === "dismissed" ? "set it aside" : "answered"}` });
        break;
      default:
        break;
    }
  }
  flush();
  return out;
}

/** Pure: share of the message's words an owner's earlier question covers. */
export function overlap(message: string, question: string): number {
  const m = [...new Set(tokens(message))];
  const q = new Set(tokens(question));
  if (m.length === 0 || q.size === 0) return 0;
  const hit = m.filter((t) => q.has(t)).length;
  // Both ways, so a long question does not match a one-word message.
  return Math.min(hit / m.length, hit / q.size);
}

/** Keep lines from the end (the newest) until the budget is spent. */
function newestWithin(lines: Array<{ id: string; line: string }>, budget: number) {
  const kept: typeof lines = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (used + lines[i].line.length + 1 > budget) break;
    kept.unshift(lines[i]);
    used += lines[i].line.length + 1;
  }
  return { kept, dropped: lines.length - kept.length };
}

/** Pure: the slots for one message, inside their budgets. */
export function assemble(record: PersonRecord, message: string, budgets: { rulings: number; recall: number; timeline: number } = BUDGETS): Assembled {
  const timeline = newestWithin(timelineLines(record.events, record.campaigns), budgets.timeline);

  // Slot [4]: owner answers ranked by how well their question matches this message; a floor so nothing unrelated fills it.
  const ranked = record.knowledge
    .map((k) => ({ k, score: overlap(message, `${k.question ?? ""} ${k.layer === "ruling" ? k.statement : ""}`) }))
    .filter((x) => x.k.layer === "ruling" || x.score >= 0.25)
    .sort((a, b) => b.score - a.score);
  const rulingLines: string[] = [];
  const usedMemory: string[] = [];
  let size = 0;
  let droppedMemory = 0;
  for (const { k } of ranked) {
    const line = k.layer === "ruling" ? `- RULING (the owner, ${day(k.recordedAt)}): ${k.statement}` : `- Asked: "${clip(k.question ?? "", 300)}" -> the owner answered (${day(k.recordedAt)}): "${k.statement}"`;
    if (size + line.length > budgets.rulings) {
      droppedMemory++;
      continue;
    }
    rulingLines.push(line);
    usedMemory.push(k.id);
    size += line.length;
  }
  const best = ranked.find((x) => x.k.layer === "knowledge");

  // Slot [5]: notes about this person only, notes before readings, newest first within a tier.
  const order = ["A", "B", "C", "D", "E"];
  const notes = [...record.notes].sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier) || b.recordedAt.getTime() - a.recordedAt.getTime());
  const recallLines: string[] = [];
  size = 0;
  for (const n of notes) {
    const label = n.tier === "E" ? "a reading, unconfirmed" : n.tier === "D" ? "they said" : n.tier === "B" ? "the owner" : `tier ${n.tier}`;
    const line = `- [${n.kind}, ${label}, ${day(n.recordedAt)}] ${n.statement}`;
    if (size + line.length > budgets.recall) {
      droppedMemory++;
      continue;
    }
    recallLines.push(line);
    usedMemory.push(n.id);
    size += line.length;
  }

  const types = new Set(record.events.map((e) => e.type));
  const lastDm = [...record.events].reverse().find((e) => e.type === "dm.sent");
  return {
    rulings: rulingLines.join("\n"),
    recall: recallLines.join("\n"),
    timeline: timeline.kept.map((l) => l.line).join("\n"),
    used: { events: timeline.kept.map((l) => l.id), memory: usedMemory },
    dropped: { events: timeline.dropped, memory: droppedMemory },
    learned: best ? { id: best.k.id, question: best.k.question ?? "", answer: best.k.statement, overlap: best.score } : null,
    facts: {
      gotCampaignDm: types.has("dm.sent"),
      clickedLink: types.has("link.clicked"),
      lastCampaign: lastDm?.automationId ? (record.campaigns.find((c) => c.id === lastDm.automationId)?.name ?? null) : null,
      inboundCount: record.events.filter((e) => e.type === "message.received").length,
    },
  };
}

/** A few lines about the person for a comment reply or a DM opener: who they are to this account so far. */
export function briefFor(record: PersonRecord): string {
  const a = assemble(record, "", { rulings: 0, recall: 1_200, timeline: 1_500 });
  if (!a.timeline && !a.recall) return "";
  return [a.recall && `What we know about them:\n${a.recall}`, a.timeline && `Their history with this account (newest last):\n${a.timeline}`].filter(Boolean).join("\n");
}
