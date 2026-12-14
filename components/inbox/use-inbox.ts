"use client";

/**
 * The inbox's state, one hook per concern. Instagram's Conversations API is
 * slow (often seconds), so each list and thread is painted from the tab's
 * cache first and refreshed in the background, then polled. Meta returns only
 * the 20 newest messages of a thread.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { AccountOption } from "@/components/account-select";
import { readCache, writeCache } from "@/lib/client-cache";
import type { ThreadMessage } from "@/lib/capabilities/handlers/conversation";
import type { ConversationListItem } from "@/lib/capabilities/handlers/conversations";
import { windowFromMessages, type WindowState } from "@/lib/messaging/window";

const POLL_MS = 12_000;
const CACHE_MAX_AGE_MS = 60_000;
const REMEMBERED_ACCOUNT = "inbox:selectedAccount";
const listKey = (accountId: string) => `inbox:convs:${accountId}`;
const threadKey = (conversationId: string) => `inbox:msgs:${conversationId}`;
const UNSENT = "optimistic-";
const LIST_FAILED = "Failed to load conversations";
const SEND_FAILED = "Failed to send message";

/** Any cached copy, however old: it is only shown until the fresh one arrives. */
const fromCache = <T>(key: string) => readCache<T>(key, CACHE_MAX_AGE_MS).data;

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  return res.json();
}

/** For loads that may finish after the user has moved on: false once their answer is no longer wanted. */
type StillWanted = () => boolean;
const always: StillWanted = () => true;

/** The connected accounts and the one being read, remembered for the tab's next visit. */
export function useInboxAccount() {
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  // Starting from the last account lets a revisit paint its cached list before the account list arrives.
  const [accountId, setAccountId] = useState(() =>
    typeof window === "undefined" ? "" : (window.sessionStorage.getItem(REMEMBERED_ACCOUNT) ?? "")
  );

  useEffect(() => {
    // The light accounts endpoint, so the inbox never waits on the dashboard's statistics.
    getJson("/api/instagram/accounts")
      .then((payload) => {
        if (!payload.success) return;
        const connected: AccountOption[] = payload.data.instagramAccounts ?? [];
        setAccounts(connected);
        // A remembered account that has since been disconnected must not wedge the inbox.
        setAccountId((remembered) =>
          connected.some((a) => a.id === remembered)
            ? remembered
            : payload.data.selectedInstagramAccountId || connected[0]?.id || ""
        );
      })
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    if (accountId) window.sessionStorage.setItem(REMEMBERED_ACCOUNT, accountId);
  }, [accountId]);

  return { accounts, accountId, setAccountId };
}

export interface Teammate {
  id: string;
  label: string;
}

/** The people a conversation can be assigned to. */
export function useTeammates(): Teammate[] {
  const [team, setTeam] = useState<Teammate[]>([]);
  useEffect(() => {
    getJson("/api/workspace/members", { cache: "no-store" })
      .then((payload) =>
        setTeam(
          (payload.data?.members ?? []).map(({ user }: { user: { id: string; name: string | null; email: string } }) => ({
            id: user.id,
            label: user.name || user.email,
          }))
        )
      )
      .catch(() => setTeam([]));
  }, []);
  return team;
}

/** The time, updated each minute, so "time left to reply" counts down between polls. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(tick);
  }, []);
  return now;
}

/** The account's conversations, newest first. */
export function useConversations(accountId: string) {
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // A quiet load keeps what is shown when it fails; only a load the user waits for reports errors.
  const load = useCallback(
    async (quietly: boolean, stillWanted: StillWanted = always) => {
      if (!accountId) return;
      if (!quietly) setLoading(true);
      try {
        const data = await getJson(`/api/instagram/conversations?instagramAccountId=${accountId}`, {
          cache: "no-store",
        });
        if (data.success) writeCache(listKey(accountId), data.data.conversations);
        if (!stillWanted()) return;
        if (data.success) {
          setConversations(data.data.conversations);
          setError(null);
        } else if (!quietly) {
          setError(data.error ?? LIST_FAILED);
        }
      } catch {
        if (!quietly && stillWanted()) setError(LIST_FAILED);
      } finally {
        if (!quietly && stillWanted()) setLoading(false);
      }
    },
    [accountId]
  );

  useEffect(() => {
    if (!accountId) return;
    let wanted = true;
    const saved = fromCache<ConversationListItem[]>(listKey(accountId));
    // Starting an account fresh: its cached list (or Loading), and no error left from another account.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setConversations(saved ?? []);
    setLoading(!saved);
    setError(null);
    void load(Boolean(saved), () => wanted);
    const poll = window.setInterval(() => void load(true, () => wanted), POLL_MS);
    return () => {
      wanted = false;
      window.clearInterval(poll);
    };
  }, [accountId, load]);

  return { conversations, loading, error, reload: load };
}

/** The open conversation: its messages, its settings, and the reply being written. */
export function useThread(
  accountId: string,
  conversations: ConversationListItem[],
  reloadList: (quietly: boolean) => Promise<void>
) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [pauseSaving, setPauseSaving] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const now = useMinuteClock();

  const active = conversations.find((c) => c.id === openId) ?? null;
  const contactId = active?.contact.id ?? "";

  const load = useCallback(
    async (conversationId: string, quietly: boolean, stillWanted: StillWanted = always) => {
      if (!accountId) return;
      if (!quietly) setLoading(true);
      try {
        const data = await getJson(
          `/api/instagram/conversations/${conversationId}?instagramAccountId=${accountId}&contactId=${encodeURIComponent(contactId)}`,
          { cache: "no-store" }
        );
        if (!data.success) return;
        writeCache(threadKey(conversationId), data.data.messages);
        if (!stillWanted()) return;
        setMessages(data.data.messages);
        setPaused(Boolean(data.data.automationPaused));
        setAssignee(data.data.assignedToUserId ?? "");
      } catch {
        // A failed refresh keeps what is shown.
      } finally {
        if (!quietly && stillWanted()) setLoading(false);
      }
    },
    [accountId, contactId]
  );

  // Show a thread's cached messages straight away, or Loading, never the previous thread's.
  const paintFromCache = (conversationId: string) => {
    const saved = fromCache<ThreadMessage[]>(threadKey(conversationId));
    setMessages(saved ?? []);
    setLoading(!saved);
    return Boolean(saved);
  };

  // A different account closes whatever was open.
  useEffect(() => {
    if (!accountId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpenId(null);
    setMessages([]);
  }, [accountId]);

  useEffect(() => {
    if (!openId) return;
    let wanted = true;
    // Painting the cache on thread change is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    const cached = paintFromCache(openId);
    void load(openId, cached, () => wanted);
    const poll = window.setInterval(() => void load(openId, true, () => wanted), POLL_MS);
    return () => {
      wanted = false;
      window.clearInterval(poll);
    };
  }, [openId, load]);

  // Keep the newest message in view.
  useEffect(() => {
    const pane = scrollRef.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [messages]);

  function open(conversationId: string) {
    // The open thread keeps its loaded pause and assignee settings.
    if (conversationId === openId) return;
    setOpenId(conversationId);
    setPaused(false);
    setAssignee("");
    setSendError(null);
    paintFromCache(conversationId);
  }

  const close = () => setOpenId(null);

  // Until the first messages arrive there is nothing to judge the window by.
  const replyWindow: WindowState | null =
    active && !(loading && messages.length === 0)
      ? windowFromMessages(messages.filter((msg) => !msg.id.startsWith(UNSENT)), now)
      : null;
  const windowClosed = replyWindow ? !replyWindow.open : false;

  /** Changes this person's settings; the body names them, since a thread id alone can't. */
  const patchPerson = (change: object) =>
    fetch(`/api/instagram/conversations/${active!.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instagramAccountId: accountId,
        contactId: active!.contact.id,
        contactUsername: active!.contact.username,
        ...change,
      }),
    });

  async function togglePause() {
    if (!active?.contact.id || pauseSaving) return;
    setPauseSaving(true);
    try {
      const data = await (await patchPerson({ paused: !paused })).json();
      if (data.success) setPaused(data.data.automationPaused);
    } finally {
      setPauseSaving(false);
    }
  }

  async function assign(userId: string) {
    if (!active?.contact.id) return;
    setAssignee(userId);
    await patchPerson({ assignedToUserId: userId || null }).catch(() => undefined);
  }

  async function send() {
    const text = draft.trim();
    if (!text || !active?.contact.id || sending || windowClosed) return;
    setSending(true);
    setSendError(null);

    // Show the reply at once; take it back and return the draft if Instagram refuses it.
    const unsent: ThreadMessage = {
      id: `${UNSENT}${Date.now()}`,
      text,
      fromMe: true,
      fromUsername: null,
      createdTime: new Date().toISOString(),
    };
    const takeBack = (error: string) => {
      setMessages((shown) => shown.filter((msg) => msg.id !== unsent.id));
      setDraft(text);
      setSendError(error);
    };
    setMessages((shown) => [...shown, unsent]);
    setDraft("");

    try {
      const res = await fetch("/api/instagram/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instagramAccountId: accountId,
          conversationId: active.id,
          recipientId: active.contact.id,
          text,
        }),
      });
      const data = await res.json();
      if (data.success) {
        await load(active.id, true);
        void reloadList(true);
      } else {
        takeBack(data.error ?? SEND_FAILED);
      }
    } catch {
      takeBack(SEND_FAILED);
    } finally {
      setSending(false);
    }
  }

  return {
    /** For the message pane, kept apart from the rest so the views can read the thread freely. */
    scrollRef,
    thread: {
      active,
      messages,
      loading,
      paused,
      pauseSaving,
      assignee,
      draft,
      setDraft,
      sending,
      sendError,
      replyWindow,
      windowClosed,
      open,
      close,
      togglePause,
      assign,
      send,
    },
  };
}

export type Thread = ReturnType<typeof useThread>["thread"];
