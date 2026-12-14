import type { ConversationListItem } from "@/lib/capabilities/handlers/conversations";
import { dayHeading, shortTime } from "./when";

interface ConversationListProps {
  conversations: ConversationListItem[];
  loading: boolean;
  error: string | null;
  openId: string | null;
  /** A thread is showing, so on a phone the list steps aside. */
  threadShown: boolean;
  onOpen: (conversationId: string) => void;
}

const note = (className: string, words: string) => <p className={`px-4 py-6 text-sm ${className}`}>{words}</p>;

/** Who wrote, newest first, under a heading for each day. On a phone it gives way to an open thread. */
export default function ConversationList({ conversations, loading, error, openId, threadShown, onOpen }: ConversationListProps) {
  return (
    <div className={`min-h-0 flex-col sm:flex ${threadShown ? "hidden" : "flex"}`}>
      <p className="label-mono shrink-0 border-b border-foreground pb-2">Who wrote, latest first</p>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading
          ? note("text-muted", "Loading…")
          : error
            ? note("text-error", error)
            : conversations.length === 0
              ? note("text-muted", "No conversations yet.")
              : conversations.map((conversation, i) => {
                  const day = dayHeading(conversation.updatedTime);
                  const startsDay = i === 0 || day !== dayHeading(conversations[i - 1].updatedTime);
                  return (
                    <div key={conversation.id}>
                      {startsDay && day && <p className="label-mono pb-1 pt-4">{day}</p>}
                      <ConversationRow
                        conversation={conversation}
                        isOpen={conversation.id === openId}
                        onOpen={() => onOpen(conversation.id)}
                      />
                    </div>
                  );
                })}
      </div>
    </div>
  );
}

function ConversationRow({
  conversation: { contact, updatedTime, lastMessage },
  isOpen,
  onOpen,
}: {
  conversation: ConversationListItem;
  isOpen: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`block w-full border-b border-border px-3 py-3 text-left ${
        isOpen ? "bg-foreground text-background" : "hover:bg-surface-hover"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-display text-xl leading-tight">@{contact.username ?? "unknown"}</span>
        <span className="shrink-0 font-mono text-[11px] opacity-60">{shortTime(updatedTime)}</span>
      </div>
      {lastMessage && (
        <p className="mt-0.5 truncate text-sm opacity-70">
          {lastMessage.fromMe ? "You: " : ""}
          {lastMessage.text || "(no text)"}
        </p>
      )}
    </button>
  );
}
