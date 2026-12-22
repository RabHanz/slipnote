import Link from "next/link";
import type { KeyboardEvent, RefObject } from "react";
import type { ThreadMessage } from "@/lib/capabilities/handlers/conversation";
import { formatTimeLeft, type WindowState } from "@/lib/messaging/window";
import type { Teammate, Thread } from "./use-inbox";
import { shortTime } from "./when";

/** The open conversation: who it is with, its messages and the reply box. On a phone it fills the screen. */
export default function ThreadPane({
  thread,
  team,
  scrollRef,
}: {
  thread: Thread;
  team: Teammate[];
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const { active } = thread;
  return (
    <div className={`min-h-0 flex-col border-foreground sm:border-l-2 sm:pl-8 ${active ? "flex" : "hidden sm:flex"}`}>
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
              thread.messages.map((message) => <Bubble key={message.id} message={message} />)
            )}
          </div>
          <Composer thread={thread} />
        </>
      )}
    </div>
  );
}

function ThreadHeader({ thread, handle, team }: { thread: Thread; handle: string | null; team: Teammate[] }) {
  const { paused } = thread;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-foreground pb-2 text-foreground">
      <button
        type="button"
        onClick={thread.close}
        className="-ml-1 rounded px-2 py-1 text-muted hover:text-foreground sm:hidden"
        aria-label="Back to conversations"
      >
        Back
      </button>
      {handle ? (
        <Link href={`/people/find?username=${encodeURIComponent(handle)}`} className="truncate font-display text-2xl hover:underline" title="Everything said with them, and what is remembered">
          @{handle}
        </Link>
      ) : (
        <span className="truncate font-display text-2xl">@unknown</span>
      )}
      {/* Assigning only means something with more than one person on the team. */}
      {team.length > 1 && (
        <select
          value={thread.assignee}
          onChange={(e) => void thread.assign(e.target.value)}
          aria-label="Who answers this person"
          className="ml-auto shrink-0 rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground"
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
        className={`ml-auto shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
          paused ? "border-amber-500/40 bg-amber-500/10 text-amber-600" : "border-border text-muted hover:text-foreground"
        }`}
      >
        {paused ? "Automations paused · Turn on" : "Pause automations"}
      </button>
    </div>
  );
}

function Bubble({ message: { fromMe, text, createdTime } }: { message: ThreadMessage }) {
  return (
    <div className={`flex ${fromMe ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[75%] px-4 py-2.5 text-sm ${
          fromMe
            ? "rounded-sm bg-foreground text-background shadow-[2px_2px_0_var(--color-accent)]"
            : "border border-border bg-surface text-foreground"
        }`}
      >
        <p className="whitespace-pre-wrap break-words">{text}</p>
        <p className={`mt-1 text-[10px] ${fromMe ? "text-background/60" : "text-muted"}`}>{shortTime(createdTime)}</p>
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

function Composer({ thread }: { thread: Thread }) {
  const { draft, windowClosed } = thread;

  // Enter sends; Shift+Enter starts a new line.
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey) return;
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
          placeholder={
            windowClosed ? "Waiting for them to write again" : "Write a reply…  (Enter to send, Shift+Enter for a new line)"
          }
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
