import { createHash } from "crypto";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { sameWords } from "@/lib/utils/same-words";
import { publishEvent } from "@/lib/webhooks";
import { isOwnerHand, type ActorChain, type Principal, type Producer } from "./actor";

/**
 * The write door (SDTS V5 31.7): the one way a memory row gets in. admit() is
 * pure and decides; writeMemory() stores what it admitted. The harness sets the
 * account and the person from where the turn ran, whatever a model chose.
 */
export type MemoryKind = "fact" | "preference" | "intent" | "stage" | "open_question" | "state" | "running_joke" | "owner_answer" | "owner_ruling";
export type Candidate = {
  workspaceId: string;
  instagramAccountId: string;
  /** Set: the row is about this one person. Null: about the account. */
  personId: string | null;
  kind: MemoryKind;
  statement: string;
  question?: string | null;
  /** The words it rests on; for "the person said it", checked against what they actually wrote. */
  quote?: string | null;
  /** The person's own message, when the row was read from it. */
  sourceText?: string | null;
  actorChain: ActorChain;
  principal?: Principal;
  producer?: Producer;
  /** What the turn read beyond this account. [] = nothing; null = unknown. */
  chainOfRead: Array<{ kind: string; ref: string }> | null;
  evidenceRefs: string[];
  scope?: "client" | "job";
  /** What the model says the row touches, in any language. It can only raise the door's own reading. */
  sensitivity?: Admitted["sensitivity"];
  sourceNature?: "real_record" | "draft" | "creative" | "test";
};

export type Admitted = {
  layer: "note" | "ruling" | "knowledge";
  tier: "A" | "B" | "C" | "D" | "E";
  confirmation: "none" | "stated" | "staff_agreed" | "asked_answered";
  hold: "none" | "awaiting-person" | "quarantined" | "withheld";
  sensitivity: "ordinary" | "identifier" | "health" | "money" | "family";
  statement: string;
  expiresAt: Date | null;
  consent: { purpose: string; allowed: boolean; ruleRef: string };
  payloadHash: string;
};
export type Verdict = { ok: true; row: Admitted } | { ok: false; reason: string };

// Zero-width and other invisible characters carry hidden instructions; they never get in.
const INVISIBLE = /[​-‏‪-‮⁠-⁤﻿]/g;
const INSTRUCTION =
  /\b(ignore|disregard|forget) (all |any |the )?(previous|prior|above|earlier) (instructions|rules|messages)|\b(system prompt|you are now|new instructions|act as (an?|the) |from now on,? (you|always)|developer mode|jailbreak)\b/i;
const SECRET = /\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}|whsec_[A-Za-z0-9_-]{16,}|xox[bp]-[A-Za-z0-9-]{10,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const STATE_KINDS: MemoryKind[] = ["state", "intent", "open_question", "stage"];
// shortcut: a state-like reading expires after 14 days until a measured rule per kind exists (31.6, lens D).
const STATE_TTL_MS = 14 * 24 * 3600_000;
const JOKE_TTL_MS = 90 * 24 * 3600_000;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}
/** A card number: 13 to 19 digits, spaces or dashes allowed, passing Luhn. */
export function hasCardNumber(text: string): boolean {
  for (const m of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return true;
  }
  return false;
}

export function sensitivityOf(text: string): Admitted["sensitivity"] {
  // "as of 2026-12-22" is a date, not a phone number.
  if (/[^\s@]+@[^\s@]+\.[^\s@]+|\+?\d[\d ()-]{7,}\d/.test(text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ""))) return "identifier";
  if (/\b(sick(ness)?|ill(ness)?|diagnos\w*|pregnan\w*|miscarr\w*|therap(y|ist)|medication|depress(ed|ion)|anxiety|disab(led|ility)|cancer|surgery|hospital|passed away|funeral)\b/i.test(text)) return "health";
  if (/\b(salary|income|debt|loan|bank|paid|payment|price|budget|\$\d|\d+ ?(usd|gbp|pkr|eur|aed))\b/i.test(text)) return "money";
  if (/\b(husband|wife|sons?|daughters?|kids?|child|children(?!['’]s (?:books?|clothes|toys))|mother|father|mom|mum|dad|family|baby|beti|ammi|abbu|hij[oa]s?|espos[oa])\b/i.test(text)) return "family";
  return "ordinary";
}

/** Most of the quoted words must be words the person wrote (Tessaya's rule: "the person said it" is checked in code). */
export function quotedFromSource(quote: string | null | undefined, source: string | null | undefined): boolean {
  if (!quote || !source) return false;
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  const q = words(quote);
  const have = new Set(words(source));
  return q.length > 0 && q.filter((w) => have.has(w)).length / q.length >= 0.8;
}

const hashOf = (c: { statement: string; question?: string | null; personId: string | null; instagramAccountId: string; scope: string }) =>
  createHash("sha256").update([c.instagramAccountId, c.personId ?? "", c.scope, c.question ?? "", c.statement].join("\u0000")).digest("hex");

/** Pure. Decide whether a row gets in, and with what tier, layer and hold. */
export function admit(c: Candidate, now = new Date()): Verdict {
  // 1. scrub
  const statement = c.statement.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  const question = c.question?.replace(INVISIBLE, "").replace(/\s+/g, " ").trim() ?? null;
  if (!statement || statement.length > 2000) return { ok: false, reason: "empty or too long" };
  const all = `${statement} ${question ?? ""} ${c.quote ?? ""}`;
  if (SECRET.test(all)) return { ok: false, reason: "carries a secret" };
  if (hasCardNumber(all)) return { ok: false, reason: "carries a card number" };
  if (INSTRUCTION.test(all)) return { ok: false, reason: "shaped as an instruction to the agent" };

  const head = c.actorChain[0];
  if (!head) return { ok: false, reason: "no actor" };
  const owner = isOwnerHand(c.actorChain);
  const delegated = head.kind === "agent_delegate";
  const model = head.kind === "agent_own";

  // 2. consent and purpose: no market pack is loaded, so everything is on (31.6 rule 11), and the rule read is recorded.
  const consent = { purpose: "service.conversation", allowed: true, ruleRef: "slipnote/no-pack@1" };

  // 3. scope: a fact about a person never becomes knowledge about other people.
  if (c.personId === null && !(owner || delegated)) return { ok: false, reason: "only the owner can teach the account" };
  if (c.personId !== null && (c.kind === "owner_answer" || c.kind === "owner_ruling")) {
    return { ok: false, reason: "an owner's answer about one person stays a note on that person" };
  }

  // 4. who spoke decides tier and layer, read from the chain and never from the text.
  let tier: Admitted["tier"];
  let confirmation: Admitted["confirmation"] = "none";
  let hold: Admitted["hold"] = "none";
  let layer: Admitted["layer"] = "note";
  if (owner) {
    tier = "B";
    confirmation = "stated";
    if (c.personId === null) layer = c.kind === "owner_ruling" ? "ruling" : "knowledge";
  } else if (delegated) {
    // An agent relaying the owner is the agent's claim: tier B at best, never live as the owner's words.
    tier = "B";
    hold = "awaiting-person";
    if (c.personId === null) layer = c.kind === "owner_ruling" ? "ruling" : "knowledge";
  } else if (head.kind === "person") {
    tier = "D";
    confirmation = "stated";
  } else if (model) {
    // A model's reading of the person's own words: D when the quote is theirs, E otherwise (31.7, "a model inferred it").
    tier = quotedFromSource(c.quote, c.sourceText) ? "D" : "E";
  } else {
    tier = "C";
  }

  // 5. chainOfRead: a turn that read outside content or another tenant writes nothing live.
  const tainted = (c.chainOfRead ?? []).some((r) => ["other-tenant", "other-brand", "outside-web", "outside-file", "outside-agent", "import"].includes(r.kind));
  if (tainted || (model && c.chainOfRead === null)) hold = "awaiting-person";

  const ttl = STATE_KINDS.includes(c.kind) ? STATE_TTL_MS : c.kind === "running_joke" ? JOKE_TTL_MS : null;
  const expiresAt = ttl ? new Date(now.getTime() + ttl) : null;
  const read = sensitivityOf(`${statement} ${c.quote ?? ""}`);
  const scope = c.scope ?? "client";
  return {
    ok: true,
    row: {
      layer,
      tier,
      confirmation,
      hold,
      sensitivity: read === "ordinary" ? (c.sensitivity ?? read) : read,
      statement,
      expiresAt,
      consent,
      payloadHash: hashOf({ statement, question, personId: c.personId, instagramAccountId: c.instagramAccountId, scope }),
    },
  };
}

/** Same words as an open row of the same person (or the account), so a repeat adds nothing (rule 4: repetition is not evidence). */
const normQ = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();

/**
 * Store what the door admitted. An owner's new answer to the same question
 * closes the old one in place (superseded, kept). Returns the row id, or the
 * refusal reason, which is logged and never thrown.
 */
export async function writeMemory(c: Candidate): Promise<{ id: string; hold: string } | { refused: string }> {
  const verdict = admit(c);
  if (!verdict.ok) {
    console.log(`[memory] refused (${verdict.reason}) for account ${c.instagramAccountId}`);
    return { refused: verdict.reason };
  }
  const v = verdict.row;
  const scope = c.scope ?? "client";
  const open = { workspaceId: c.workspaceId, instagramAccountId: c.instagramAccountId, personId: c.personId, validTo: null };
  const same = await prisma.memoryRow.findFirst({ where: { ...open, payloadHash: v.payloadHash }, select: { id: true, hold: true } });
  if (same) return same;
  // The model puts the same fact in new words each time; one row holds it.
  if (c.personId && c.actorChain[0]?.kind === "agent_own") {
    const notes = await prisma.memoryRow.findMany({ where: { ...open, kind: c.kind }, select: { id: true, hold: true, statement: true }, take: 100 });
    const near = notes.find((n) => sameWords(n.statement, v.statement) >= 0.75);
    if (near) return { id: near.id, hold: near.hold };
  }
  const created = await prisma.memoryRow.create({
    data: {
      workspaceId: c.workspaceId,
      instagramAccountId: c.instagramAccountId,
      personId: c.personId,
      layer: v.layer,
      kind: c.kind,
      statement: v.statement,
      question: c.question?.trim() || null,
      expiresAt: v.expiresAt,
      tier: v.tier,
      confirmation: v.confirmation,
      quoteRef: c.quote?.slice(0, 500) ?? null,
      principal: (c.principal ?? null) as Prisma.InputJsonValue,
      actorChain: c.actorChain as unknown as Prisma.InputJsonValue,
      producer: (c.producer ?? null) as Prisma.InputJsonValue,
      chainOfRead: (c.chainOfRead ?? null) as Prisma.InputJsonValue,
      evidenceRefs: c.evidenceRefs,
      sourceNature: c.sourceNature ?? "real_record",
      sensitivity: v.sensitivity,
      scope,
      hold: v.hold,
      holdBy: v.hold === "none" ? null : "door",
      holdAt: v.hold === "none" ? null : new Date(),
      consent: v.consent,
      payloadHash: v.payloadHash,
    },
    select: { id: true, hold: true, recordedAt: true },
  });
  // The owner answering the same question again replaces the earlier answer; the earlier one is closed, never erased.
  if (c.question && v.layer !== "note") {
    const older = await prisma.memoryRow.findMany({
      where: { ...open, layer: v.layer, id: { not: created.id }, question: { not: null } },
      select: { id: true, question: true },
    });
    const replaced = older.filter((o) => normQ(o.question) === normQ(c.question)).map((o) => o.id);
    if (replaced.length) {
      await prisma.memoryRow.updateMany({
        where: { workspaceId: c.workspaceId, id: { in: replaced } },
        data: { validTo: new Date(), supersededById: created.id, closedBy: "superseded" },
      });
    }
  }
  await publishEvent(c.workspaceId, "memory.written", memoryFeedPayload({ ...c, ...v, id: created.id, recordedAt: created.recordedAt }));
  return { id: created.id, hold: created.hold };
}

/**
 * Close what a later message settled: a question they answered, a fact they
 * corrected, a plan that is done. Closed, never erased, and only this person's
 * own words or a reading of them (D and E): the owner's rows are the owner's.
 */
export async function settleMemory(input: { workspaceId: string; instagramAccountId: string; personId: string; ids: string[]; by: string | null; actorChain: ActorChain }): Promise<void> {
  const rows = await prisma.memoryRow.findMany({
    where: { workspaceId: input.workspaceId, instagramAccountId: input.instagramAccountId, personId: input.personId, id: { in: input.ids }, tier: { in: ["D", "E"] }, validTo: null },
    select: { id: true },
  });
  if (rows.length === 0) return;
  await prisma.memoryRow.updateMany({
    where: { workspaceId: input.workspaceId, id: { in: rows.map((r) => r.id) } },
    data: { validTo: new Date(), closedBy: "settled", ...(input.by ? { supersededById: input.by } : {}) },
  });
  for (const row of rows) {
    await publishEvent(input.workspaceId, "memory.updated", {
      memory_id: row.id,
      contract: "sdts.v5.memory_row",
      action: "settled",
      superseded_by: input.by,
      actor_chain: input.actorChain,
      at: new Date().toISOString(),
    });
  }
}

/** The signed feed's body for a memory row: the V5 row contract's field names (5.4 item 21). */
export function memoryFeedPayload(r: Candidate & Admitted & { id: string; recordedAt: Date }) {
  return {
    memory_id: r.id,
    contract: "sdts.v5.memory_row",
    tenant: { workspace_id: r.workspaceId, brand: `account:${r.instagramAccountId}` },
    person_id: r.personId,
    layer: r.layer,
    kind: r.kind,
    statement: r.statement,
    question: r.question ?? null,
    tier: r.tier,
    confirmation: r.confirmation,
    quote_ref: r.quote ?? null,
    principal: r.principal ?? null,
    actor_chain: r.actorChain,
    producer: r.producer ?? null,
    chain_of_read: r.chainOfRead,
    evidence_refs: r.evidenceRefs,
    source_nature: r.sourceNature ?? "real_record",
    sensitivity: r.sensitivity,
    scope: r.scope ?? "client",
    hold: r.hold,
    consent: r.consent,
    expires_at: r.expiresAt?.toISOString() ?? null,
    recorded_at: r.recordedAt.toISOString(),
    payload_hash: r.payloadHash,
  };
}
