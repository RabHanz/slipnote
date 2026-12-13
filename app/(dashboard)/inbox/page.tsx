"use client";

/**
 * Inbox
 *
 * Instagram DM conversations for the selected account, with live message
 * history and a reply composer. Messages are read from the Conversations API
 * (Meta only exposes the 20 most recent per thread) and refreshed by polling.
 * Sending is subject to Instagram's 24-hour messaging window: the thread shows
 * how long is left, and the composer locks (and the server refuses) once it
 * has closed.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import AccountSelect, { type AccountOption } from "@/components/account-select";
import SmartRepliesPanel from "@/components/smart-replies-panel";
import NeedsYouPanel from "@/components/needs-you-panel";
import { readCache, writeCache } from "@/lib/client-cache";
import type { ConversationListItem } from "@/lib/capabilities/handlers/conversations";
import type { ThreadMessage } from "@/lib/capabilities/handlers/conversation";
import {
  formatTimeLeft,
  windowFromMessages,
  type WindowState,
} from "@/lib/messaging/window";

const POLL_MS = 12_000;
// Cached list/threads are shown instantly on revisit, then revalidated in the
// background. The Instagram Conversations API is slow (often several seconds),
// so this is what makes the inbox feel fast after the first load.
const CACHE_MAX_AGE_MS = 60_000;
const convCacheKey = (accountId: string) => `inbox:convs:${accountId}`;
const msgCacheKey = (conversationId: string) => `inbox:msgs:${conversationId}`;

function formatTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "Today", "Yesterday" or a date: the inbox list is grouped by day. */
function dayLabel(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
}

export default function InboxPage() {
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  // Seed from the last-used account so a revisit can paint the cached
  // conversation list immediately, before the account list even loads.
  const [selectedAccountId, setSelectedAccountId] = useState(() => {
    if (typeof window === "undefined") return "";
    return window.sessionStorage.getItem("inbox:selectedAccount") ?? "";
  });

  // Today links here with ?view=smart for replies waiting on approval; an escalation notice with ?escalation=<id>.
  const params = useSearchParams();
  const focusEscalation = params.get("escalation");
  const initialView = focusEscalation || params.get("view") === "needs" ? "needs" : params.get("view") === "smart" ? "smart" : "messages";
  const [view, setView] = useState<"messages" | "smart" | "needs">(initialView);
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [convLoading, setConvLoading] = useState(true);
  const [convError, setConvError] = useState<string | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);

  const [paused, setPaused] = useState(false);
  const [pauseSaving, setPauseSaving] = useState(false);
  const [assignee, setAssignee] = useState<string>("");
  const [members, setMembers] = useState<{ id: string; label: string }[]>([]);

  useEffect(() => {
    fetch("/api/workspace/members", { cache: "no-store" })
      .then((r) => r.json())
      .then((p) =>
        setMembers(
          (p.data?.members ?? []).map((m: { user: { id: string; name: string | null; email: string } }) => ({
            id: m.user.id,
            label: m.user.name || m.user.email,
          }))
        )
      )
      .catch(() => setMembers([]));
  }, []);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);

  // Re-render once a minute so the "time left" stays current between polls.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const active = conversations.find((c) => c.id === activeId) ?? null;

  // Accounts for the selector; default to the first connected account. Uses the
  // lightweight accounts endpoint (one query) rather than the heavy dashboard
  // stats aggregation, so the inbox isn't gated on analytics before it can load.
  useEffect(() => {
    fetch("/api/instagram/accounts")
      .then((r) => r.json())
      .then((payload) => {
        if (!payload.success) return;
        const next: AccountOption[] = payload.data.instagramAccounts ?? [];
        setAccounts(next);
        setSelectedAccountId((prev) => {
          // Keep the seeded account only if it's still connected; otherwise
          // fall back to the default so a removed account can't wedge the inbox.
          const stillValid = prev && next.some((a) => a.id === prev);
          return stillValid
            ? prev
            : payload.data.selectedInstagramAccountId || next[0]?.id || "";
        });
      })
      .catch(() => setAccounts([]));
  }, []);

  // Remember the chosen account for the next visit.
  useEffect(() => {
    if (typeof window === "undefined" || !selectedAccountId) return;
    window.sessionStorage.setItem("inbox:selectedAccount", selectedAccountId);
  }, [selectedAccountId]);

  const loadConversations = useCallback(
    async (silent: boolean) => {
      if (!selectedAccountId) return;
      if (!silent) setConvLoading(true);
      try {
        const res = await fetch(
          `/api/instagram/conversations?instagramAccountId=${selectedAccountId}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (data.success) {
          setConversations(data.data.conversations);
          writeCache(convCacheKey(selectedAccountId), data.data.conversations);
          setConvError(null);
        } else if (!silent) {
          setConvError(data.error ?? "Failed to load conversations");
        }
      } catch {
        if (!silent) setConvError("Failed to load conversations");
      } finally {
        if (!silent) setConvLoading(false);
      }
    },
    [selectedAccountId]
  );

  // Load + poll conversations for the selected account. A cached list is shown
  // immediately (so revisits are instant) while a fresh copy loads silently.
  useEffect(() => {
    if (!selectedAccountId) return;
    // Reset the open thread when switching accounts. This is an intentional
    // synchronous reset on a dependency change, not derived render state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActiveId(null);
    setMessages([]);
    const cached = readCache<ConversationListItem[]>(
      convCacheKey(selectedAccountId),
      CACHE_MAX_AGE_MS
    );
    if (cached.data) {
      setConversations(cached.data);
      setConvLoading(false);
    } else {
      setConversations([]);
      setConvLoading(true);
    }
    void loadConversations(Boolean(cached.data));
    const timer = window.setInterval(() => void loadConversations(true), POLL_MS);
    return () => window.clearInterval(timer);
  }, [selectedAccountId, loadConversations]);

  const activeContactId = active?.contact.id ?? "";
  const loadMessages = useCallback(
    async (conversationId: string, silent: boolean) => {
      if (!selectedAccountId) return;
      if (!silent) setThreadLoading(true);
      try {
        const res = await fetch(
          `/api/instagram/conversations/${conversationId}?instagramAccountId=${selectedAccountId}&contactId=${encodeURIComponent(activeContactId)}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (data.success) {
          setMessages(data.data.messages);
          setPaused(Boolean(data.data.automationPaused));
          setAssignee(data.data.assignedToUserId ?? "");
          writeCache(msgCacheKey(conversationId), data.data.messages);
        }
      } catch {
        // keep whatever is shown
      } finally {
        if (!silent) setThreadLoading(false);
      }
    },
    [selectedAccountId, activeContactId]
  );

  // Load + poll the open thread. Cached messages render instantly while a fresh
  // copy loads silently; opening a thread never shows a blank pane on revisit.
  useEffect(() => {
    if (!activeId) return;
    const cached = readCache<ThreadMessage[]>(
      msgCacheKey(activeId),
      CACHE_MAX_AGE_MS
    );
    if (cached.data) {
      // Paint cached messages instantly on thread change; intentional reset.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMessages(cached.data);
      setThreadLoading(false);
    } else {
      setMessages([]);
      setThreadLoading(true);
    }
    void loadMessages(activeId, Boolean(cached.data));
    const timer = window.setInterval(
      () => void loadMessages(activeId, true),
      POLL_MS
    );
    return () => window.clearInterval(timer);
  }, [activeId, loadMessages]);

  // Keep the thread pinned to the latest message.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function togglePause() {
    if (!active?.contact.id || pauseSaving) return;
    const next = !paused;
    setPauseSaving(true);
    try {
      const res = await fetch(`/api/instagram/conversations/${active.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instagramAccountId: selectedAccountId,
          contactId: active.contact.id,
          contactUsername: active.contact.username,
          paused: next,
        }),
      });
      const data = await res.json();
      if (data.success) setPaused(data.data.automationPaused);
    } finally {
      setPauseSaving(false);
    }
  }

  async function assign(userId: string) {
    if (!active?.contact.id) return;
    setAssignee(userId);
    await fetch(`/api/instagram/conversations/${active.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instagramAccountId: selectedAccountId,
        contactId: active.contact.id,
        contactUsername: active.contact.username,
        assignedToUserId: userId || null,
      }),
    }).catch(() => undefined);
  }

  function openConversation(id: string) {
    setActiveId(id);
    setPaused(false);
    setAssignee("");
    setSendError(null);
    // Paint any cached thread synchronously so the pane never flashes empty
    // or shows the previously open conversation while the fetch runs.
    const cached = readCache<ThreadMessage[]>(msgCacheKey(id), CACHE_MAX_AGE_MS);
    setMessages(cached.data ?? []);
    setThreadLoading(!cached.data);
  }

  const replyWindow: WindowState | null =
    active && !(threadLoading && messages.length === 0)
      ? windowFromMessages(
          messages.filter((m) => !m.id.startsWith("optimistic-")),
          now
        )
      : null;
  const windowClosed = replyWindow ? !replyWindow.open : false;

  async function handleSend() {
    const text = draft.trim();
    if (!text || !active?.contact.id || sending || windowClosed) return;
    setSending(true);
    setSendError(null);

    // Optimistically show the reply immediately, then confirm with the server.
    const optimistic: ThreadMessage = {
      id: `optimistic-${Date.now()}`,
      text,
      fromMe: true,
      fromUsername: null,
      createdTime: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setDraft("");

    try {
      const res = await fetch("/api/instagram/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instagramAccountId: selectedAccountId,
          conversationId: active.id,
          recipientId: active.contact.id,
          text,
        }),
      });
      const data = await res.json();
      if (data.success) {
        await loadMessages(active.id, true);
        void loadConversations(true);
      } else {
        // Roll the optimistic message back and restore the draft so it's not lost.
        setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
        setDraft(text);
        setSendError(data.error ?? "Failed to send message");
      }
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      setDraft(text);
      setSendError("Failed to send message");
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex gap-5 text-sm" role="tablist">
            {(
              [
                ["messages", "Messages"],
                ["needs", "Needs you"],
                ["smart", "Replies for your OK"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={view === key}
                onClick={() => setView(key)}
                className={`border-b-2 pb-1 font-display text-xl ${
                  view === key ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {accounts.length > 1 && (
          <AccountSelect
            accounts={accounts}
            value={selectedAccountId}
            onChange={setSelectedAccountId}
            includeAll={false}
          />
        )}
      </div>

      {view === "needs" ? (
        <NeedsYouPanel accountId={selectedAccountId} focusId={focusEscalation} />
      ) : view === "smart" ? (
        <SmartRepliesPanel accountId={selectedAccountId} />
      ) : (
      <div className="grid h-[calc(100dvh-15rem)] grid-cols-1 overflow-hidden sm:grid-cols-[320px_1fr] sm:gap-8 lg:h-[calc(100dvh-14rem)]">
        {/* Conversation list. On mobile it takes the full pane and is hidden
            once a thread is open (ManyChat-style); on sm+ it is always shown. */}
        <div
          className={`min-h-0 flex-col sm:flex ${
            active ? "hidden" : "flex"
          }`}
        >
          <p className="label-mono shrink-0 border-b border-foreground pb-2">
            Who wrote, latest first
          </p>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {convLoading ? (
              <p className="px-4 py-6 text-sm text-muted">Loading…</p>
            ) : convError ? (
              <p className="px-4 py-6 text-sm text-error">{convError}</p>
            ) : conversations.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted">No conversations yet.</p>
            ) : (
              conversations.map((c, i) => {
                const isActive = c.id === activeId;
                const day = dayLabel(c.updatedTime);
                const newDay = i === 0 || day !== dayLabel(conversations[i - 1].updatedTime);
                return (
                  <div key={c.id}>
                  {newDay && day && (
                    <p className="label-mono pb-1 pt-4">{day}</p>
                  )}
                  <button
                    type="button"
                    onClick={() => openConversation(c.id)}
                    className={`block w-full border-b border-border px-3 py-3 text-left ${
                      isActive ? "bg-foreground text-background" : "hover:bg-surface-hover"
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-display text-xl leading-tight">
                        @{c.contact.username ?? "unknown"}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] opacity-60">
                        {formatTime(c.updatedTime)}
                      </span>
                    </div>
                    {c.lastMessage && (
                      <p className="mt-0.5 truncate text-sm opacity-70">
                        {c.lastMessage.fromMe ? "You: " : ""}
                        {c.lastMessage.text || "(no text)"}
                      </p>
                    )}
                  </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Thread. On mobile it is only shown once a conversation is open and
            fills the pane; on sm+ it always sits beside the list. */}
        <div
          className={`min-h-0 flex-col border-foreground sm:border-l-2 sm:pl-8 ${active ? "flex" : "hidden sm:flex"}`}
        >
          {!active ? (
            <div className="flex flex-1 items-center justify-center p-6 text-center font-display text-3xl text-muted">
              Pick someone on the left to read and reply.
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2 border-b border-foreground pb-2 text-foreground">
                <button
                  type="button"
                  onClick={() => setActiveId(null)}
                  className="-ml-1 rounded px-2 py-1 text-muted hover:text-foreground sm:hidden"
                  aria-label="Back to conversations"
                >
                  Back
                </button>
                <span className="truncate font-display text-2xl">
                  @{active.contact.username ?? "unknown"}
                </span>
                {members.length > 1 && (
                  <select
                    value={assignee}
                    onChange={(e) => void assign(e.target.value)}
                    aria-label="Who answers this person"
                    className="ml-auto shrink-0 rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground"
                  >
                    <option value="">Not assigned</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => void togglePause()}
                  disabled={pauseSaving}
                  aria-pressed={paused}
                  title={
                    paused
                      ? "No automatic messages go to this person until you turn them back on."
                      : "Stop automatic messages to this person while you talk to them yourself."
                  }
                  className={`ml-auto shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
                    paused
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-600"
                      : "border-border text-muted hover:text-foreground"
                  }`}
                >
                  {paused ? "Automations paused · Turn on" : "Pause automations"}
                </button>
              </div>

              <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto py-5">
                {threadLoading && messages.length === 0 ? (
                  <p className="text-sm text-muted">Loading…</p>
                ) : messages.length === 0 ? (
                  <p className="text-sm text-muted">No messages.</p>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.fromMe ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[75%] px-4 py-2.5 text-sm ${
                          m.fromMe
                            ? "rounded-sm bg-foreground text-background shadow-[2px_2px_0_var(--color-accent)]"
                            : "border border-border bg-surface text-foreground"
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.text}</p>
                        <p
                          className={`mt-1 text-[10px] ${
                            m.fromMe ? "text-background/60" : "text-muted"
                          }`}
                        >
                          {formatTime(m.createdTime)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="shrink-0 border-t-2 border-foreground pt-3">
                {replyWindow && (
                  <p
                    className={`mb-2 text-xs ${
                      replyWindow.open ? "text-muted" : "text-error"
                    }`}
                    data-testid="reply-window"
                  >
                    {replyWindow.open
                      ? `You can reply for ${formatTimeLeft(replyWindow.msLeft)} more. Instagram allows replies up to 24 hours after their last message.`
                      : "You can't reply right now. Instagram allows replies only within 24 hours of their last message. You can reply as soon as they write again."}
                  </p>
                )}
                {sendError && (
                  <p className="mb-2 text-xs text-error">{sendError}</p>
                )}
                <div className="flex items-end gap-2">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleKeyDown}
                    rows={1}
                    disabled={windowClosed}
                    placeholder={
                      windowClosed
                        ? "Waiting for them to write again"
                        : "Write a reply…  (Enter to send, Shift+Enter for a new line)"
                    }
                    className="max-h-32 min-h-[40px] flex-1 resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSend()}
                    disabled={sending || !draft.trim() || windowClosed}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                  >
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}
