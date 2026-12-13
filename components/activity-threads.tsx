"use client";

/**
 * Latest activity as threads: the comment or message that started each one,
 * with everything that followed under it (the reply, the DM, a tap, a follow
 * check, a click, an email). A tap is shown as a tap, never as a comment.
 */

export interface ActivityStep {
  id: string;
  kind: string;
  label: string;
  quote: string | null;
  at: string;
}
export interface ActivityThread {
  id: string;
  username: string | null;
  started_at: string;
  latest_at: string;
  kind: string;
  label: string;
  quote: string | null;
  keyword: string | null;
  post_permalink: string | null;
  post_kind: string | null;
  steps: ActivityStep[];
}

const KIND_WORD: Record<string, string> = {
  comment: "Comment",
  message: "Message",
  reply: "Reply",
  dm: "DM",
  tap: "Tap",
  follow: "Follow",
  click: "Click",
  email: "Email",
  conversion: "Sale",
  problem: "Problem",
};

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const postName = (t: ActivityThread) =>
  t.post_permalink ? t.post_permalink.replace(/^https?:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, "") : null;

function Kind({ kind }: { kind: string }) {
  return (
    <span className={`label-mono w-16 shrink-0 ${kind === "problem" ? "text-error" : "text-muted"}`}>{KIND_WORD[kind] ?? kind}</span>
  );
}

export default function ActivityThreads({
  threads,
  commentsOnly,
  onCommentsOnly,
}: {
  threads: ActivityThread[];
  commentsOnly: boolean;
  onCommentsOnly: (value: boolean) => void;
}) {
  return (
    <div>
      <div className="mt-12 flex items-baseline justify-between gap-3 border-b border-foreground pb-2">
        <h2 className="label-mono">Latest activity</h2>
        <div className="flex gap-1 text-xs" role="group" aria-label="What to show">
          {[
            { on: false, text: "Everything" },
            { on: true, text: "Comments only" },
          ].map((o) => (
            <button
              key={o.text}
              aria-pressed={commentsOnly === o.on}
              onClick={() => onCommentsOnly(o.on)}
              className={`rounded-full border px-2.5 py-1 ${commentsOnly === o.on ? "border-foreground bg-foreground text-background" : "border-border text-muted hover:text-foreground"}`}
              data-testid={o.on ? "activity-comments-only" : "activity-everything"}
            >
              {o.text}
            </button>
          ))}
        </div>
      </div>
      {threads.length === 0 ? (
        <p className="py-6 text-sm text-muted">
          When someone comments or writes, it shows up here with everything that followed: the reply, the DM, a tap, a click.
        </p>
      ) : (
        <ol data-testid="activity">
          {threads.map((t) => (
            <li key={t.id} className="border-b border-border py-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <Kind kind={t.kind} />
                <p className="min-w-0 flex-1 truncate">
                  <span className="text-sm font-medium text-foreground">@{t.username ?? "someone"}</span>{" "}
                  <span className="text-sm text-muted">{t.label}</span>{" "}
                  {t.quote && <span className="font-display text-lg">&ldquo;{t.quote}&rdquo;</span>}
                </p>
                <span className="label-mono text-right">{ago(t.latest_at)}</span>
              </div>
              {(t.keyword || t.post_permalink) && (
                <p className="mt-0.5 pl-[4.75rem] text-xs text-muted">
                  {t.keyword && <span className="font-mono tracking-wide text-foreground">{t.keyword.toUpperCase()}</span>}
                  {t.keyword && t.post_permalink && " on "}
                  {t.post_permalink && (
                    <a href={t.post_permalink} target="_blank" rel="noreferrer" className="hover:underline">
                      {postName(t)}
                    </a>
                  )}
                </p>
              )}
              {t.steps.length > 0 && (
                <ol className="mt-2 space-y-1 border-l border-border pl-3 ml-[4.75rem]">
                  {t.steps.map((s) => (
                    <li key={s.id} className="flex items-baseline gap-3 text-sm">
                      <Kind kind={s.kind} />
                      <span className={`min-w-0 flex-1 truncate ${s.kind === "problem" ? "text-error" : "text-foreground"}`}>
                        {s.label}
                        {s.quote && <span className="text-muted"> &ldquo;{s.quote}&rdquo;</span>}
                      </span>
                      <span className="text-xs text-muted">{clock(s.at)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
