import { prisma } from "@/lib/db/client";

/**
 * The read side of the spine. Today, the Keywords list, People and the
 * Delivery log all take their numbers and their rows from here, with one
 * definition each, so two screens can never show two answers.
 *
 *   comments  comment.received             every comment Instagram sent us
 *   matched   comment.matched + message.matched   a comment or message a keyword answered
 *   replies   reply.sent                   public replies under a comment
 *   sent      dm.sent                      every DM that went (the first one and the link are two)
 *   failed    dm.failed                    one per failed attempt
 *   skipped   dm.skipped
 *   taps      button.tapped                a tap on a button in a DM; never a comment
 *   clicks    link.clicked                 a person opening a link; previews are not clicks
 *   leads     lead.captured                an email or phone typed in the DM
 */
export type Totals = {
  comments: number;
  matched: number;
  replies: number;
  sent: number;
  failed: number;
  skipped: number;
  taps: number;
  clicks: number;
  leads: number;
};

const COUNTS_AS: Record<string, keyof Totals> = {
  "comment.received": "comments",
  "comment.matched": "matched",
  "message.matched": "matched",
  "reply.sent": "replies",
  "dm.sent": "sent",
  "dm.failed": "failed",
  "dm.skipped": "skipped",
  "button.tapped": "taps",
  "link.clicked": "clicks",
  "lead.captured": "leads",
};
const COUNTED_TYPES = Object.keys(COUNTS_AS);

export const emptyTotals = (): Totals => ({ comments: 0, matched: 0, replies: 0, sent: 0, failed: 0, skipped: 0, taps: 0, clicks: 0, leads: 0 });

/** Pure: fold (type, n) rows into totals. */
export function tally(rows: Array<{ type: string; n: number }>, into: Totals = emptyTotals()): Totals {
  for (const row of rows) {
    const field = COUNTS_AS[row.type];
    if (field) into[field] += row.n;
  }
  return into;
}

type Scope = { workspaceId: string; since?: Date; instagramAccountId?: string | null };
const whereOf = (s: Scope) => ({
  workspaceId: s.workspaceId,
  type: { in: COUNTED_TYPES },
  ...(s.since ? { occurredAt: { gte: s.since } } : {}),
  ...(s.instagramAccountId ? { instagramAccountId: s.instagramAccountId } : {}),
});

export async function totals(scope: Scope): Promise<Totals> {
  const rows = await prisma.journeyEvent.groupBy({ by: ["type"], where: whereOf(scope), _count: { _all: true } });
  return tally(rows.map((r) => ({ type: r.type, n: r._count._all })));
}

/** Totals per campaign or per keyword. */
export async function totalsBy(field: "automationId" | "keyword", scope: Scope): Promise<Map<string, Totals>> {
  const rows = await prisma.journeyEvent.groupBy({
    by: [field, "type"],
    where: { ...whereOf(scope), [field]: { not: null } },
    _count: { _all: true },
  });
  const out = new Map<string, Totals>();
  for (const r of rows) {
    const key = r[field] as string;
    out.set(key, tally([{ type: r.type, n: r._count._all }], out.get(key) ?? emptyTotals()));
  }
  return out;
}

/** One Totals per day, oldest first, for `days` days ending today (server-local days, as the chart draws them). */
export async function dailyTotals(scope: Scope & { since: Date }, days: number): Promise<Array<{ date: string } & Totals>> {
  const events = await prisma.journeyEvent.findMany({ where: whereOf(scope), select: { type: true, occurredAt: true } });
  const out = Array.from({ length: days }, (_, i) => {
    const day = new Date(scope.since);
    day.setDate(day.getDate() + i);
    return { date: day.toISOString(), ...emptyTotals() };
  });
  for (const e of events) {
    const index = Math.floor((e.occurredAt.getTime() - scope.since.getTime()) / 86_400_000);
    tally([{ type: e.type, n: 1 }], out[Math.min(Math.max(index, 0), days - 1)]);
  }
  return out;
}

/* ------------------------------------------------------------------ activity */

export type ActivityRow = {
  id: string;
  type: string;
  occurredAt: Date;
  rootId: string | null;
  personId: string | null;
  automationId: string | null;
  keyword: string | null;
  mediaKind: string | null;
  mediaPermalink: string | null;
  partner: string | null;
  valueCents: number | null;
  currency: string | null;
  data: unknown;
};

/** What a step is, as a word for the eye: a filter chip and an icon hang off this. */
export type StepKind = "comment" | "message" | "reply" | "dm" | "tap" | "follow" | "click" | "email" | "conversion" | "problem";

const money = (cents: number, currency: string | null) => `${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)} ${currency ?? "USD"}`;

/** Pure: the plain label for one event. Returns null for events that are plumbing (slips, previews, merges, the match itself). */
export function describe(e: ActivityRow): { kind: StepKind; label: string; quote?: string } | null {
  const d = (e.data ?? {}) as Record<string, unknown>;
  const text = typeof d.comment_text === "string" ? d.comment_text : undefined;
  switch (e.type) {
    case "comment.received":
      return { kind: "comment", label: e.mediaKind === "live" ? "commented during a Live" : "commented", quote: text };
    case "message.received":
      return {
        kind: "message",
        label:
          d.kind === "story_reply"
            ? "replied to a story"
            : d.kind === "story_mention"
              ? "mentioned you in a story"
              : d.kind === "referral"
                ? `opened your link${e.partner ? ` (${e.partner})` : ""}`
                : d.kind === "ad"
                  ? "came from an ad"
                  : "sent a DM",
        quote: typeof d.text === "string" && d.text ? d.text : undefined,
      };
    case "message.sent":
      return { kind: "dm", label: d.by === "owner" ? "got your answer" : "got an answer", quote: typeof d.text === "string" ? d.text : undefined };
    case "escalation.opened":
      return { kind: "message", label: `needed you (${String(d.reason ?? "question").replace(/_/g, " ")})`, quote: typeof d.owner_question === "string" ? d.owner_question : undefined };
    case "escalation.answered":
      return { kind: "dm", label: d.status === "dismissed" ? "was set aside" : "got your answer", quote: typeof d.answer === "string" ? d.answer : undefined };
    case "tool.called":
      return { kind: "message", label: `had ${String(d.tool ?? "a tool")} looked up${d.status === "ok" ? "" : ` (${String(d.status)})`}` };
    case "tool.held":
      return { kind: "message", label: `asked for ${String(d.tool ?? "a tool")}: held for you` };
    case "reply.sent":
      return { kind: "reply", label: "got the public reply", quote: typeof d.text === "string" ? d.text : undefined };
    case "dm.sent":
      return { kind: "dm", label: d.step === "reveal" ? "got the link" : d.step === "files" ? "got the files" : "got the DM" };
    case "dm.failed":
      return { kind: "problem", label: `DM failed${typeof d.error === "string" && d.error ? `: ${d.error}` : ""}` };
    case "dm.skipped":
      return { kind: "problem", label: `DM not sent (${String(d.reason ?? "skipped").replace(/^SKIPPED_/, "").replace(/_/g, " ").toLowerCase()})` };
    case "button.tapped":
      return { kind: "tap", label: d.button === "files" ? "tapped Files" : "tapped the button" };
    case "follow.confirmed":
      return { kind: "follow", label: "follows you" };
    case "follow.missing":
      return { kind: "follow", label: "was asked to follow first" };
    case "link.clicked":
      return { kind: "click", label: "opened the link" };
    case "lead.captured":
      return { kind: "email", label: d.kind === "phone" ? "gave their phone number" : "gave their email" };
    case "conversion.recorded":
      return {
        kind: "conversion",
        label:
          d.kind === "purchase"
            ? `bought${e.valueCents ? ` (${money(e.valueCents, e.currency)})` : ""}`
            : d.kind === "lead"
              ? "became a lead"
              : d.kind === "booking"
                ? "booked a call"
                : d.kind === "email"
                  ? "signed up by email"
                  : "converted",
      };
    case "conversion.refunded":
      return { kind: "conversion", label: `got a refund${e.valueCents ? ` (${money(e.valueCents, e.currency)})` : ""}` };
    default:
      return null;
  }
}

export type Thread = {
  id: string;
  person_id: string | null;
  username: string | null;
  started_at: string;
  latest_at: string;
  /** What started it, in its own words. */
  kind: StepKind;
  label: string;
  quote: string | null;
  keyword: string | null;
  campaign_id: string | null;
  post_permalink: string | null;
  post_kind: string | null;
  steps: Array<{ id: string; kind: StepKind; label: string; quote: string | null; at: string }>;
};

/**
 * Pure: one thread per starting event, with everything that followed under
 * it, oldest step first; threads newest activity first. A tap, a DM or a
 * click is a step of the comment that started it, never a comment itself.
 */
export function threadsOf(events: ActivityRow[]): Thread[] {
  const byRoot = new Map<string, ActivityRow[]>();
  for (const e of events) {
    const root = e.rootId ?? e.id;
    byRoot.set(root, [...(byRoot.get(root) ?? []), e]);
  }
  const threads: Thread[] = [];
  for (const [rootId, rows] of byRoot) {
    rows.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id));
    const shown = rows.map((row) => ({ row, said: describe(row) })).filter((x): x is { row: ActivityRow; said: NonNullable<ReturnType<typeof describe>> } => x.said !== null);
    if (shown.length === 0) continue;
    const head = shown.find((x) => x.row.id === rootId) ?? shown[0];
    const username = rows.map((r) => (r.data as { username?: unknown } | null)?.username).find((u): u is string => typeof u === "string") ?? null;
    const pick = <K extends keyof ActivityRow>(field: K) => rows.map((r) => r[field]).find((v) => v !== null && v !== undefined) ?? null;
    threads.push({
      id: rootId,
      person_id: pick("personId") as string | null,
      username,
      started_at: rows[0].occurredAt.toISOString(),
      latest_at: rows[rows.length - 1].occurredAt.toISOString(),
      kind: head.said.kind,
      label: head.said.label,
      quote: head.said.quote ?? null,
      keyword: pick("keyword") as string | null,
      campaign_id: pick("automationId") as string | null,
      post_permalink: pick("mediaPermalink") as string | null,
      post_kind: pick("mediaKind") as string | null,
      steps: shown
        .filter((x) => x !== head)
        .map((x) => ({ id: x.row.id, kind: x.said.kind, label: x.said.label, quote: x.said.quote ?? null, at: x.row.occurredAt.toISOString() })),
    });
  }
  return threads.sort((a, b) => b.latest_at.localeCompare(a.latest_at));
}

const activitySelect = {
  id: true,
  type: true,
  occurredAt: true,
  rootId: true,
  personId: true,
  automationId: true,
  keyword: true,
  mediaKind: true,
  mediaPermalink: true,
  partner: true,
  valueCents: true,
  currency: true,
  data: true,
} as const;

const HIDDEN = ["slip.issued", "link.previewed", "person.merged", "person.split"];

/** The latest threads. `only: "comments"` is the plain list: comments alone, nothing under them. */
export async function activity(opts: { workspaceId: string; instagramAccountId?: string | null; limit?: number; only?: "comments" | null }) {
  const limit = opts.limit ?? 20;
  const scope = { workspaceId: opts.workspaceId, ...(opts.instagramAccountId ? { instagramAccountId: opts.instagramAccountId } : {}) };
  if (opts.only === "comments") {
    const comments = await prisma.journeyEvent.findMany({
      where: { ...scope, type: "comment.received" },
      select: activitySelect,
      orderBy: { occurredAt: "desc" },
      take: limit,
    });
    return threadsOf(comments.map((c) => ({ ...c, rootId: null })));
  }
  // The newest events name the threads that are alive; then each thread is read whole.
  const recent = await prisma.journeyEvent.findMany({
    where: { ...scope, type: { notIn: HIDDEN } },
    select: { id: true, rootId: true },
    orderBy: { occurredAt: "desc" },
    take: limit * 8,
  });
  const roots = [...new Set(recent.map((e) => e.rootId ?? e.id))].slice(0, limit);
  if (roots.length === 0) return [];
  const events = await prisma.journeyEvent.findMany({
    where: { workspaceId: opts.workspaceId, type: { notIn: HIDDEN }, OR: [{ id: { in: roots } }, { rootId: { in: roots } }] },
    select: activitySelect,
    orderBy: { occurredAt: "asc" },
    take: 2000,
  });
  return threadsOf(events);
}
