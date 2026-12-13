"use client";

/**
 * Smart replies in the inbox: every decision the assistant made on a comment,
 * newest first, and one-tap approval for the ones waiting on you.
 */

import { useCallback, useEffect, useState } from "react";
import type { SmartReplyItem } from "@/lib/capabilities/handlers/smart-replies";

const CATEGORY_LABEL: Record<string, string> = {
  keyword_only: "Just the word",
  keyword_in_sentence: "Asked in a sentence",
  question: "Question",
  gaming: "Playing with the word",
  chat: "Comment",
  spam: "Spam",
  abusive: "Rude",
};

const STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: "Waiting for you",
  APPROVED: "Approved and sent",
  REJECTED: "Not sent",
  SENT: "Sent",
  IGNORED: "Ignored",
  FAILED: "Failed",
};

export default function SmartRepliesPanel({ accountId }: { accountId: string }) {
  const [items, setItems] = useState<SmartReplyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, { publicReply: string; dmOpener: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const res = await fetch(`/api/smart-replies?instagramAccountId=${accountId}`, {
      cache: "no-store",
    });
    const data = await res.json().catch(() => null);
    if (data?.success) setItems(data.data.items);
    setLoading(false);
  }, [accountId]);

  useEffect(() => {
    // Polling loader; setState happens after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(t);
  }, [load]);

  async function decide(item: SmartReplyItem, action: "approve" | "reject") {
    setBusy(item.id);
    setError(null);
    const draft = drafts[item.id];
    const res = await fetch(`/api/smart-replies/${item.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...(draft ?? {}) }),
    });
    const data = await res.json().catch(() => null);
    if (!data?.success) setError(data?.error ?? "Could not save that. Try again.");
    await load();
    setBusy(null);
  }

  if (loading) return <p className="px-1 py-6 text-sm text-muted">Loading…</p>;

  const waiting = items.filter((i) => i.status === "PENDING_APPROVAL");
  const rest = items.filter((i) => i.status !== "PENDING_APPROVAL");

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-error">{error}</p>}
      {items.length === 0 && (
        <p className="rounded border border-border p-6 text-sm text-muted">
          No smart replies yet. Turn on Smart replies in a campaign and they show up
          here.
        </p>
      )}

      {waiting.length > 0 && (
        <section className="space-y-3">
          <h2 className="label-mono !text-foreground">
            Waiting for you ({waiting.length})
          </h2>
          <p className="text-xs text-muted">
            Check the words, change them if you like, then send. Instagram only
            allows the DM within 7 days of the comment.
          </p>
          {waiting.map((item) => {
            const draft = drafts[item.id] ?? {
              publicReply: item.publicReply ?? "",
              dmOpener: item.dmOpener ?? "",
            };
            const setDraft = (patch: Partial<typeof draft>) =>
              setDrafts((d) => ({ ...d, [item.id]: { ...draft, ...patch } }));
            return (
              <div key={item.id} className="space-y-3 rounded border border-border p-4">
                <Comment item={item} />
                <label className="block text-xs text-muted">
                  Reply under the comment
                  <textarea
                    value={draft.publicReply}
                    onChange={(e) => setDraft({ publicReply: e.target.value })}
                    rows={2}
                    maxLength={300}
                    className="mt-1 w-full resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:border-accent/40 focus:outline-none"
                  />
                </label>
                {item.sendResource && (
                  <label className="block text-xs text-muted">
                    First line of the DM (your campaign message follows it)
                    <textarea
                      value={draft.dmOpener}
                      onChange={(e) => setDraft({ dmOpener: e.target.value })}
                      rows={2}
                      maxLength={300}
                      className="mt-1 w-full resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:border-accent/40 focus:outline-none"
                    />
                  </label>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy === item.id}
                    onClick={() => void decide(item, "approve")}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                  >
                    {item.sendResource ? "Send reply and DM" : "Send reply"}
                  </button>
                  <button
                    type="button"
                    disabled={busy === item.id}
                    onClick={() => void decide(item, "reject")}
                    className="rounded-lg border border-border px-4 py-2 text-sm text-muted hover:text-foreground disabled:opacity-50"
                  >
                    Don&apos;t send
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {rest.length > 0 && (
        <section className="space-y-2">
          <h2 className="label-mono !text-foreground">History</h2>
          {rest.map((item) => (
            <div key={item.id} className="space-y-2 rounded border border-border p-3">
              <Comment item={item} />
              {item.publicReply && (
                <p className="text-sm text-foreground">
                  <span className="text-xs text-muted">Reply: </span>
                  {item.publicReply}
                </p>
              )}
              {item.note && <p className="text-xs text-muted">{item.note}</p>}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function Comment({ item }: { item: SmartReplyItem }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span className="font-medium text-foreground">@{item.commenterName ?? "someone"}</span>
        <span className="rounded-full border border-border px-2 py-0.5">
          {CATEGORY_LABEL[item.category] ?? item.category}
        </span>
        <span>{STATUS_LABEL[item.status] ?? item.status}</span>
        <span>· {item.automationName}</span>
        <span>· {new Date(item.createdAt).toLocaleString()}</span>
      </div>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">
        {item.commentText}
      </p>
    </div>
  );
}
