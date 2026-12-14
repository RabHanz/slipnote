/** The top of the builder: import progress, the campaign read as one sentence, and the save actions. */

import { campaignSentence } from "@/lib/campaigns/display";
import type { CampaignForm } from "@/lib/campaigns/form";
import { Blank } from "./fields";

const SECONDARY_BUTTON_CLASS =
  "rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted hover:text-foreground disabled:opacity-50";

export function ImportBanner({ position, total }: { position: number; total: number }) {
  return (
    <div className="rounded border border-accent/30 bg-accent/5 px-4 py-3 text-sm">
      <span className="font-medium text-foreground">
        Importing {position} of {total}.
      </span>{" "}
      <span className="text-muted">
        Fields are prefilled from your CSV. Pick the reel, edit anything, and save to load the next one — or Skip if
        you don&rsquo;t want this one.
      </span>
    </div>
  );
}

/** Each blank links to the section that fills it. */
function CampaignSentence({ form }: { form: CampaignForm }) {
  const { words, post, reply, note } = campaignSentence(form);
  return (
    <p className="mt-2 max-w-4xl font-display text-3xl leading-[1.15] sm:text-[2.6rem]">
      When someone comments{" "}
      <Blank href="#words" empty={words.empty}>
        {words.text}
      </Blank>{" "}
      on{" "}
      <Blank href="#when" empty={post.empty}>
        {post.text}
      </Blank>
      {reply !== null && (
        <>
          , reply <Blank href="#words">“{reply}”</Blank>
        </>
      )}{" "}
      and send{" "}
      <Blank href="#note" empty={note.empty}>
        {note.text}
      </Blank>
      .
    </p>
  );
}

export function CampaignHeader({
  mode,
  form,
  saving,
  importRowsLeft,
  saveLabel,
  onSave,
  onSaveWithStatus,
  onSkip,
}: {
  mode: "new" | "edit";
  form: CampaignForm;
  saving: boolean;
  /** Rows still queued, counting the current one; null when not importing. */
  importRowsLeft: number | null;
  saveLabel: string;
  onSave: () => void;
  /** Saves with the campaign started (true) or paused (false). */
  onSaveWithStatus: (isActive: boolean) => void;
  onSkip: () => void;
}) {
  return (
    <div className="flex flex-col gap-5 border-b border-border pb-6 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          {mode === "edit" ? (
            <>
              <span className="label-mono !text-foreground truncate">{form.name || "Untitled keyword"}</span>
              <span className={`label-mono ${form.isActive ? "!text-success" : ""}`}>
                {form.isActive ? "● Listening" : "○ Paused"}
              </span>
            </>
          ) : (
            <span className="label-mono">Reads as</span>
          )}
        </div>
        <CampaignSentence form={form} />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {importRowsLeft !== null && (
          <button type="button" onClick={onSkip} disabled={saving} className={SECONDARY_BUTTON_CLASS}>
            {importRowsLeft > 1 ? "Skip" : "Skip & finish"}
          </button>
        )}
        {mode === "edit" && (
          <button
            type="button"
            onClick={() => onSaveWithStatus(!form.isActive)}
            disabled={saving}
            className={SECONDARY_BUTTON_CLASS}
          >
            {form.isActive ? "Pause" : "Start listening"}
          </button>
        )}
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          className="max-lg:hidden rounded-lg bg-accent px-5 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          {saveLabel}
        </button>
      </div>
    </div>
  );
}
