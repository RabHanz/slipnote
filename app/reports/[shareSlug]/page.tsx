import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCampaignReportBySlug } from "@/lib/reports/data";

/**
 * A campaign's read-only report, opened from a link the owner shares with a
 * client. It is public to anyone holding the link, so it is never indexed.
 */

type Report = NonNullable<Awaited<ReturnType<typeof getCampaignReportBySlug>>>;
type Props = { params: Promise<{ shareSlug: string }> };

const NOT_INDEXED = { index: false, follow: false };
const CARD = "border border-border bg-white/[0.035]";
const PANEL = `${CARD} p-4 sm:p-6`;
const EYEBROW = "text-xs font-semibold uppercase tracking-wide text-muted";
const PANEL_TITLE = "text-xl font-black text-foreground";
/** A quiet day still shows a sliver, so the chart reads as seven days. */
const MIN_BAR_PERCENT = 4;

async function loadReport(params: Props["params"]) {
  return getCampaignReportBySlug((await params).shareSlug);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const report = await loadReport(params);
  if (!report) return { title: "Report Not Found", robots: NOT_INDEXED };
  const { name } = report.campaign;
  return {
    title: `${name} Campaign Report`,
    description: `Read-only Instagram comment-to-DM campaign report for ${name}.`,
    robots: NOT_INDEXED,
  };
}

export default async function ReportPage({ params }: Props) {
  const report = await loadReport(params);
  if (!report) notFound();

  return (
    <main className="min-h-screen bg-background text-foreground">
      <ReportHeader report={report} />
      <section className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-6 lg:px-8">
        <Metrics metrics={report.metrics} />
        <div className="mt-8 grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
          <LastSevenDays report={report} />
          <aside className="space-y-6">
            <TopKeywords keywords={report.topKeywords} />
            <TrackedLinks links={report.trackedLinks} />
          </aside>
        </div>
        <CampaignSetup campaign={report.campaign} />
        {report.branded && (
          <footer className="mt-8 border-t border-border pt-6 text-center text-xs text-muted">
            Built with Slipnote, the Instagram comment-to-DM campaign OS.
          </footer>
        )}
      </section>
    </main>
  );
}

/** "Dec 14, 2026", or "No sends yet" for a date that never happened. */
function shortDate(date: Date | null): string {
  return date ? date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "No sends yet";
}

function ReportHeader({ report }: { report: Report }) {
  const { campaign } = report;
  const facts = [`@${campaign.instagramUsername}`, campaign.goal, campaign.isActive ? "Active campaign" : "Paused campaign"];
  return (
    <section className="border-b border-white/10 bg-zinc-950/70">
      <div className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
          <div>
            <p className="text-sm font-bold uppercase tracking-wide text-cyan-200">Client campaign report</p>
            <h1 className="mt-4 max-w-3xl text-4xl font-black leading-tight text-foreground sm:text-5xl">
              {campaign.name}
            </h1>
            <div className="mt-5 flex flex-wrap items-center gap-2 text-sm text-muted">
              {joinWithDots(facts.filter(Boolean))}
            </div>
          </div>

          <div className={`${CARD} p-4 text-sm text-muted md:min-w-64`}>
            <p className={EYEBROW}>Workspace</p>
            <p className="mt-2 font-bold text-foreground">{report.workspace.name}</p>
            <p className="mt-4 text-xs text-muted">Generated {shortDate(report.generatedAt)}</p>
            {report.branded && (
              <Link
                href="/"
                className="mt-4 inline-flex items-center justify-center border border-cyan-200/20 bg-cyan-300/10 px-3 py-2 text-xs font-semibold text-cyan-100 transition hover:border-cyan-200/40"
              >
                Powered by Slipnote
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Each fact in its own span, a "·" span between them. */
function joinWithDots(facts: ReactNode[]) {
  return facts.flatMap((fact, index) => [
    ...(index > 0 ? [<span key={`dot-${index}`}>·</span>] : []),
    <span key={index}>{fact}</span>,
  ]);
}

function Metrics({ metrics }: { metrics: Report["metrics"] }) {
  const cards: [label: string, value: string | number, helper: string][] = [
    ["DMs sent", metrics.sent, "Private replies successfully sent."],
    ["Skipped", metrics.skipped, "Duplicates, limits, or no-send outcomes."],
    ["Failed", metrics.failed, "Replies that need operational review."],
    ["Clicks", metrics.clicks, "Tracked link visits from replies."],
    ["CTR", `${metrics.ctr}%`, "Clicks divided by sent replies."],
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {cards.map(([label, value, helper]) => (
        <div key={label} className={`${CARD} p-5`}>
          <p className={EYEBROW}>{label}</p>
          <p className="mt-3 text-3xl font-black tracking-tight text-foreground">{value}</p>
          <p className="mt-2 text-xs leading-5 text-muted">{helper}</p>
        </div>
      ))}
    </div>
  );
}

/** Sent and clicked per day, side by side, scaled to the busiest number of the week. */
function LastSevenDays({ report }: { report: Report }) {
  const peak = Math.max(1, ...report.daily.flatMap((day) => [day.sent, day.clicks]));
  const bar = (value: number) => ({ height: `${Math.max((value / peak) * 100, MIN_BAR_PERCENT)}%` });
  return (
    <section className={PANEL}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className={PANEL_TITLE}>Last 7 Days</h2>
          <p className="mt-2 text-sm text-muted">Sent replies and tracked clicks by day.</p>
        </div>
        <p className="text-xs text-muted">Last send: {shortDate(report.metrics.latestSentAt)}</p>
      </div>
      <div className="mt-8 grid h-56 grid-cols-7 items-end gap-1.5 sm:gap-3">
        {report.daily.map((day) => (
          <div key={day.date} className="flex h-full flex-col justify-end gap-2">
            <div className="flex min-h-0 flex-1 items-end gap-1">
              <div className="w-full bg-cyan-300/75" style={bar(day.sent)} title={`${day.sent} sent`} />
              <div className="w-full bg-emerald-300/75" style={bar(day.clicks)} title={`${day.clicks} clicks`} />
            </div>
            <p className="truncate text-center text-[11px] text-muted">{day.date}</p>
          </div>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap gap-4 text-xs text-muted">
        <LegendSwatch colour="bg-cyan-300">Sent replies</LegendSwatch>
        <LegendSwatch colour="bg-emerald-300">Link clicks</LegendSwatch>
      </div>
    </section>
  );
}

function LegendSwatch({ colour, children }: { colour: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`h-2 w-2 ${colour}`} />
      {children}
    </span>
  );
}

function TopKeywords({ keywords }: { keywords: Report["topKeywords"] }) {
  return (
    <section className={PANEL}>
      <h2 className={PANEL_TITLE}>Top Keywords</h2>
      <div className="mt-5 space-y-3">
        {keywords.length === 0 && <p className="text-sm text-muted">No matched keyword data yet.</p>}
        {keywords.map(({ keyword, count }) => (
          <div
            key={keyword}
            className="flex items-center justify-between gap-4 border-b border-border pb-3 last:border-0 last:pb-0"
          >
            <span className="text-sm font-semibold text-foreground">{keyword}</span>
            <span className="text-sm text-muted">{count}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function TrackedLinks({ links }: { links: Report["trackedLinks"] }) {
  return (
    <section className={PANEL}>
      <h2 className={PANEL_TITLE}>Tracked Links</h2>
      <div className="mt-5 space-y-3">
        {links.length === 0 && <p className="text-sm text-muted">This campaign does not have a tracked link.</p>}
        {links.map((link) => (
          <div key={link.slug} className="flex items-center justify-between gap-4">
            <span className="min-w-0 truncate text-sm text-muted">{link.destinationHost}</span>
            <span className="text-sm font-semibold text-foreground">{link.clicks}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function CampaignSetup({ campaign }: { campaign: Report["campaign"] }) {
  return (
    <section className={`mt-8 ${PANEL}`}>
      <h2 className={PANEL_TITLE}>Campaign Setup</h2>
      <div className="mt-5 grid gap-5 md:grid-cols-3">
        <div>
          <p className={EYEBROW}>Keywords</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {campaign.keywords.map((keyword) => (
              <span
                key={keyword}
                className="border border-white/10 bg-zinc-950 px-2 py-1 text-xs font-semibold text-zinc-300"
              >
                {keyword}
              </span>
            ))}
          </div>
        </div>
        <div>
          <p className={EYEBROW}>Created</p>
          <p className="mt-3 text-sm text-muted">{shortDate(campaign.createdAt)}</p>
        </div>
        <div>
          <p className={EYEBROW}>Source post</p>
          {campaign.postUrl ? (
            <a
              href={campaign.postUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex text-sm font-semibold text-cyan-200 transition hover:text-cyan-100"
            >
              View Instagram post
            </a>
          ) : (
            <p className="mt-3 text-sm text-muted">Not attached</p>
          )}
        </div>
      </div>
    </section>
  );
}
