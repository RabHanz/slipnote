import Link from "next/link";
import type { KeyboardEvent, RefObject } from "react";
import type { ThreadMessage } from "@/lib/capabilities/handlers/conversation";
import { formatTimeLeft, type WindowState } from "@/lib/messaging/window";
import MessageContentView from "./message-content";
import type { Teammate, Thread } from "./use-inbox";
import { dayAndTime } from "./when";

/** The open conversation: who it is with, its messages and the reply box. On a phone it fills the screen. */
export default function ThreadPane({
  thread,
  from,
  team,
  scrollRef,
}: {
  thread: Thread;
  /** The account a reply goes out from. */
  from?: string;
  team: Teammate[];
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const { active } = thread;
  return (
    <div
      className={`min-h-0 min-w-0 flex-col border-foreground sm:border-l-2 sm:pl-8 ${
        active
          ? "flex max-sm:fixed max-sm:inset-x-0 max-sm:bottom-[calc(3.625rem+env(safe-area-inset-bottom))] max-sm:top-[calc(3.625rem+env(safe-area-inset-top))] max-sm:z-30 max-sm:bg-background max-sm:px-4 max-sm:pb-2 max-sm:pt-1"
          : "hidden sm:flex"
      }`}
    >
      {!active ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center font-display text-3xl text-muted">
          Pick someone on the left to read and reply.
        </div>
      ) : (
        <>
          <ThreadHeader thread={thread} handle={active.contact.username} team={team} />
          <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto py-5">
            {thread.loading && thread.messages.length === 0 ? (
              <p className="text-sm text-muted">Loading…</p>
            ) : thread.messages.length === 0 ? (
              <p className="text-sm text-muted">No messages.</p>
            ) : (
              <>
                {thread.messages.length >= MOST_MESSAGES && (
                  <p className="text-center text-xs text-muted">Instagram shares only the newest messages. Earlier ones are in the Instagram app.</p>
                )}
                {thread.messages.map((message) => (
                  <Bubble key={message.id} message={message} handle={active.contact.username} />
                ))}
              </>
            )}
          </div>
          <Composer thread={thread} from={from} />
        </>
      )}
    </div>
  );
}

function ThreadHeader({ thread, handle, team }: { thread: Thread; handle: string | null; team: Teammate[] }) {
  const { paused } = thread;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-foreground pb-2 text-foreground">
      <button
        type="button"
        onClick={thread.close}
        className="-ml-2 rounded px-2 py-2 text-muted hover:text-foreground sm:hidden"
        aria-label="Back to conversations"
      >
        Back
      </button>
      {handle ? (
        <Link href={`/people/find?username=${encodeURIComponent(handle)}`} className="min-w-0 flex-1 truncate py-1 font-display text-2xl hover:underline" title="Everything said with them, and what is remembered">
          @{handle}
        </Link>
      ) : (
        <span className="min-w-0 flex-1 truncate py-1 font-display text-2xl">@unknown</span>
      )}
      <div className="flex w-full gap-2 sm:w-auto">
        {/* Assigning only means something with more than one person on the team. */}
        {team.length > 1 && (
          <select
            value={thread.assignee}
            onChange={(e) => void thread.assign(e.target.value)}
            aria-label="Who answers this person"
            className="min-w-0 rounded-md border border-border bg-surface px-2 py-1.5 text-xs text-foreground"
          >
            <option value="">Not assigned</option>
            {team.map((mate) => (
              <option key={mate.id} value={mate.id}>
                {mate.label}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={() => void thread.togglePause()}
          disabled={thread.pauseSaving}
          aria-pressed={paused}
          title={
            paused
              ? "No automatic messages go to this person until you turn them back on."
              : "Stop automatic messages to this person while you talk to them yourself."
          }
          className={`min-h-9 shrink-0 rounded-md border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 ${
            paused ? "border-amber-500/40 bg-amber-500/10 text-amber-600" : "border-border text-muted hover:text-foreground"
          }`}
        >
          {paused ? "Automations paused · Turn on" : "Pause automations"}
        </button>
      </div>
    </div>
  );
}

/** Instagram describes the 20 newest messages of a thread and no more. */
const MOST_MESSAGES = 20;

function Bubble({ message: { fromMe, text, content, reaction, createdTime }, handle }: { message: ThreadMessage; handle: string | null }) {
  return (
    <div className={`flex ${fromMe ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[75%] px-4 py-2.5 text-sm ${
          fromMe
            ? "rounded-sm bg-foreground text-background shadow-[2px_2px_0_var(--color-accent)]"
            : "border border-border bg-surface text-foreground"
        }`}
      >
        {content && <MessageContentView content={content} handle={handle} />}
        {text && <p className={`whitespace-pre-wrap break-words${content ? " mt-2" : ""}`}>{text}</p>}
        <p className={`mt-1 text-[10px] ${fromMe ? "text-background/60" : "text-muted"}`}>
          {dayAndTime(createdTime)}
          {reaction && <span className="ml-2 text-sm">{reaction}</span>}
        </p>
      </div>
    </div>
  );
}

/** Instagram's 24-hour rule, said plainly: how long is left, or why the box is locked. */
function WindowNote({ replyWindow }: { replyWindow: WindowState }) {
  return (
    <p className={`mb-2 text-xs ${replyWindow.open ? "text-muted" : "text-error"}`} data-testid="reply-window">
      {replyWindow.open
        ? `You can reply for ${formatTimeLeft(replyWindow.msLeft)} more. Instagram allows replies up to 24 hours after their last message.`
        : "You can't reply right now. Instagram allows replies only within 24 hours of their last message. You can reply as soon as they write again."}
    </p>
  );
}

function Composer({ thread, from }: { thread: Thread; from?: string }) {
  const { draft, windowClosed } = thread;

  // Enter sends; Shift+Enter starts a new line. A phone's keyboard has no such pair: there Enter is a new line.
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || window.matchMedia?.("(pointer: coarse)").matches) return;
    e.preventDefault();
    void thread.send();
  };

  return (
    <div className="shrink-0 border-t-2 border-foreground pt-3">
      {thread.replyWindow && <WindowNote replyWindow={thread.replyWindow} />}
      {thread.sendError && <p className="mb-2 text-xs text-error">{thread.sendError}</p>}
      <div className="flex items-end gap-2">
        <textarea
          value={draft}
          onChange={(e) => thread.setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          disabled={windowClosed}
          aria-label="Your reply"
          title="Enter sends, Shift+Enter starts a new line"
          placeholder={windowClosed ? "Waiting for them to write again" : from ? `Reply as @${from}` : "Write a reply"}
          className="max-h-32 min-h-[40px] flex-1 resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none disabled:opacity-60"
        />
        <button
          type="button"
          onClick={() => void thread.send()}
          disabled={thread.sending || !draft.trim() || windowClosed}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          {thread.sending ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}
