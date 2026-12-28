"use client";

/**
 * Funnel: for each post, keyword, campaign, partner or link, how many people
 * reached each step and what they were worth. Below it, the trail: every
 * recorded event with where it came from. Pick a person to open their page.
 * Both read the event spine (lib/spine), the same data agents get.
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import AccountSelect from "@/components/account-select";
import type { AccountOption } from "@/components/account-select";

type Grouping = "post" | "keyword" | "campaign" | "partner" | "utm_content";
const GROUPINGS: Array<{ id: Grouping; label: string }> = [
  { id: "post", label: "Post" },
  { id: "keyword", label: "Keyword" },
  { id: "campaign", label: "Campaign" },
  { id: "partner", label: "Partner" },
  { id: "utm_content", label: "Link tag" },
];

type Step = "comments" | "replies" | "dms" | "clicks" | "emails" | "leads" | "customers";
const STEPS: Array<[Step, string]> = [
  ["comments", "Commented"],
  ["replies", "Replied to"],
  ["dms", "Got the DM"],
  ["clicks", "Opened the link"],
  ["emails", "Gave an email"],
  ["leads", "Became a lead"],
  ["customers", "Bought"],
];

/** What Instagram says of the post itself. */
const POST_NUMBERS: Array<["reach" | "saved" | "shares", string]> = [
  ["reach", "Reach"],
  ["saved", "Saves"],
  ["shares", "Shares"],
];

type FunnelLine = Record<Step | "matched", number> & {
  key: string;
  label: string | null;
  click_rate_pct: number | null;
  revenue: Array<{ currency: string; cents: number }>;
  bought: Array<{ name: string; sales: number }>;
  keywords?: string[];
  reach?: { reach: number | null; saved: number | null; shares: number | null } | null;
};
interface SpineEvent {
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

/** How each event reads after the person's name. Unknown types show as they are. */
const EVENT_WORDS: Record<string, string> = {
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
  "conversion.refunded": "got a refund",
  "message.sent": "got an answer",
  "escalation.opened": "needed you",
  "escalation.answered": "got your answer",
  "tool.called": "had a tool look something up",
  "tool.held": "asked for a tool, held for you",
  "person.merged": "matched to someone already known",
  "person.split": "separated from someone they were matched to",
};

function formatMoney(cents: number, currency = "USD") {
  const fractionDigits = cents % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: fractionDigits }).format(cents / 100);
}
const formatTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
/** "/p/C1" from "https://www.instagram.com/p/C1/". */
const shortPostPath = (url: string) => url.replace(/^https?:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, "");
const cameFrom = (e: SpineEvent) =>
  [e.keyword, e.mediaPermalink && shortPostPath(e.mediaPermalink), e.partner && `via ${e.partner}`, e.utmContent].filter(Boolean).join(" · ");

/** One amount per currency; they are never added together. */
const formatRevenue = (revenue: FunnelLine["revenue"]) => revenue.map((m) => formatMoney(m.cents, m.currency)).join(" + ");
const formatBought = (bought: FunnelLine["bought"]) => bought.map((b) => (b.sales > 1 ? `${b.name} ×${b.sales}` : b.name)).join(", ");

/** GETs a spine read; anything but a successful reply becomes `fallback`. */
function loadInto<T>(url: string, onLoad: (data: T) => void, fallback: T) {
  fetch(url, { cache: "no-store" })
    .then((r) => r.json())
    .then((p) => onLoad(p.success ? p.data : fallback))
    .catch(() => onLoad(fallback));
}

export default function FunnelPage() {
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState("all");
  const [grouping, setGrouping] = useState<Grouping>("post");
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<FunnelLine[] | null>(null);
  const [totals, setTotals] = useState<FunnelLine | null>(null);
  const [trail, setTrail] = useState<SpineEvent[] | null>(null);

  const accountQuery = accountId === "all" ? "" : `&instagramAccountId=${accountId}`;

  useEffect(() => {
    fetch("/api/instagram/accounts")
      .then((r) => r.json())
      .then((p) => p.success && setAccounts(p.data.instagramAccounts ?? []))
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    let stale = false;
    const url = `/api/funnel?by=${grouping}&days=${days}${accountQuery}`;
    fetch(url, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => {
        if (stale) return;
        setRows(p.success ? p.data.rows : []);
        setTotals(p.success ? p.data.totals : null);
        // Instagram's own numbers take a call per post, so they fill in after the table is up.
        if (grouping === "post" && p.success && p.data.rows.length > 0) {
          loadInto<{ rows: FunnelLine[] } | null>(`${url}&reach=true`, (data) => !stale && data && setRows(data.rows), null);
        }
      })
      .catch(() => !stale && setRows([]));
    return () => {
      stale = true;
    };
  }, [grouping, days, accountQuery]);

  useEffect(() => loadInto(`/api/events?limit=60${accountQuery}`, setTrail, []), [accountQuery]);

  const groupLabel = GROUPINGS.find((g) => g.id === grouping)?.label;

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
        {GROUPINGS.map(({ id, label }) => {
          const chosen = grouping === id;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={chosen}
              onClick={() => setGrouping(id)}
              className={`rounded-full border px-3 py-1.5 text-sm ${chosen ? "border-foreground bg-foreground text-background" : "border-border text-muted hover:text-foreground"}`}
              data-testid={`funnel-by-${id}`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <FunnelTable rows={rows} totals={totals} groupLabel={groupLabel} linkPosts={grouping === "post"} />

      <section className="space-y-3">
        <h2 className="label-mono">The trail: latest events and where each came from</h2>
        <EventList events={trail} />
      </section>
    </div>
  );
}

function FunnelTable({ rows, totals, groupLabel, linkPosts }: { rows: FunnelLine[] | null; totals: FunnelLine | null; groupLabel?: string; linkPosts: boolean }) {
  if (rows === null) return <p className="text-sm text-muted">Loading…</p>;
  if (rows.length === 0) {
    return (
      <p className="rounded border border-border p-6 text-sm text-muted">
        Nothing recorded for this view yet. The first comment on a post with a live keyword starts it.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded border border-border">
      <table className="w-full text-left text-sm" data-testid="funnel-table">
        <thead className="border-b border-border text-xs text-muted">
          <tr>
            <th className="px-3 py-2 font-medium">{groupLabel}</th>
            {linkPosts && <th className="px-3 py-2 font-medium">Keyword</th>}
            {linkPosts &&
              POST_NUMBERS.map(([, label]) => (
                <th key={label} className="px-3 py-2 text-right font-medium">
                  {label}
                </th>
              ))}
            {STEPS.map(([, label]) => (
              <th key={label} className="px-3 py-2 text-right font-medium">
                {label}
              </th>
            ))}
            <th className="px-3 py-2 text-right font-medium">Revenue</th>
            <th className="px-3 py-2 font-medium">What they bought</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-b border-border last:border-0">
              <td className="max-w-xs truncate px-3 py-2 font-medium text-foreground">
                {linkPosts && row.label ? (
                  <a href={row.label} target="_blank" rel="noreferrer" className="hover:underline">
                    {shortPostPath(row.label)}
                  </a>
                ) : (
                  (row.label ?? row.key)
                )}
              </td>
              {linkPosts && <td className="px-3 py-2">{row.keywords?.join(", ") || <span className="text-muted">–</span>}</td>}
              {linkPosts &&
                POST_NUMBERS.map(([number]) => (
                  <td key={number} className="px-3 py-2 text-right tabular-nums">
                    {row.reach?.[number]?.toLocaleString() ?? <span className="text-muted">–</span>}
                  </td>
                ))}
              {STEPS.map(([step]) => (
                <td key={step} className="px-3 py-2 text-right tabular-nums">
                  {row[step] || <span className="text-muted">0</span>}
                </td>
              ))}
              <td className="px-3 py-2 text-right font-medium tabular-nums">
                {row.revenue.length ? formatRevenue(row.revenue) : <span className="text-muted">–</span>}
              </td>
              <td className="max-w-xs px-3 py-2">{row.bought.length ? formatBought(row.bought) : <span className="text-muted">–</span>}</td>
            </tr>
          ))}
        </tbody>
        {totals && rows.length > 1 && (
          <tfoot className="border-t border-border text-xs text-muted">
            <tr>
              <td className="px-3 py-2" colSpan={linkPosts ? 2 + POST_NUMBERS.length : 1}>
                All
              </td>
              {STEPS.map(([step]) => (
                <td key={step} className="px-3 py-2 text-right tabular-nums">
                  {totals[step]}
                </td>
              ))}
              <td className="px-3 py-2 text-right tabular-nums">{totals.revenue.length ? formatRevenue(totals.revenue) : "–"}</td>
              <td className="px-3 py-2">{formatBought(totals.bought) || "–"}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function EventList({ events }: { events: SpineEvent[] | null }) {
  if (events === null) return <p className="text-sm text-muted">Loading…</p>;
  if (events.length === 0) return <p className="rounded border border-border p-6 text-sm text-muted">No events yet.</p>;
  return (
    <ul className="divide-y divide-border rounded border border-border" data-testid="trail">
      {events.map((e) => (
        <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm">
          <span className="w-40 shrink-0 text-xs text-muted">{formatTime(e.occurredAt)}</span>
          <Who event={e} />
          <span className="text-foreground">
            {EVENT_WORDS[e.type] ?? e.type}
            {e.valueCents !== null ? ` ${formatMoney(e.valueCents, e.currency ?? "USD")}` : ""}
          </span>
          <span className="text-xs text-muted">{cameFrom(e)}</span>
          <span className="ml-auto text-xs text-muted" title="How Slipnote learned this">
            {e.origin}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Who({ event }: { event: SpineEvent }) {
  const { personId } = event;
  if (!personId) return <span className="text-muted">{event.actor === "system" ? "Slipnote" : "someone"}</span>;
  return (
    <Link href={`/people/${personId}`} className="font-medium text-foreground hover:underline">
      {event.data?.username ? `@${event.data.username}` : "someone"}
    </Link>
  );
}
