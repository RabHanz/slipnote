"use client";

/**
 * Broadcasts: one message to everyone who wrote to you in the last 24 hours,
 * or only to people with a tag. Instagram allows nothing automated after that.
 */

import { useCallback, useEffect, useState } from "react";
import AccountSelect, { type AccountOption } from "@/components/account-select";
import AttachmentPicker from "@/components/attachment-picker";
import type { Attachment } from "@/lib/media";

interface BroadcastRow {
  id: string;
  status: string;
  scheduledAt: string | null;
  createdAt: string;
  message: string;
  tag: string | null;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
}
interface Audience {
  broadcasts: BroadcastRow[];
  tags: { tag: string; reachable: number }[];
  reachable: number;
  total: number;
}

const input =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none";

export default function BroadcastsPage() {
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState("");
  const [data, setData] = useState<Audience | null>(null);
  const [message, setMessage] = useState("");
  const [tag, setTag] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [when, setWhen] = useState("");

  useEffect(() => {
    fetch("/api/instagram/accounts")
      .then((r) => r.json())
      .then((p) => {
        const list: AccountOption[] = p.success ? p.data.instagramAccounts ?? [] : [];
        setAccounts(list);
        // Between several, the person says whose name it goes out in.
        if (list.length === 1) setAccountId(list[0].id);
      })
      .catch(() => setAccounts([]));
  }, []);

  const load = useCallback(() => {
    if (!accountId) return;
    fetch(`/api/broadcasts?instagramAccountId=${accountId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => setData(p.success ? p.data : null))
      .catch(() => setData(null));
  }, [accountId]);
  useEffect(load, [load]);

  const reach = tag ? data?.tags.find((t) => t.tag === tag)?.reachable ?? 0 : data?.reachable ?? 0;

  // The numbers and tags on screen belong to the account they were read for.
  const changeAccount = (id: string) => {
    setAccountId(id);
    setTag("");
    setData(null);
  };

  async function send() {
    if (!accountId || !message.trim() || (reach === 0 && !when)) return;
    const from = `From @${accounts.find((a) => a.id === accountId)?.username}. `;
    const ask = when
      ? `${from}Schedule this for ${new Date(when).toLocaleString()}? It goes to whoever is still inside the 24-hour window then.`
      : `${from}Send this to ${reach} ${reach === 1 ? "person" : "people"} now?`;
    if (!window.confirm(ask)) return;
    setBusy(true);
    setNote(null);
    const res = await fetch("/api/broadcasts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instagramAccountId: accountId,
        message,
        tag: tag || null,
        attachments,
        scheduledAt: when ? new Date(when).toISOString() : null,
      }),
    });
    const p = await res.json().catch(() => null);
    setBusy(false);
    if (!p?.success) return setNote(p?.error ?? "Not sent");
    setNote(
      p.data.status === "scheduled"
        ? `Scheduled for ${new Date(p.data.scheduledAt).toLocaleString()}.`
        : `Sent to ${p.data.sentCount}. ${p.data.failedCount ? `${p.data.failedCount} failed. ` : ""}`
    );
    setWhen("");
    setMessage("");
    setAttachments([]);
    load();
  }

  return (
    <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <section className="min-w-0">
        <p className="font-display text-3xl leading-tight sm:text-4xl">
          One note to everyone who wrote to you in the last 24 hours.
        </p>
        <p className="mt-2 text-sm text-muted">
          Instagram only allows messages inside that window, so nobody else gets it.
        </p>
        {accounts.length > 1 && (
          <div className="mt-5">
            <AccountSelect accounts={accounts} value={accountId} onChange={changeAccount} includeAll={false} label="Goes out from" />
          </div>
        )}

        <div className="mt-6 border border-foreground bg-surface p-4 shadow-[4px_4px_0_var(--color-foreground)] sm:p-6">
          <label className="label-mono flex flex-wrap items-center gap-2">
            To
            <select
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              className="min-w-0 flex-1 border-0 border-b border-dashed border-border-hover bg-transparent py-1 font-sans text-sm normal-case tracking-normal text-foreground focus:outline-none"
              aria-label="Who gets it"
            >
              <option value="">Everyone in the window ({data?.reachable ?? 0})</option>
              {data?.tags.map((t) => (
                <option key={t.tag} value={t.tag}>
                  Tagged {t.tag} ({t.reachable})
                </option>
              ))}
            </select>
          </label>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="The new sheet is out. Want it?"
            rows={5}
            maxLength={1000}
            className="mt-4 w-full resize-none bg-transparent font-display text-2xl leading-[2rem] text-foreground placeholder:text-muted/60 focus:outline-none [background-image:linear-gradient(to_bottom,transparent_calc(2rem-1px),var(--color-border)_calc(2rem-1px))] [background-size:100%_2rem]"
            aria-label="Message"
          />
          <div className="mt-3">
            <AttachmentPicker value={attachments} onChange={setAttachments} />
          </div>
          <div className="mt-5 flex flex-wrap items-end justify-between gap-4 border-t border-border pt-4">
            <label className="label-mono block">
              Send later (optional)
              <input
                type="datetime-local"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
                className={`${input} mt-1 font-sans normal-case tracking-normal`}
                aria-label="Send at"
              />
            </label>
            <button
              type="button"
              onClick={() => void send()}
              disabled={busy || !accountId || !message.trim() || (reach === 0 && !when)}
              className="rounded bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {busy ? "Sending…" : !accountId ? "Choose an account first" : when ? "Schedule" : reach === 0 ? "Nobody to send to now" : `Send to ${reach}`}
            </button>
          </div>
          {when && (
            <p className="mt-2 text-xs text-muted">
              At that time it goes only to people who wrote to you in the 24 hours before it, not to
              the {reach} in the window now.
            </p>
          )}
          {note && <p className="mt-2 text-sm text-foreground">{note}</p>}
        </div>
      </section>

      <aside className="min-w-0">
        <p className="label-mono">Who it reaches</p>
        <p className="mt-2 border-b border-foreground pb-4">
          <span className="font-display text-7xl leading-none text-accent">{reach}</span>{" "}
          <span className="text-sm text-muted">
            {reach === 1 ? "person" : "people"} can get it now
            {data ? `, of ${data.total} who have ever written` : ""}. People you paused in the inbox are left out.
          </span>
        </p>
        <a
          href={`/api/contacts/export${tag ? `?tag=${encodeURIComponent(tag)}` : ""}`}
          className="mt-3 inline-block text-sm text-accent hover:underline"
        >
          Download contacts as CSV
        </a>

        <h2 className="label-mono mt-10 border-b border-foreground pb-2">Sent before</h2>
        {!data || data.broadcasts.length === 0 ? (
          <p className="py-4 text-sm text-muted">Nothing sent yet.</p>
        ) : (
          <ol>
            {data.broadcasts.map((b) => (
              <li key={b.id} className="border-b border-border py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="label-mono">
                    {b.status === "scheduled" && b.scheduledAt
                      ? `Goes ${new Date(b.scheduledAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
                      : new Date(b.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                  </span>
                  <span className="shrink-0 text-sm">
                    <span className="font-display text-xl">{b.sentCount}</span> sent
                    {b.failedCount ? <span className="text-accent">, {b.failedCount} failed</span> : ""}
                    {b.skippedCount ? <span className="text-muted">, {b.skippedCount} out of reach</span> : ""}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 font-display text-lg leading-snug">&ldquo;{b.message}&rdquo;</p>
              </li>
            ))}
          </ol>
        )}
      </aside>
    </div>
  );
}
