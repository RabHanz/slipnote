"use client";

/**
 * The inbox: the account's Instagram conversations with a reply box, beside
 * the escalations that need a person and the smart replies waiting for an OK.
 *
 * Replies follow Instagram's 24-hour rule: the thread shows how long is left,
 * and once it has passed the reply box locks (the server refuses too).
 */

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import AccountSelect from "@/components/account-select";
import ConversationList from "@/components/inbox/conversation-list";
import ThreadPane from "@/components/inbox/thread-pane";
import { useConversations, useInboxAccount, useTeammates, useThread } from "@/components/inbox/use-inbox";
import NeedsYouPanel from "@/components/needs-you-panel";
import SmartRepliesPanel from "@/components/smart-replies-panel";

const TABS = [
  ["messages", "Messages"],
  ["needs", "Needs you"],
  ["smart", "Replies for your OK"],
] as const;
type Tab = (typeof TABS)[number][0];

/** Links open a tab: ?view=smart from Today's waiting replies, ?escalation=<id> from an escalation notice. */
function tabFromLink(params: URLSearchParams): Tab {
  if (params.get("escalation") || params.get("view") === "needs") return "needs";
  return params.get("view") === "smart" ? "smart" : "messages";
}

export default function InboxPage() {
  const params = useSearchParams();
  const focusEscalation = params.get("escalation");
  const [tab, setTab] = useState<Tab>(() => tabFromLink(params));

  const team = useTeammates();
  const { accounts, accountId, setAccountId } = useInboxAccount();
  const list = useConversations(accountId);
  const { thread, scrollRef } = useThread(accountId, list.conversations, list.reload);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex gap-5 text-sm" role="tablist">
            {TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`border-b-2 pb-1 font-display text-xl ${
                  tab === key ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {accounts.length > 1 && (
          <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} includeAll={false} />
        )}
      </div>

      {tab === "needs" ? (
        <NeedsYouPanel accountId={accountId} focusId={focusEscalation} />
      ) : tab === "smart" ? (
        <SmartRepliesPanel accountId={accountId} />
      ) : (
        // On a phone the list scrolls with the page and an open thread covers it (thread-pane.tsx).
        // From sm up both scroll inside a box that ends above the bottom bar, so the reply box always shows.
        <div className="grid grid-cols-1 sm:h-[calc(100dvh-21rem)] sm:min-h-80 sm:grid-cols-[320px_1fr] sm:gap-8 sm:overflow-hidden lg:h-[calc(100dvh-17.75rem)]">
          <ConversationList
            conversations={list.conversations}
            loading={list.loading}
            error={list.error}
            openId={thread.active?.id ?? null}
            threadShown={!!thread.active}
            onOpen={thread.open}
          />
          <ThreadPane thread={thread} from={accounts.find((a) => a.id === accountId)?.username} team={team} scrollRef={scrollRef} />
        </div>
      )}
    </div>
  );
}
