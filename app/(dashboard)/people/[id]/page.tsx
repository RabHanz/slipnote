"use client";

/**
 * One person: everything said both ways on one line of time, what is
 * remembered about them, and why each reply says what it says. Reached from
 * the funnel, the inbox and the replies waiting for an OK. The id "find" looks
 * them up by ?username= instead.
 */

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { Touch, Why } from "@/lib/person/conversation";

type Remembered = { id: string; kind: string; statement: string; quoteRef: string | null; tier: string; sensitivity: string; state: string; recordedAt: string; expiresAt: string | null; chainOfRead: { kind: string }[] | null };
type PersonData = {
  person_id: string;
  username: string | null;
  identities: { kind: string; value: string }[];
  accounts: { id: string; username: string }[];
  insights: { summary: string };
  memory: Remembered[];
  conversation: (Omit<Touch, "at"> & { at: string })[];
};
type Line = PersonData["conversation"][number];

const KIND: Record<string, string> = {
  fact: "Fact",
  preference: "Likes",
  intent: "Plan",
  state: "For now",
  stage: "For now",
  open_question: "Still open",
  running_joke: "Your joke",
  owner_answer: "Your note",
};
const PRIVATE_SUBJECT: Record<string, string> = { health: "Health", money: "Money", family: "Family", identifier: "Contact details" };
/** Enough to know them by; the rest folds, so the conversation is near on a phone. */
const FIRST_SHOWN = 4;
const WHERE: Record<string, string> = { comment: "comment", dm: "DM", story: "story" };

const dayOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function PersonPage() {
  const { id } = useParams<{ id: string }>();
  const query = useSearchParams().toString();
  const [person, setPerson] = useState<PersonData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetch(`/api/people/${id}${query ? `?${query}` : ""}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((p) => (p.success ? setPerson(p.data) : setError(p.error ?? "This person could not be loaded.")))
        .catch(() => setError("This person could not be loaded. Check your connection and try again.")),
    [id, query]
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div className="space-y-3">
        <p className="font-display text-2xl text-foreground">{error}</p>
        <Link href="/funnel" className="text-sm text-accent hover:underline">
          Back to the funnel
        </Link>
      </div>
    );
  }
  if (!person) return <p className="text-sm text-muted">Loading…</p>;

  const spoken = person.conversation.filter((t) => t.who !== "step");
  const theirs = spoken.filter((t) => t.who === "them").length;
  const others = person.identities.filter((i) => i.kind === "email" || i.kind === "phone");
  return (
    <div className="space-y-10">
      <header className="space-y-2 border-b-2 border-foreground pb-5">
        <h1 className="break-words font-display text-4xl text-foreground sm:text-5xl">{person.username ? `@${person.username}` : "Someone without a name yet"}</h1>
        <p className="max-w-2xl text-sm text-foreground">{person.insights.summary}</p>
        <p className="text-xs text-muted">
          {[`${count(theirs, "message")} from them, ${spoken.length - theirs} from you`, person.accounts.length > 1 && person.accounts.map((a) => `@${a.username}`).join(", "), ...others.map((i) => i.value)]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Memory rows={person.memory} onChange={load} />
        <Story lines={person.conversation} severalAccounts={person.accounts.length > 1} />
      </div>
    </div>
  );
}

function Memory({ rows, onChange }: { rows: Remembered[]; onChange: () => Promise<unknown> }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const open = rows.filter((m) => m.state === "live" || m.state.startsWith("held"));
  const past = rows.filter((m) => !open.includes(m) && m.statement !== "(forgotten)");

  const act = async (id: string, action: "forget" | "withhold" | "release") => {
    setSaving(id);
    setProblem(null);
    const reply = await fetch(`/api/memory/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) })
      .then((r) => r.json())
      .catch(() => null);
    if (!reply?.success) setProblem(reply?.error ?? "That was not saved. Try again.");
    else await onChange();
    setSaving(null);
  };

  const row = (m: Remembered) => (
    <li key={m.id} className="space-y-1.5 py-3" data-testid="memory-row">
      <p className="text-xs text-muted">
        {[
          KIND[m.kind] ?? m.kind,
          PRIVATE_SUBJECT[m.sensitivity] && `${PRIVATE_SUBJECT[m.sensitivity]}: never raised first in public`,
          m.chainOfRead?.some((r) => r.kind === "customer-message") && "from a DM, never used in public",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p className="text-sm text-foreground">{m.statement}</p>
      {m.quoteRef && <p className="border-l-2 border-border pl-2 text-xs text-muted">&ldquo;{m.quoteRef}&rdquo;</p>}
      <div className="flex flex-wrap items-center gap-x-4 text-xs">
        {m.state === "live" ? (
          <MemoryButton label="Don't use" disabled={saving === m.id} onClick={() => act(m.id, "withhold")} />
        ) : (
          <MemoryButton label="Use it again" disabled={saving === m.id} onClick={() => act(m.id, "release")} />
        )}
        <MemoryButton label="Forget" disabled={saving === m.id} onClick={() => act(m.id, "forget")} />
        <span className="ml-auto text-muted">
          {m.state === "live" ? (m.expiresAt ? `until ${dayOf(m.expiresAt)}` : `since ${dayOf(m.recordedAt)}`) : "Not used now"}
        </span>
      </div>
    </li>
  );

  return (
    <section className="space-y-3 lg:order-2" aria-labelledby="remembered">
      <h2 id="remembered" className="label-mono">
        What is remembered
      </h2>
      {problem && <p className="text-sm text-error">{problem}</p>}
      {open.length === 0 && <p className="text-sm text-muted">Nothing yet. It fills in when they say something about themselves.</p>}
      <ul className="divide-y divide-border border-y border-border">{open.slice(0, FIRST_SHOWN).map(row)}</ul>
      {open.length > FIRST_SHOWN && (
        <details className="text-sm">
          <summary className="cursor-pointer py-2 text-foreground">{open.length - FIRST_SHOWN} more</summary>
          <ul className="divide-y divide-border border-y border-border">{open.slice(FIRST_SHOWN).map(row)}</ul>
        </details>
      )}
      {past.length > 0 && (
        <details className="text-sm text-muted">
          <summary className="cursor-pointer py-2">No longer true or out of date ({past.length})</summary>
          <ul className="space-y-1.5">
            {past.map((m) => (
              <li key={m.id}>{m.statement}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function MemoryButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="min-h-11 text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground disabled:opacity-50 sm:min-h-0">
      {label}
    </button>
  );
}

function Story({ lines, severalAccounts }: { lines: Line[]; severalAccounts: boolean }) {
  return (
    <section className="min-w-0 space-y-3 lg:order-1" aria-labelledby="story">
      <h2 id="story" className="label-mono">
        Everything said, newest last
      </h2>
      {lines.length === 0 && <p className="text-sm text-muted">Nothing on record yet.</p>}
      <ol className="space-y-3">
        {lines.map((line, i) => {
          const day = dayOf(line.at);
          return (
            <li key={line.id} className="space-y-3">
              {(i === 0 || dayOf(lines[i - 1].at) !== day) && <p className="border-b border-border pb-1 pt-4 text-xs text-muted">{day}</p>}
              {line.who === "step" ? (
                <p className="text-center text-xs text-muted">
                  {line.words} · {timeOf(line.at)}
                </p>
              ) : (
                <Slip line={line} account={severalAccounts ? line.account : null} />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** One thing said: theirs on paper, ours in ink, as in the inbox. */
function Slip({ line, account }: { line: Line; account: string | null }) {
  const ours = line.who === "us";
  const label = [ours ? (line.byHand ? "You, by hand" : "Slipnote") : null, WHERE[line.where ?? ""], account && `@${account}`, timeOf(line.at)].filter(Boolean).join(" · ");
  return (
    <div className={`flex flex-col ${ours ? "items-end" : "items-start"}`}>
      <div className={`max-w-[85%] px-4 py-2.5 text-sm sm:max-w-[75%] ${ours ? "rounded-sm bg-foreground text-background" : "border border-border bg-surface text-foreground"} ${line.waiting ? "opacity-70" : ""}`}>
        <p className="whitespace-pre-wrap break-words">{line.words || "(no words)"}</p>
      </div>
      <p className="mt-1 text-xs text-muted">
        {label}
        {line.post && (
          <>
            {" · "}
            <a href={line.post} target="_blank" rel="noreferrer" className="underline decoration-border underline-offset-2 hover:decoration-foreground">
              the post
            </a>
          </>
        )}
      </p>
      {line.waiting && (
        <p className="max-w-[85%] text-xs text-error">{line.waiting.status === "FAILED" ? `Not posted yet. ${line.waiting.note ?? ""}` : "Waiting for your OK in the inbox."}</p>
      )}
      {line.why && <WhyNote why={line.why} />}
    </div>
  );
}

function WhyNote({ why }: { why: Why }) {
  const built = [
    why.remembered.length > 0 && `What it remembered: ${why.remembered.map((r) => r.replace(/\.$/, "")).join(" · ")}`,
    why.moments > 0 && `It read ${count(why.moments, "earlier moment")} with them.`,
    why.knowledge.length > 0 && `From your pages: ${why.knowledge.slice(0, 4).join(", ")}`,
    why.note && `Note: ${why.note}`,
  ].filter((x): x is string => Boolean(x));
  if (!why.line && built.length === 0) return null;
  return (
    <details className="max-w-[85%] text-xs text-muted sm:max-w-[75%]" data-testid="why">
      <summary className="cursor-pointer py-2 text-right underline decoration-border underline-offset-4 sm:py-1">Why this reply</summary>
      <div className="space-y-1 border-l-2 border-border pl-3">
        {why.line && <p className="text-foreground">{why.line}</p>}
        {built.map((b) => (
          <p key={b}>{b}</p>
        ))}
      </div>
    </details>
  );
}
