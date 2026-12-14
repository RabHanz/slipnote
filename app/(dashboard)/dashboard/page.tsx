"use client";

import ActivityThreads, { type ActivityThread } from "@/components/activity-threads";
import Link from "next/link";
import { useEffect, useState } from "react";
import AccountSelect, { type AccountOption } from "@/components/account-select";
import { needsYou } from "@/lib/today";

interface Day {
  date: string;
  sent: number;
  failed: number;
  matched: number;
}

interface TodayStats {
  userName: string | null;
  activeAutomations: number;
  totalAutomations: number;
  dmsFailedMonth: number;
  instagramAccounts: (AccountOption & {
    tokenExpiresAt?: string | null;
    webhookSubscribed?: boolean;
  })[];
  topKeywords: { keyword: string; count: number }[];
  days: Day[];
  week: {
    matched: number;
    sent: number;
    failed: number;
    clicks: number;
    leads: number;
  };
  pendingApprovals: number;
  activity: ActivityThread[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const TOP_KEYWORDS_SHOWN = 5;

/**
 * The stats for the chosen account and activity filter. A late answer for a
 * choice already left is dropped, so switching quickly can't show the wrong
 * account. `failed` is set when the first load gets no stats.
 */
function useTodayStats(accountId: string, commentsOnly: boolean) {
  const [stats, setStats] = useState<TodayStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams();
    if (accountId !== "all") query.set("instagramAccountId", accountId);
    if (commentsOnly) query.set("only", "comments");
    fetch(`/api/dashboard/stats${query.size ? `?${query}` : ""}`)
      .then((r) => r.json())
      .then((reply) => {
        if (!current) return;
        if (reply.success) setStats(reply.data);
        setFailed(!reply.success);
      })
      .catch((error) => {
        console.error(error);
        if (current) setFailed(true);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [accountId, commentsOnly]);

  return { stats, loading, failed, setLoading };
}

/** Today: the week in one sentence, what needs the owner, a 14-day chart and the latest exchanges. */
export default function TodayPage() {
  const [accountId, setAccountId] = useState("all");
  const [commentsOnly, setCommentsOnly] = useState(false);
  const { stats, loading, failed, setLoading } = useTodayStats(accountId, commentsOnly);

  if (!loading && !stats && failed) {
    return <p className="py-10 text-sm text-error">Today&rsquo;s numbers could not be loaded. Refresh the page to try again.</p>;
  }
  if (loading || !stats) return <Skeleton />;

  return (
    <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[1.6fr_1fr]">
      <section className="min-w-0 max-lg:contents">
        <div className="max-lg:order-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="label-mono">Last 7 days</p>
            {stats.instagramAccounts.length > 1 && (
              <AccountSelect
                accounts={stats.instagramAccounts}
                value={accountId}
                onChange={(id) => {
                  setLoading(true);
                  setAccountId(id);
                }}
              />
            )}
          </div>
          <Lede stats={stats} />
        </div>

        <div className="min-w-0 max-lg:order-3">
          <Chart days={stats.days} />
          <ActivityThreads threads={stats.activity} commentsOnly={commentsOnly} onCommentsOnly={setCommentsOnly} />
          <Link href="/logs" className="mt-3 inline-block text-sm text-accent hover:underline">
            Every delivery, with its reason
          </Link>
        </div>
      </section>

      <aside className="min-w-0 max-lg:contents">
        <div className="max-lg:order-2">
          <NeedsYou stats={stats} />
        </div>
        <div className="max-lg:order-4">
          <TopKeywords keywords={stats.topKeywords} />
          <Link
            href="/campaigns/new"
            className="mt-6 inline-block rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
          >
            New keyword
          </Link>
        </div>
      </aside>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-10 lg:grid-cols-[1.6fr_1fr]" aria-busy="true">
      <div className="space-y-4">
        <div className="h-12 w-4/5 bg-surface-hover" />
        <div className="h-12 w-3/5 bg-surface-hover" />
        <div className="mt-8 h-48 bg-surface-hover/60" />
      </div>
      <div className="h-64 bg-surface-hover/60" />
    </div>
  );
}

function NeedsYou({ stats }: { stats: TodayStats }) {
  const needs = needsYou(stats);
  return (
    <>
      <h2 className="label-mono border-b border-foreground pb-2">Needs you</h2>
      {needs.length === 0 ? (
        <p className="py-4 text-sm text-muted">
          Nothing right now. {plural(stats.activeAutomations, "keyword is", "keywords are")} listening.
        </p>
      ) : (
        <ul>
          {needs.map((need) => (
            <li key={need.href + need.text} className="border-b border-border">
              <Link href={need.href} className="group flex items-baseline gap-4 py-4">
                <span className="w-10 shrink-0 font-display text-4xl leading-none text-accent">{need.figure}</span>
                <span className="text-sm text-foreground">
                  {need.text} <span className="whitespace-nowrap text-accent group-hover:underline">{need.action} →</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The top keywords by notes sent, each with a bar against the busiest. */
function TopKeywords({ keywords }: { keywords: TodayStats["topKeywords"] }) {
  const busiest = keywords[0]?.count || 1;
  return (
    <>
      <h2 className="label-mono mt-10 border-b border-foreground pb-2 max-lg:mt-0">Keywords by notes sent</h2>
      {keywords.length === 0 ? (
        <p className="py-4 text-sm text-muted">No keyword has matched a comment yet.</p>
      ) : (
        <ol>
          {keywords.slice(0, TOP_KEYWORDS_SHOWN).map((k) => (
            <li key={k.keyword} className="border-b border-border py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-mono text-sm tracking-wide">{k.keyword}</span>
                <span className="font-display text-xl">{k.count}</span>
              </div>
              <div className="mt-1.5 h-1 bg-surface-hover">
                <div className="h-1 bg-foreground" style={{ width: `${(k.count / busiest) * 100}%` }} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function Lede({ stats }: { stats: TodayStats }) {
  const { matched, sent, clicks, leads } = stats.week;
  if (matched === 0) {
    return (
      <p className="mt-3 font-display text-4xl leading-[1.05] sm:text-6xl">
        No one has commented a keyword this week.{" "}
        <span className="text-muted">
          {stats.activeAutomations > 0
            ? `${plural(stats.activeAutomations, "keyword is", "keywords are")} listening.`
            : "Add a keyword to a post to start."}
        </span>
      </p>
    );
  }
  return (
    <p className="mt-3 font-display text-4xl leading-[1.05] sm:text-6xl">
      {plural(matched, "comment", "comments")} hit a keyword.{" "}
      <span className="text-accent">{plural(sent, "note", "notes")} went out.</span>{" "}
      {plural(clicks, "link was opened", "links were opened")}
      {leads > 0 ? `, ${plural(leads, "email", "emails")} came back.` : "."}
    </p>
  );
}

function Chart({ days }: { days: Day[] }) {
  const peak = Math.max(1, ...days.map((d) => d.sent + d.failed));
  const total = days.reduce((n, d) => n + d.sent, 0);
  const label = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(iso).toLocaleDateString(undefined, opts);

  return (
    <figure className="mt-10 max-lg:mt-0">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="label-mono !text-foreground">
          Notes sent, last 14 days
        </span>
        <span className="label-mono">
          {total} sent · <span className="text-accent">■</span> failed
        </span>
      </figcaption>
      <div className="relative mt-4 border-b-2 border-foreground">
        <span className="label-mono absolute -top-1 left-0">{peak}</span>
        <div
          className="absolute inset-x-0 top-2 border-t border-dashed border-border"
          aria-hidden="true"
        />
        <ol className="flex h-44 items-end gap-1 pl-8 sm:gap-2">
          {days.map((d, i) => {
            const today = i === days.length - 1;
            const name = label(d.date, {
              weekday: "long",
              day: "numeric",
              month: "short",
            });
            return (
              <li
                key={d.date}
                className="flex h-full min-w-0 flex-1 flex-col justify-end"
                aria-label={`${name}: ${d.sent} sent, ${d.failed} failed`}
                title={`${name}: ${d.sent} sent, ${d.failed} failed`}
              >
                <span className="mb-1 text-center font-mono text-[10px] text-muted">
                  {d.sent || ""}
                </span>
                {d.failed > 0 && (
                  <span
                    className="bg-accent"
                    style={{ height: `${(d.failed / peak) * 140}px` }}
                  />
                )}
                <span
                  className={today ? "bg-foreground/60" : "bg-foreground"}
                  style={{
                    height: `${Math.max((d.sent / peak) * 140, d.sent ? 2 : 0)}px`,
                  }}
                />
              </li>
            );
          })}
        </ol>
      </div>
      <ol className="mt-1.5 flex gap-1 pl-8 sm:gap-2" aria-hidden="true">
        {days.map((d, i) => (
          <li
            key={d.date}
            className="min-w-0 flex-1 text-center font-mono text-[10px] text-muted"
          >
            {i === days.length - 1
              ? "today"
              : i % 2 === 1
                ? ""
                : label(d.date, { day: "numeric" })}
          </li>
        ))}
      </ol>
    </figure>
  );
}

