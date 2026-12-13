"use client";

/**
 * Funnel: for each post, keyword, campaign, partner or link, how many people
 * reached each step and what they were worth. Below it, the trail: every
 * recorded event with where it came from. Pick a person to read their journey.
 * All three read the event spine (lib/spine), the same data agents get.
 */

import { useEffect, useState } from "react";
import AccountSelect, { type AccountOption } from "@/components/account-select";

type By = "post" | "keyword" | "campaign" | "partner" | "utm_content";
const BY: Array<{ id: By; label: string }> = [
  { id: "post", label: "Post" },
  { id: "keyword", label: "Keyword" },
  { id: "campaign", label: "Campaign" },
  { id: "partner", label: "Partner" },
  { id: "utm_content", label: "Link tag" },
];

interface Line {
  key: string;
  label: string | null;
  comments: number;
  matched: number;
  replies: number;
  dms: number;
  clicks: number;
  emails: number;
  leads: number;
  customers: number;
  revenue_cents: number;
  click_rate_pct: number | null;
}
interface TrailEvent {
  id: string;
  type: string;
  occurredAt: string;
  actor: string;
  origin: string;
  personId: string | null;
  keyword: string | null;
  mediaPermalink: string | null;
  partner: string | null;
  utmContent: string | null;
  valueCents: number | null;
  currency: string | null;
  data: { username?: string } | null;
}

const WORDS: Record<string, string> = {
  "comment.received": "commented",
  "comment.matched": "commented a keyword",
  "message.received": "wrote",
  "message.matched": "wrote a keyword",
  "reply.sent": "got a public reply",
  "dm.sent": "got a DM",
  "dm.failed": "DM failed",
  "dm.skipped": "DM skipped",
  "button.tapped": "tapped a button",
  "follow.confirmed": "follows",
  "follow.missing": "does not follow yet",
  "slip.issued": "link made for them",
  "link.previewed": "link previewed by a machine",
  "link.clicked": "opened the link",
  "lead.captured": "gave an email or phone",
  "conversion.recorded": "converted",
  "message.sent": "got an answer",
  "escalation.opened": "needed you",
  "escalation.answered": "got your answer",
  "tool.called": "had a tool look something up",
  "tool.held": "asked for a tool, held for you",
  "person.merged": "matched to someone already known",
  "person.split": "separated from someone they were matched to",
};

const money = (cents: number, currency = "USD") =>
  new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const source = (e: TrailEvent) =>
  [e.keyword, e.mediaPermalink?.replace(/^https?:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, ""), e.partner && `via ${e.partner}`, e.utmContent]
    .filter(Boolean)
    .join(" · ");

export default function FunnelPage() {
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState("all");
  const [by, setBy] = useState<By>("post");
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<Line[] | null>(null);
  const [totals, setTotals] = useState<Line | null>(null);
  const [trail, setTrail] = useState<TrailEvent[] | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const [loaded, setJourney] = useState<{ person_id: string; identities: Array<{ kind: string; value: string }>; events: TrailEvent[] } | null>(null);
  // A journey fetched for someone else is not this person's: show loading until theirs arrives.
  const journey = loaded && loaded.person_id === person ? loaded : null;

  const account = accountId === "all" ? "" : `&instagramAccountId=${accountId}`;

  useEffect(() => {
    fetch("/api/instagram/accounts")
      .then((r) => r.json())
      .then((p) => p.success && setAccounts(p.data.instagramAccounts ?? []))
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    fetch(`/api/funnel?by=${by}&days=${days}${account}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => {
        setRows(p.success ? p.data.rows : []);
        setTotals(p.success ? p.data.totals : null);
      })
      .catch(() => setRows([]));
  }, [by, days, account]);

  useEffect(() => {
    fetch(`/api/events?limit=60${account}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => setTrail(p.success ? p.data : []))
      .catch(() => setTrail([]));
  }, [account]);

  useEffect(() => {
    if (!person) return;
    fetch(`/api/journey?person_id=${person}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => setJourney(p.success ? p.data : { person_id: person, identities: [], events: [] }))
      .catch(() => setJourney({ person_id: person, identities: [], events: [] }));
  }, [person]);

  const steps: Array<[keyof Line, string]> = [
    ["comments", "Commented"],
    ["replies", "Replied to"],
    ["dms", "Got the DM"],
    ["clicks", "Opened the link"],
    ["emails", "Gave an email"],
    ["leads", "Became a lead"],
    ["customers", "Bought"],
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Funnel</h1>
          <p className="max-w-2xl text-xs text-muted">
            People at each step, from the comment to the sale. A person who comments three times counts once, and a link
            fetched by Instagram&apos;s own preview is not a click. Leads and sales appear when your site reports them back.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-2 text-sm">
            <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Range</span>
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-foreground"
              data-testid="funnel-days"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
              <option value={365}>Last year</option>
            </select>
          </label>
          {accounts.length > 1 && <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} includeAll />}
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Group the funnel by">
        {BY.map((b) => (
          <button
            key={b.id}
            role="tab"
            aria-selected={by === b.id}
            onClick={() => setBy(b.id)}
            className={`rounded-full border px-3 py-1.5 text-sm ${by === b.id ? "border-foreground bg-foreground text-background" : "border-border text-muted hover:text-foreground"}`}
            data-testid={`funnel-by-${b.id}`}
          >
            {b.label}
          </button>
        ))}
      </div>

      {rows === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="rounded border border-border p-6 text-sm text-muted">
          Nothing recorded for this view yet. The first comment on a post with a live keyword starts it.
        </p>
      ) : (
        <div className="overflow-x-auto rounded border border-border">
          <table className="w-full text-left text-sm" data-testid="funnel-table">
            <thead className="border-b border-border text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">{BY.find((b) => b.id === by)?.label}</th>
                {steps.map(([, label]) => (
                  <th key={label} className="px-3 py-2 text-right font-medium">
                    {label}
                  </th>
                ))}
                <th className="px-3 py-2 text-right font-medium">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-border last:border-0">
                  <td className="max-w-xs truncate px-3 py-2 font-medium text-foreground">
                    {by === "post" && r.label ? (
                      <a href={r.label} target="_blank" rel="noreferrer" className="hover:underline">
                        {r.label.replace(/^https?:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, "")}
                      </a>
                    ) : (
                      (r.label ?? r.key)
                    )}
                  </td>
                  {steps.map(([field]) => (
                    <td key={field} className="px-3 py-2 text-right tabular-nums">
                      {(r[field] as number) || <span className="text-muted">0</span>}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-right font-medium tabular-nums">{r.revenue_cents ? money(r.revenue_cents) : <span className="text-muted">–</span>}</td>
                </tr>
              ))}
            </tbody>
            {totals && rows.length > 1 && (
              <tfoot className="border-t border-border text-xs text-muted">
                <tr>
                  <td className="px-3 py-2">All</td>
                  {steps.map(([field]) => (
                    <td key={field} className="px-3 py-2 text-right tabular-nums">
                      {totals[field] as number}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-right tabular-nums">{totals.revenue_cents ? money(totals.revenue_cents) : "–"}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      <section className="space-y-3">
        <h2 className="label-mono">{person ? "One person's journey" : "The trail: latest events and where each came from"}</h2>
        {person && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <button onClick={() => setPerson(null)} className="text-accent hover:underline">
              &larr; Back to the trail
            </button>
            {journey?.identities.map((i) => (
              <span key={`${i.kind}:${i.value}`} className="rounded-full border border-border px-2 py-0.5 text-xs text-muted">
                {i.kind === "igsid" ? "Instagram id" : i.kind}: {i.kind === "igsid" ? i.value.split(":")[1] : i.value}
              </span>
            ))}
          </div>
        )}
        {(() => {
          const list = person ? (journey?.events ?? null) : trail;
          if (list === null) return <p className="text-sm text-muted">Loading…</p>;
          if (list.length === 0) return <p className="rounded border border-border p-6 text-sm text-muted">No events yet.</p>;
          return (
            <ul className="divide-y divide-border rounded border border-border" data-testid="trail">
              {list.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <span className="w-40 shrink-0 text-xs text-muted">{when(e.occurredAt)}</span>
                  {e.personId && !person ? (
                    <button onClick={() => setPerson(e.personId)} className="font-medium text-foreground hover:underline">
                      {e.data?.username ? `@${e.data.username}` : "someone"}
                    </button>
                  ) : (
                    !person && <span className="text-muted">{e.actor === "system" ? "Slipnote" : "someone"}</span>
                  )}
                  <span className="text-foreground">
                    {WORDS[e.type] ?? e.type}
                    {e.valueCents !== null ? ` ${money(e.valueCents, e.currency ?? "USD")}` : ""}
                  </span>
                  <span className="text-xs text-muted">{source(e)}</span>
                  <span className="ml-auto text-xs text-muted" title="How Slipnote learned this">
                    {e.origin}
                  </span>
                </li>
              ))}
            </ul>
          );
        })()}
      </section>
    </div>
  );
}
