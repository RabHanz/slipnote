/** Small building blocks shared by the campaign builder's sections. */

import { Toggle } from "@/components/form-bits";
import type { CampaignForm } from "@/lib/campaigns/form";

/**
 * Applies a change to the builder form. Takes a patch, or a function of the
 * latest form for edits that depend on the current value (list edits).
 */
export type UpdateForm = (change: Partial<CampaignForm> | ((form: CampaignForm) => Partial<CampaignForm>)) => void;

/** Props every form section receives. */
export interface SectionProps {
  form: CampaignForm;
  update: UpdateForm;
}

export const INPUT_CLASS =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none";
export const TEXTAREA_CLASS = `${INPUT_CLASS} resize-none`;
export const HINT_CLASS = "text-xs text-muted";
/** The dashed "+ Add …" buttons that reveal more inputs. */
export const ADD_BUTTON_CLASS = "w-full rounded-lg border border-border py-2 text-sm text-muted hover:text-foreground";

/** A fill-in of the summary sentence that jumps to the field it comes from. */
export function Blank({ href, empty = false, children }: { href: string; empty?: boolean; children: React.ReactNode }) {
  return (
    <a
      href={href}
      className={`border-b-2 border-accent px-1 italic hover:bg-accent/10 ${empty ? "text-muted" : "text-accent"}`}
    >
      {children}
    </a>
  );
}

/** One choice of a radio-style group, drawn as a full-width row. */
export function Radio({
  checked,
  onSelect,
  children,
}: {
  checked: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={checked}
      className={`flex w-full items-center gap-3 border-b border-dashed border-border-hover py-2.5 text-left text-base transition-colors ${
        checked ? "font-medium" : "text-muted hover:text-foreground"
      }`}
    >
      <span
        className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
          checked ? "border-accent" : "border-border-hover"
        }`}
      >
        {checked && <span className="h-2 w-2 rounded-full bg-accent" />}
      </span>
      <span className={`flex-1 ${checked ? "text-foreground" : ""}`}>{children}</span>
    </button>
  );
}

/** A labelled switch on its own bordered row. */
export function ToggleRow({
  label,
  on,
  onToggle,
  spaced = false,
}: {
  label: React.ReactNode;
  on: boolean;
  onToggle: () => void;
  /** Keeps a gap between a long label and the switch. */
  spaced?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between ${spaced ? "gap-3 " : ""}rounded-lg border border-border px-3 py-2.5`}
    >
      <span className="text-sm text-foreground">{label}</span>
      <Toggle on={on} onToggle={onToggle} />
    </div>
  );
}

/** A bordered card with a switch; its settings show only while it is on. */
export function OptionCard({
  label,
  on,
  onToggle,
  stacked = false,
  children,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
  /** Sits under another card, so it keeps a gap above. */
  stacked?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`${stacked ? "mt-3 " : ""}rounded-lg border border-border p-3`}>
      <div className="flex items-center justify-between">
        <span className="text-sm text-foreground">{label}</span>
        <Toggle on={on} onToggle={onToggle} />
      </div>
      {on && <div className="mt-3 space-y-2">{children}</div>}
    </div>
  );
}
