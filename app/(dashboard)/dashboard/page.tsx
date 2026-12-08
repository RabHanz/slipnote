"use client";

/**
 * Today
 *
 * What happened this week in one sentence, what needs the owner, a 14-day
 * chart of notes sent, and the latest comment-to-DM exchanges.
 */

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
  recentLogs: Array<{
    id: string;
    commenterName: string | null;
    commentText: string;
    matchedKeyword: string | null;
    status: string;
    createdAt: string;
    automation: { name: string };
  }>;
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

function ago(iso: string): string {
  const minutes = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60_000),
  );
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

const outcome: Record<string, { label: string; tone: string }> = {
  SENT: { label: "note sent", tone: "text-foreground" },
  PENDING: { label: "sending", tone: "text-muted" },
  FAILED: { label: "failed", tone: "text-accent" },
};

export default function TodayPage() {
  const [stats, setStats] = useState<TodayStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedAccountId, setSelectedAccountId] = useState("all");

  useEffect(() => {
    const params = new URLSearchParams();
    if (selectedAccountId !== "all")
      params.set("instagramAccountId", selectedAccountId);
    fetch(`/api/dashboard/stats${params.size ? `?${params}` : ""}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.success) setStats(data.data);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [selectedAccountId]);

  if (loading || !stats) {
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

  const needs = needsYou(stats);

  return (
    <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[1.6fr_1fr]">
      <section className="min-w-0 max-lg:contents">
        <div className="max-lg:order-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="label-mono">
              Last 7 days
            </p>
            {stats.instagramAccounts.length > 1 && (
              <AccountSelect
                accounts={stats.instagramAccounts}
                value={selectedAccountId}
                onChange={(id) => {
                  setLoading(true);
                  setSelectedAccountId(id);
                }}
              />
            )}
          </div>
          <Lede stats={stats} />
        </div>

        <div className="min-w-0 max-lg:order-3">
          <Chart days={stats.days} />

          <h2 className="label-mono mt-12 border-b border-foreground pb-2">
            Latest comments
          </h2>
          {stats.recentLogs.length === 0 ? (
            <p className="py-6 text-sm text-muted">
              When someone comments one of your keywords, the comment and the
              note it got show up here.
            </p>
          ) : (
            <ol>
              {stats.recentLogs.slice(0, 8).map((log) => {
                const o = outcome[log.status] ?? {
                  label: "skipped",
                  tone: "text-muted",
                };
                return (
                  <li
                    key={log.id}
                    className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-0.5 border-b border-border py-3 sm:grid-cols-[minmax(0,1.2fr)_1.25rem_minmax(0,1fr)_2.5rem]"
                  >
                    <p className="min-w-0 truncate">
                      <span className="font-display text-lg">
                        &ldquo;{log.commentText}&rdquo;
                      </span>{" "}
                      <span className="text-sm text-muted">
                        @{log.commenterName ?? "someone"}
                      </span>
                    </p>
                    <span
                      aria-hidden="true"
                      className="hidden text-accent sm:block"
                    >
                      →
                    </span>
                    <p
                      className={`min-w-0 truncate text-sm ${o.tone} max-sm:order-3 max-sm:col-span-2`}
                    >
                      {log.automation.name}, {o.label}
                    </p>
                    <span className="label-mono text-right">
                      {ago(log.createdAt)}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
          <Link
            href="/logs"
            className="mt-3 inline-block text-sm text-accent hover:underline"
          >
            Every comment and what it got
          </Link>
        </div>
      </section>

      <aside className="min-w-0 max-lg:contents">
        <div className="max-lg:order-2">
          <h2 className="label-mono border-b border-foreground pb-2">
            Needs you
          </h2>
          {needs.length === 0 ? (
            <p className="py-4 text-sm text-muted">
              Nothing right now.{" "}
              {plural(stats.activeAutomations, "keyword is", "keywords are")}{" "}
              listening.
            </p>
          ) : (
            <ul>
              {needs.map((n) => (
                <li key={n.href + n.text} className="border-b border-border">
                  <Link
                    href={n.href}
                    className="group flex items-baseline gap-4 py-4"
                  >
                    <span className="w-10 shrink-0 font-display text-4xl leading-none text-accent">
                      {n.figure}
                    </span>
                    <span className="text-sm text-foreground">
                      {n.text}{" "}
                      <span className="whitespace-nowrap text-accent group-hover:underline">
                        {n.action} →
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="max-lg:order-4">
          <h2 className="label-mono mt-10 border-b border-foreground pb-2 max-lg:mt-0">
            Keywords by notes sent
          </h2>
          {stats.topKeywords.length === 0 ? (
            <p className="py-4 text-sm text-muted">
              No keyword has matched a comment yet.
            </p>
          ) : (
            <ol>
              {stats.topKeywords.slice(0, 5).map((k) => {
                const top = stats.topKeywords[0]?.count || 1;
                return (
                  <li key={k.keyword} className="border-b border-border py-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-mono text-sm tracking-wide">
                        {k.keyword}
                      </span>
                      <span className="font-display text-xl">{k.count}</span>
                    </div>
                    <div className="mt-1.5 h-1 bg-surface-hover">
                      <div
                        className="h-1 bg-foreground"
                        style={{ width: `${(k.count / top) * 100}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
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
      {plural(matched, "person", "people")} commented a keyword.{" "}
      <span className="text-accent">{sent} got their note.</span>{" "}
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

