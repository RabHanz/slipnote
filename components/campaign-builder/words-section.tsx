/** Which comment (or DM) text starts the campaign, and the public replies under the post. */

import { Section } from "@/components/form-bits";
import { MAX_PUBLIC_REPLIES } from "@/lib/campaigns/form";
import { HINT_CLASS, INPUT_CLASS, Radio, ToggleRow, type SectionProps } from "./fields";

export function WordsSection({ form, update }: SectionProps) {
  const anyWord = form.matchMode === "any";
  return (
    <Section id="words" title="With the words">
      <Radio checked={!anyWord} onSelect={() => update({ matchMode: "specific" })}>
        a specific word or words
      </Radio>
      {!anyWord && (
        <div className="space-y-1">
          <input
            value={form.keywordText}
            onChange={(e) => update({ keywordText: e.target.value })}
            placeholder="Enter a word or multiple"
            className={INPUT_CLASS}
          />
          <p className={HINT_CLASS}>Use commas to separate words</p>
        </div>
      )}
      <Radio checked={anyWord} onSelect={() => update({ matchMode: "any" })}>
        any word
      </Radio>

      <ToggleRow
        spaced
        label={`also reply when someone DMs ${anyWord ? "anything" : "these words"}`}
        on={form.dmTriggerEnabled}
        onToggle={() => update({ dmTriggerEnabled: !form.dmTriggerEnabled })}
      />
      {form.dmTriggerEnabled && (
        <p className={HINT_CLASS}>
          {anyWord
            ? "Every DM to this account gets the reply below — use with care."
            : "A DM containing any of these words gets the same reply, no comment needed."}
        </p>
      )}

      <ToggleRow
        label="also answer comments already there (last 7 days)"
        on={form.rewind}
        onToggle={() => update({ rewind: !form.rewind })}
      />
      <ToggleRow
        label="reply to their comments under the post"
        on={form.publicReplyEnabled}
        onToggle={() => update({ publicReplyEnabled: !form.publicReplyEnabled })}
      />
      {form.publicReplyEnabled && <PublicReplies form={form} update={update} />}
    </Section>
  );
}

/** Up to MAX_PUBLIC_REPLIES alternatives; the last one cannot be removed. */
function PublicReplies({ form, update }: SectionProps) {
  const replies = form.publicReplyMessages;
  const editReplies = (edit: (messages: string[]) => string[]) =>
    update((f) => ({ publicReplyMessages: edit(f.publicReplyMessages) }));

  return (
    <div className="space-y-2">
      {replies.map((message, i) => (
        // Rows have no identity beyond their position.
        <div key={i} className="flex items-center gap-2">
          <input
            value={message}
            onChange={(e) => {
              const text = e.target.value;
              editReplies((all) => all.map((m, idx) => (idx === i ? text : m)));
            }}
            placeholder="Sent you a DM! 📩"
            maxLength={1000}
            className={INPUT_CLASS}
          />
          {replies.length > 1 && (
            <button
              type="button"
              onClick={() => editReplies((all) => all.filter((_, idx) => idx !== i))}
              className="shrink-0 px-2 text-muted hover:text-error"
              aria-label="Remove reply"
            >
              ✕
            </button>
          )}
        </div>
      ))}
      {replies.length < MAX_PUBLIC_REPLIES && (
        <button
          type="button"
          onClick={() => editReplies((all) => [...all, ""])}
          className="text-xs font-medium text-accent hover:underline"
        >
          + Add another reply
        </button>
      )}
      <p className={HINT_CLASS}>One is picked at random each time, so replies don&apos;t look identical.</p>
    </div>
  );
}
