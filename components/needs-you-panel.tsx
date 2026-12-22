"use client";

/**
 * Needs you: the people whose DMs need the owner's input, each with why, what
 * was already sent, the drafted reply to edit, and a short read of the person
 * from their record. Answering sends it in the thread and, by default, keeps
 * it as knowledge so the next person who asks the same gets it without you.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Escalation = {
  id: string;
  personId: string | null;
  username: string | null;
  message: string;
  reason: "sensitive" | "unknown_answer" | "deal" | "complaint" | "stuck" | "commitment";
  ownerQuestion: string | null;
  draft: string | null;
  sentMeanwhile: string | null;
  createdAt: string;
  window_open: boolean;
  person: { summary: string; stage: { value: string }; intent: { value: string } } | null;
};

const REASON_LABEL: Record<Escalation["reason"], string> = {
  sensitive: "Sensitive",
  unknown_answer: "Not in your knowledge",
  deal: "Possible deal",
  commitment: "Invitation or favour",
  complaint: "Complaint",
  stuck: "Stuck after the guide",
};

const field =
  "mt-1 w-full resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:border-accent/40 focus:outline-none";

export default function NeedsYouPanel({ accountId, focusId }: { accountId: string; focusId?: string | null }) {
  const [items, setItems] = useState<Escalation[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, { text: string; remember: "account" | "person" | "none" }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const res = await fetch(`/api/escalations?instagramAccountId=${accountId}`, { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (data?.success) setItems(data.data);
    setLoading(false);
  }, [accountId]);

  useEffect(() => {
    // Polling loader; setState happens after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(t);
  }, [load]);

  async function act(item: Escalation, action: "answer" | "dismiss") {
    setBusy(item.id);
    setError(null);
    const draft = drafts[item.id] ?? { text: item.draft ?? "", remember: item.reason === "sensitive" || item.reason === "deal" ? "none" : "account" };
    const res =
      action === "answer"
        ? await fetch(`/api/escalations/${item.id}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: draft.text, remember: draft.remember }),
          })
        : await fetch(`/api/escalations/${item.id}/dismiss`, { method: "POST" });
    const data = await res.json().catch(() => null);
    if (!data?.success) setError(data?.error?.message ?? data?.error ?? "Could not do that. Try again.");
    await load();
    setBusy(null);
  }

  if (loading) return <p className="px-1 py-6 text-sm text-muted">Loading…</p>;
  if (items.length === 0) {
    return (
      <p className="rounded border border-border p-6 text-sm text-muted">
        Nobody is waiting on you. When a DM needs your input, it shows up here, on your phone and in your email.
      </p>
    );
  }

  const ordered = [...items].sort((a, b) => (a.id === focusId ? -1 : b.id === focusId ? 1 : 0));
  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-error">{typeof error === "string" ? error : "Could not do that."}</p>}
      {ordered.map((item) => {
        const draft = drafts[item.id] ?? { text: item.draft ?? "", remember: item.reason === "sensitive" || item.reason === "deal" ? "none" : "account" };
        const setDraft = (patch: Partial<typeof draft>) => setDrafts((d) => ({ ...d, [item.id]: { ...draft, ...patch } }));
        const person = item.person;
        return (
          <section key={item.id} className={`space-y-3 rounded border p-4 ${item.id === focusId ? "border-accent" : "border-border"}`}>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="font-medium text-foreground">@{item.username ?? "someone"}</span>
              <span className="rounded-full border border-border px-2 py-0.5">{REASON_LABEL[item.reason] ?? item.reason}</span>
              <span>· {new Date(item.createdAt).toLocaleString()}</span>
              {!item.window_open && <span className="text-error">· Instagram&apos;s 24 hours have passed</span>}
            </div>
            <p className="whitespace-pre-wrap break-words text-sm text-foreground">{item.message}</p>
            {item.ownerQuestion && (
              <p className="text-sm text-foreground">
                <span className="text-xs text-muted">Needed from you: </span>
                {item.ownerQuestion}
              </p>
            )}
            <p className="text-xs text-muted">{item.sentMeanwhile ? `Already sent: "${item.sentMeanwhile}"` : "Nothing has been sent to them yet."}</p>
            {person && (
              <div className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
                <p className="text-foreground">{person.summary}</p>
                {item.personId && (
                  <Link href={`/people/${item.personId}`} className="mt-1 inline-block text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
                    Everything said with them
                  </Link>
                )}
                <p className="mt-1">
                  Stage: {person.stage.value.replace(/_/g, " ")} · Intent: {person.intent.value.replace(/_/g, " ")} (rules, not predictions)
                </p>
              </div>
            )}
            <label className="block text-xs text-muted">
              Your answer
              <textarea value={draft.text} onChange={(e) => setDraft({ text: e.target.value })} rows={3} maxLength={1000} className={field} />
            </label>
            <label className="block text-xs text-muted">
              Remember it
              <select value={draft.remember} onChange={(e) => setDraft({ remember: e.target.value as typeof draft.remember })} className={field}>
                <option value="account">for everyone who asks this (your account&apos;s knowledge)</option>
                <option value="person">for this person only</option>
                <option value="none">don&apos;t keep it</option>
              </select>
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy === item.id || !draft.text.trim() || !item.window_open}
                onClick={() => void act(item, "answer")}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                Send answer
              </button>
              <button
                type="button"
                disabled={busy === item.id}
                onClick={() => void act(item, "dismiss")}
                className="rounded-lg border border-border px-4 py-2 text-sm text-muted hover:text-foreground disabled:opacity-50"
              >
                Set aside
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
