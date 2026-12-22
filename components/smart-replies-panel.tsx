"use client";

/**
 * Smart replies in the inbox: every call the assistant made on a comment,
 * newest first, and one-tap approval for the ones waiting on you.
 */

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SmartReplyItem } from "@/lib/capabilities/handlers/smart-replies";
import { postJson } from "@/lib/post-json";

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

const POLL_MS = 15_000;
const SAVE_FAILED = "Could not save that. Try again.";
const FIELD_CLASS =
  "mt-1 w-full resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:border-accent/40 focus:outline-none";

/** The words that go out for one reply, as the person has them. */
type Draft = { publicReply: string; dmOpener: string };

/**
 * The account's smart replies, checked again every 15 seconds. A failed check
 * keeps what is on screen. A reply for an account no longer shown is dropped,
 * so a slow answer can't put one account's replies under another.
 */
function useSmartReplies(accountId: string) {
  const [items, setItems] = useState<SmartReplyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const shownAccount = useRef(accountId);
  useEffect(() => {
    shownAccount.current = accountId;
  }, [accountId]);

  const reload = useCallback(async () => {
    if (!accountId) return;
    const reply = await fetch(`/api/smart-replies?instagramAccountId=${accountId}`, { cache: "no-store" })
      .then((response) => response.json())
      .catch(() => null);
    if (shownAccount.current !== accountId) return;
    if (reply?.success) setItems(reply.data.items);
    setLoading(false);
  }, [accountId]);

  useEffect(() => {
    // Polling loader; state is set only after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
    const timer = window.setInterval(() => void reload(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [reload]);

  return { items, loading, reload };
}

function Comment({ item }: { item: SmartReplyItem }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        {item.commenterName ? (
          <Link href={`/people/find?username=${encodeURIComponent(item.commenterName)}`} className="font-medium text-foreground hover:underline">
            @{item.commenterName}
          </Link>
        ) : (
          <span className="font-medium text-foreground">someone</span>
        )}
        <span className="rounded-full border border-border px-2 py-0.5">{CATEGORY_LABEL[item.category] ?? item.category}</span>
        <span>{STATUS_LABEL[item.status] ?? item.status}</span>
        <span>· {item.automationName}</span>
        <span>· {new Date(item.createdAt).toLocaleString()}</span>
      </div>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">{item.commentText}</p>
    </div>
  );
}

function WaitingReply({
  item,
  draft,
  onEdit,
  saving,
  onDecide,
}: {
  item: SmartReplyItem;
  draft: Draft;
  onEdit: (change: Partial<Draft>) => void;
  saving: boolean;
  onDecide: (action: "approve" | "reject") => void;
}) {
  return (
    <div className="space-y-3 rounded border border-border p-4">
      <Comment item={item} />
      <label className="block text-xs text-muted">
        Reply under the comment
        <textarea
          value={draft.publicReply}
          onChange={(event) => onEdit({ publicReply: event.target.value })}
          rows={2}
          maxLength={300}
          className={FIELD_CLASS}
        />
      </label>
      {item.sendResource && (
        <label className="block text-xs text-muted">
          First line of the DM (your campaign message follows it)
          <textarea
            value={draft.dmOpener}
            onChange={(event) => onEdit({ dmOpener: event.target.value })}
            rows={2}
            maxLength={300}
            className={FIELD_CLASS}
          />
        </label>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => onDecide("approve")}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          {item.sendResource ? "Send reply and DM" : "Send reply"}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => onDecide("reject")}
          className="rounded-lg border border-border px-4 py-2 text-sm text-muted hover:text-foreground disabled:opacity-50"
        >
          Don&apos;t send
        </button>
      </div>
    </div>
  );
}

function PastReply({ item }: { item: SmartReplyItem }) {
  return (
    <div className="space-y-2 rounded border border-border p-3">
      <Comment item={item} />
      {item.publicReply && (
        <p className="text-sm text-foreground">
          <span className="text-xs text-muted">Reply: </span>
          {item.publicReply}
        </p>
      )}
      {item.note && <p className="text-xs text-muted">{item.note}</p>}
    </div>
  );
}

export default function SmartRepliesPanel({ accountId }: { accountId: string }) {
  const { items, loading, reload } = useSmartReplies(accountId);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** The words as edited, or the assistant's own until the person types. */
  const draftOf = (item: SmartReplyItem): Draft =>
    drafts[item.id] ?? { publicReply: item.publicReply ?? "", dmOpener: item.dmOpener ?? "" };

  async function decide(item: SmartReplyItem, action: "approve" | "reject") {
    setSavingId(item.id);
    setError(null);
    // Unedited words aren't sent: the server uses the assistant's own.
    const edited = drafts[item.id];
    const reply = await postJson(`/api/smart-replies/${item.id}`, { action, ...(edited ?? {}) });
    if (!reply?.success) setError(reply?.error ?? SAVE_FAILED);
    await reload();
    setSavingId(null);
  }

  if (loading) return <p className="px-1 py-6 text-sm text-muted">Loading…</p>;

  const waiting = items.filter((item) => item.status === "PENDING_APPROVAL");
  const history = items.filter((item) => item.status !== "PENDING_APPROVAL");

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-error">{error}</p>}
      {items.length === 0 && (
        <p className="rounded border border-border p-6 text-sm text-muted">
          No smart replies yet. Turn on Smart replies in a campaign and they show up here.
        </p>
      )}

      {waiting.length > 0 && (
        <section className="space-y-3">
          <h2 className="label-mono !text-foreground">Waiting for you ({waiting.length})</h2>
          <p className="text-xs text-muted">
            Check the words, change them if you like, then send. Instagram only allows the DM within 7 days of the comment.
          </p>
          {waiting.map((item) => (
            <WaitingReply
              key={item.id}
              item={item}
              draft={draftOf(item)}
              onEdit={(change) => setDrafts((all) => ({ ...all, [item.id]: { ...draftOf(item), ...change } }))}
              saving={savingId === item.id}
              onDecide={(action) => void decide(item, action)}
            />
          ))}
        </section>
      )}

      {history.length > 0 && (
        <section className="space-y-2">
          <h2 className="label-mono !text-foreground">History</h2>
          {history.map((item) => (
            <PastReply key={item.id} item={item} />
          ))}
        </section>
      )}
    </div>
  );
}
