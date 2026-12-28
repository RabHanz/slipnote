import { questionsIn } from "@/lib/smart/conduct";
import { prisma } from "@/lib/db/client";
import { tokens } from "@/lib/smart/dm-answer";
import { wordsOf } from "@/lib/utils/same-words";
import { sensitivityOf } from "./door";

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
  sensitivity?: string;
  /** What the writing turn read: tells a public comment from a DM. */
  chainOfRead?: unknown;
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
  /** The rows behind "m1", "m2"... in `recall`, in that order. */
  recalled: string[];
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
  sensitivity: true,
  chainOfRead: true,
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

const DM_KIND: Record<string, string> = { story_reply: "reply to our story", story_mention: "mentioned us in their story", ad: "DM from an ad", referral: "DM from a link" };
/** Something sent with no words of its own: a shared post, a photo. */
const shared = (d: Record<string, unknown>) => `(sent ${str(d.attachment).startsWith("ig_") ? "a post" : `a ${str(d.attachment).replace(/_/g, " ")}`}${str(d.text) ? `: "${clip(str(d.text), 120)}"` : ""})`;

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
        out.push({ id: e.id, line: `${at} US (public reply${d.by === "owner" ? ", typed by the owner" : ""}): "${clip(str(d.text), 300)}"` });
        break;
      case "dm.sent": {
        const step = str(d.step) || "first";
        const text = str(d.text) || campaignText(camp, step);
        out.push({ id: e.id, line: `${at} US (campaign "${camp?.name ?? e.keyword ?? "a campaign"}", ${step} DM)${text ? `: "${clip(text, 700)}"` : ""}` });
        break;
      }
      case "button.tapped":
        out.push({ id: e.id, line: `${at} they tapped the "${str(d.button) || "button"}" button` });
        break;
      case "message.received":
        out.push({ id: e.id, line: `${at} THEM (${DM_KIND[str(d.kind)] ?? "DM"}): ${d.unsent ? "(they took this message back)" : d.attachment ? shared(d) : str(d.text) ? `"${clip(str(d.text), 600)}"` : "(no words)"}` });
        break;
      case "message.sent":
        out.push({ id: e.id, line: `${at} US (DM${d.by === "owner" ? ", typed by the owner" : ""}): ${d.attachment ? shared(d) : `"${clip(str(d.text), 600)}"`}` });
        break;
      case "lead.captured":
        out.push({ id: e.id, line: `${at} they gave their ${str(d.kind) || "email"}` });
        break;
      case "conversion.recorded":
        out.push({ id: e.id, line: `${at} conversion: ${str(d.kind) || "converted"}` });
        break;
      case "conversion.refunded":
        out.push({ id: e.id, line: `${at} their purchase was refunded${d.full ? "" : " in part"}` });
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

/**
 * Pure. The lines that matter for this message: the newest, for most of the
 * budget, then older ones that share its words. What was left out is said, so
 * the model never takes the start of the page for the start of the story.
 */
export function pickLines(lines: Array<{ id: string; line: string }>, message: string, budget: number) {
  const kept = new Set<number>();
  let used = 0;
  const take = (i: number, limit: number) => {
    const size = lines[i].line.length + 1;
    if (used + size > limit) return false;
    kept.add(i);
    used += size;
    return true;
  };
  const total = lines.reduce((n, l) => n + l.line.length + 1, 0);
  const recent = total > budget ? budget * 0.7 : budget;
  let i = lines.length - 1;
  while (i >= 0 && take(i, recent)) i--;
  const asked = wordsOf(message);
  const older = lines
    .slice(0, i + 1)
    .map((l, at) => ({ at, score: [...wordsOf(l.line.slice(17))].filter((w) => asked.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score || y.at - x.at);
  for (const { at } of older) take(at, budget);
  const picked = lines.filter((_, at) => kept.has(at));
  return { kept: picked, dropped: lines.length - picked.length };
}
const withGap = (picked: { kept: Array<{ line: string }>; dropped: number }) =>
  [...(picked.dropped ? [`(${picked.dropped} older moments left out)`] : []), ...picked.kept.map((l) => l.line)].join("\n");

/** Pure: the slots for one message, inside their budgets. */
export function assemble(record: PersonRecord, message: string, budgets: { rulings: number; recall: number; timeline: number } = BUDGETS): Assembled {
  const timeline = pickLines(timelineLines(record.events, record.campaigns), message, budgets.timeline);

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
  const recalled: string[] = [];
  size = 0;
  for (const n of notes) {
    const label = n.tier === "E" ? "a reading, unconfirmed" : n.tier === "D" ? "they said" : n.tier === "B" ? "the owner" : `tier ${n.tier}`;
    const line = `- m${recalled.length + 1} [${n.kind.replace("_", " ")}, ${label}, ${day(n.recordedAt)}] ${n.statement}`;
    if (size + line.length > budgets.recall) {
      droppedMemory++;
      continue;
    }
    recallLines.push(line);
    recalled.push(n.id);
    usedMemory.push(n.id);
    size += line.length;
  }

  const types = new Set(record.events.map((e) => e.type));
  const lastDm = [...record.events].reverse().find((e) => e.type === "dm.sent");
  return {
    rulings: rulingLines.join("\n"),
    recall: recallLines.join("\n"),
    recalled,
    timeline: withGap(timeline),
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

/** Everything the account already told this person, newest first, in any channel: none of it is said to them twice. */
export function saidTo(record: PersonRecord): string[] {
  const byId = new Map(record.campaigns.map((c) => [c.id, c]));
  return record.events
    .filter((e) => ["reply.sent", "message.sent", "dm.sent"].includes(e.type))
    .map((e) => {
      const d = (e.data ?? {}) as Record<string, unknown>;
      return str(d.text) || (e.type === "dm.sent" && e.automationId ? (campaignText(byId.get(e.automationId), str(d.step) || "first") ?? "") : "");
    })
    .filter(Boolean)
    .reverse();
}

const PUBLIC_BUDGET = { rulings: 0, recall: 3_000, timeline: 8_000 };
/** Subjects never raised first in public. A price asked under a post is not one: they asked it there. */
const PERSONAL = new Set(["health", "family", "identifier"]);
const PERSONAL_COMMENT = "(a personal comment, words withheld: do not bring it up)";

export type PublicBrief = { text: string; said: string[]; evidence: { events: string[]; memory: string[] }; recalled: string[] };

/**
 * What a public reply may know. The words of a DM, and anything remembered from
 * one, are withheld here in code, so no wording of a prompt can leak them; the
 * model sees that a private conversation exists and nothing more. Health,
 * family and the like are withheld too unless this comment raises that subject
 * itself. `commentId`: the comment being answered, which is not history yet.
 */
export function publicBrief(record: PersonRecord, message: string, commentId?: string, now = new Date()): PublicBrief {
  const raised = sensitivityOf(message);
  const open = (text: string) => {
    const subject = sensitivityOf(text);
    return !PERSONAL.has(subject) || subject === raised;
  };
  const events: EventRow[] = [];
  let privately = 0;
  let personal = false;
  for (const e of record.events) {
    const d = (e.data ?? {}) as Record<string, unknown>;
    if (e.type === "comment.received" && !(commentId && d.comment_id === commentId)) {
      personal = !open(str(d.comment_text));
      events.push(personal ? { ...e, data: { ...d, comment_text: PERSONAL_COMMENT } } : e);
    } else if (e.type === "reply.sent") {
      // Our answer to a personal comment is as personal as the comment.
      if (!personal && open(str(d.text))) events.push(e);
    } else if (e.type === "dm.sent" && str(d.trigger) === "comment" && str(d.step) === "first") {
      // They asked for it under the post, so that it was sent is no secret; what it said stays in the DM.
      events.push({ ...e, data: { step: "asked-for" } });
    } else if (e.type === "message.received" || e.type === "message.sent") {
      privately++;
    }
  }
  const notes = record.notes.filter((n) => {
    const reads = Array.isArray(n.chainOfRead) ? (n.chainOfRead as Array<{ kind?: string }>) : [];
    const heardInPublic = reads.length > 0 && reads.every((r) => r.kind === "public-comment");
    const subject = n.sensitivity ?? sensitivityOf(n.statement);
    return heardInPublic && (subject === "ordinary" || subject === raised);
  });
  const a = assemble({ ...record, events, notes, knowledge: [] }, message, PUBLIC_BUDGET);
  const said = saidTo(record);
  const comments = events.filter((e) => e.type === "comment.received");
  if (!a.timeline && !a.recall && privately === 0) return { text: "", said, evidence: a.used, recalled: [] };
  const last = comments[comments.length - 1];
  // Only questions asked in public: one from the DMs would give the DM away.
  const asked = questionsIn(events.filter((e) => e.type === "reply.sent").map((e) => str((e.data as Record<string, unknown> | null)?.text)));
  // An emoji or a single word says nothing about their language; the last thing they wrote in words does.
  const worded = wordsOf(message).size < 2 ? comments.map((e) => str((e.data as Record<string, unknown>).comment_text)).filter((t) => t !== PERSONAL_COMMENT && wordsOf(t).size >= 2).at(-1) : undefined;
  const text = [
    worded ? `This message is too short to show their language. They last wrote: "${clip(worded, 120)}". Answer in that language, unless the account's own words name one.` : "",
    `Today is ${day(now).slice(0, 10)}. Comments from them before this one: ${comments.length}${last ? `, the last on ${day(last.occurredAt).slice(0, 10)}` : ""}.`,
    privately ? "They also talk with the account in private messages. Those words are not shown to you; never hint at them in public." : "",
    a.recall && `What they told us in public before:\n${a.recall}`,
    a.timeline && `The public conversation so far, oldest first (THEM is this person, US is the account):\n${a.timeline}`,
    asked.length ? `Questions you already asked them, never to be asked again in any words: ${asked.slice(-10).join(" ")}` : "",
  ];
  return { text: text.filter(Boolean).join("\n"), said, evidence: a.used, recalled: a.recalled };
}
