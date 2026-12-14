/** "Describe it and we'll draft it": turns a sentence into prefilled builder fields. */

import { useState } from "react";
import type { ImportRow } from "@/lib/import-queue";
import { TEXTAREA_CLASS } from "./fields";

/** The draft endpoint refuses anything shorter, so the button waits for it. */
const MIN_DESCRIPTION_LENGTH = 10;

export function DraftAssistant({
  onDraft,
  onError,
}: {
  onDraft: (row: ImportRow) => void;
  /** Called with null when a new draft starts, then with a message if it fails. */
  onError: (message: string | null) => void;
}) {
  const [description, setDescription] = useState("");
  const [drafting, setDrafting] = useState(false);

  async function draft() {
    setDrafting(true);
    onError(null);
    try {
      const res = await fetch("/api/automations/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description }),
      });
      const body = await res.json();
      if (body.success) onDraft(body.data);
      else onError(body.error ?? "No draft");
    } catch {
      onError("No draft");
    } finally {
      setDrafting(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-dashed border-border p-3" data-testid="campaign-assistant">
      <label className="text-sm font-semibold text-foreground" htmlFor="describe">
        Describe it and we&apos;ll draft it
      </label>
      <textarea
        id="describe"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="People who comment FRIDGE on my reel get the printable fridge sheet: https://example.com/sheet"
        rows={2}
        maxLength={2000}
        className={TEXTAREA_CLASS}
      />
      <button
        type="button"
        disabled={drafting || description.trim().length < MIN_DESCRIPTION_LENGTH}
        onClick={() => void draft()}
        className="rounded border border-border px-3 py-1.5 text-sm text-foreground hover:bg-surface disabled:opacity-50"
      >
        {drafting ? "Drafting…" : "Draft it"}
      </button>
      <p className="text-xs text-muted">
        It fills in the fields below. Check them and pick the post; nothing goes live until you tap Start listening.
      </p>
    </div>
  );
}
