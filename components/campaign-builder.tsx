"use client";

/**
 * Campaign builder: creates or edits one comment-to-DM campaign. The form is
 * on the left and a live phone preview on the right (folded above the form
 * on phones). The same screen walks through a CSV import one row at a time.
 *
 * The form is one plain object (lib/campaigns/form.ts holds its defaults,
 * prefill, validation and save payload); this file loads data, saves, and
 * lays out the sections from ./campaign-builder/.
 */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { AccountOption } from "@/components/account-select";
import CampaignPreview, { type PreviewTab } from "@/components/campaign-preview";
import CampaignExtrasPanel, {
  cleanExtras,
  DEFAULT_EXTRAS,
  extrasFromCampaign,
  type CampaignExtras,
} from "@/components/campaign-extras";
import { builderPreviewContent } from "@/lib/campaigns/display";
import {
  EMPTY_FORM,
  buildCampaignPayload,
  formFromCampaign,
  formFromImportRow,
  saveErrorMessage,
  validateCampaignForm,
  type CampaignForm,
} from "@/lib/campaigns/form";
import type { SavedCampaign } from "@/lib/campaigns/types";
import { IMPORT_ACCOUNT_KEY, IMPORT_QUEUE_KEY, type ImportRow } from "@/lib/import-queue";
import { DraftAssistant } from "./campaign-builder/draft-assistant";
import type { UpdateForm } from "./campaign-builder/fields";
import { CampaignHeader, ImportBanner } from "./campaign-builder/header";
import { useAccountAvatar, useUsedPosts } from "./campaign-builder/hooks";
import { DmSection, SendSection } from "./campaign-builder/message-sections";
import { NameAndAccount, TriggerSection } from "./campaign-builder/trigger-section";
import { WordsSection } from "./campaign-builder/words-section";

/** The list endpoint also returns the extra settings read by extrasFromCampaign. */
type LoadedCampaign = SavedCampaign & Record<string, unknown>;

interface CampaignBuilderProps {
  mode: "new" | "edit";
  campaignId?: string;
}

/** Shown in the preview until the accounts load. */
const FALLBACK_USERNAME = "yourbrand";

// The staged import lives in localStorage; storage can be full or blocked
// (private mode), and losing the queue there is acceptable.
function storeImportQueue(rows: ImportRow[]) {
  try {
    window.localStorage.setItem(IMPORT_QUEUE_KEY, JSON.stringify(rows));
  } catch {
    // see above
  }
}

function clearStoredImport() {
  try {
    window.localStorage.removeItem(IMPORT_QUEUE_KEY);
    window.localStorage.removeItem(IMPORT_ACCOUNT_KEY);
  } catch {
    // see above
  }
}

/** The staged rows and account, or null when there is no usable import. */
function readStoredImport(): { rows: ImportRow[]; accountId: string | null } | null {
  try {
    const raw = window.localStorage.getItem(IMPORT_QUEUE_KEY);
    const accountId = window.localStorage.getItem(IMPORT_ACCOUNT_KEY);
    if (!raw) return null;
    const rows = JSON.parse(raw) as ImportRow[];
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return { rows, accountId };
  } catch {
    return null; // a malformed queue is ignored
  }
}

export default function CampaignBuilder({ mode, campaignId }: CampaignBuilderProps) {
  const router = useRouter();

  const [loading, setLoading] = useState(mode === "edit");
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState<CampaignForm>(EMPTY_FORM);
  const [extras, setExtras] = useState<CampaignExtras>(DEFAULT_EXTRAS);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);

  const [previewTab, setPreviewTab] = useState<PreviewTab>("dm");
  const [previewOpen, setPreviewOpen] = useState(false);

  // A post shared into the app from the share sheet arrives as ?post=<link>.
  const [sharedPostUrl] = useState<string | null>(() =>
    mode === "new" && typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("post") : null
  );

  // CSV import: the rows still to do (the first is on screen) and how many
  // there were. While importing, each save loads the next row instead of
  // returning to the list.
  const [importQueue, setImportQueue] = useState<ImportRow[] | null>(null);
  const [importTotal, setImportTotal] = useState(0);

  const update: UpdateForm = useCallback(
    (change) => setForm((f) => ({ ...f, ...(typeof change === "function" ? change(f) : change) })),
    []
  );

  const avatarUrl = useAccountAvatar(form.instagramAccountId);
  const { usedPosts, markUsed } = useUsedPosts(form.instagramAccountId, mode === "edit" ? campaignId : undefined);

  const applyRow = useCallback((row: ImportRow) => {
    setForm((f) => formFromImportRow(row, f));
    setError(null);
  }, []);

  // Accounts feed the selector and the preview's username in both modes.
  useEffect(() => {
    fetch("/api/dashboard/stats")
      .then((r) => r.json())
      .then((body) => {
        if (!body.success) return;
        const list: AccountOption[] = body.data.instagramAccounts ?? [];
        setAccounts(list);
        // An account already chosen (edited campaign, import) wins; between several, the person chooses.
        setForm((f) => ({
          ...f,
          instagramAccountId: f.instagramAccountId || (list.length === 1 ? list[0].id : ""),
        }));
      })
      .catch(() => setAccounts([]));
  }, []);

  // Editing: load the campaign into the form.
  useEffect(() => {
    if (mode !== "edit" || !campaignId) return;
    fetch("/api/automations", { cache: "no-store" })
      .then((r) => r.json())
      .then((body) => {
        if (!body.success) return setNotFound(true);
        const campaign = (body.data as LoadedCampaign[]).find((c) => c.id === campaignId);
        if (!campaign) return setNotFound(true);
        setForm((f) => formFromCampaign(campaign, f));
        setExtras(extrasFromCampaign(campaign));
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [mode, campaignId]);

  // Creating: pick up a CSV import staged by the import page.
  useEffect(() => {
    if (mode !== "new") return;
    const staged = readStoredImport();
    if (!staged) return;
    /* eslint-disable react-hooks/set-state-in-effect -- one-time hydration from storage */
    setImportQueue(staged.rows);
    setImportTotal(staged.rows.length);
    if (staged.accountId) update({ instagramAccountId: staged.accountId });
    applyRow(staged.rows[0]);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [mode, update, applyRow]);

  const username = accounts.find((a) => a.id === form.instagramAccountId)?.username ?? FALLBACK_USERNAME;

  function backToList() {
    // refresh() busts the router cache so the list shows the change instead of
    // a stale (possibly empty) campaigns page.
    router.push("/campaigns");
    router.refresh();
  }

  /**
   * Loads the next imported row. Returns false when there is none left (or no
   * import at all), after clearing the finished import from storage.
   */
  function advanceImport(): boolean {
    if (!importQueue) return false;
    if (importQueue.length > 1) {
      const remaining = importQueue.slice(1);
      storeImportQueue(remaining);
      setImportQueue(remaining);
      applyRow(remaining[0]);
      window.scrollTo({ top: 0 });
      return true;
    }
    clearStoredImport();
    return false;
  }

  /** Skips the current imported row without saving it. */
  function skipRow() {
    if (!importQueue) return;
    setError(null);
    if (!advanceImport()) backToList();
  }

  async function save(isActive: boolean) {
    setError(null);
    const problem = validateCampaignForm(form, extras);
    if (problem) return setError(problem);

    setSaving(true);
    const payload = buildCampaignPayload(form, { username, isActive, extras: cleanExtras(extras) });
    try {
      const res = await fetch(mode === "new" ? "/api/automations" : `/api/automations?id=${campaignId}`, {
        method: mode === "new" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!body.success) {
        setError(saveErrorMessage(body));
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      // Flag the post as taken right away so the next imported row shows it.
      if (form.triggerScope === "specific" && form.postId) markUsed(form.postId, payload.name);
      if (advanceImport()) return;
      backToList();
    } catch {
      setError("Failed to save campaign");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="panel h-64 rounded" />;
  }

  if (notFound) {
    return (
      <div className="panel rounded p-8 text-center">
        <p className="text-sm text-muted">Campaign not found.</p>
        <button
          onClick={() => router.push("/campaigns")}
          className="mt-4 rounded border border-border px-4 py-2 text-sm text-muted hover:text-foreground"
        >
          Back to campaigns
        </button>
      </div>
    );
  }

  // New campaigns start listening; edits keep their status (Pause / Start
  // listening in the header change it).
  const saveKeepingStatus = () => save(mode === "new" ? true : form.isActive);
  const saveLabel = saving ? "Saving…" : mode === "new" ? "Start listening" : "Save changes";

  return (
    <div className="space-y-6">
      {importQueue && <ImportBanner position={importTotal - importQueue.length + 1} total={importTotal} />}

      <CampaignHeader
        mode={mode}
        form={form}
        saving={saving}
        importRowsLeft={importQueue ? importQueue.length : null}
        saveLabel={saveLabel}
        onSave={saveKeepingStatus}
        onSaveWithStatus={save}
        onSkip={skipRow}
      />

      {/* min-w-0 on the cells: a grid item defaults to min-width:auto, so a
          long string widens the whole page instead of wrapping. */}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-12">
        <div className="space-y-8 min-w-0">
          {error && <div className="rounded border border-error/20 bg-error/10 p-3 text-sm text-error">{error}</div>}

          {mode === "new" && <DraftAssistant onDraft={applyRow} onError={setError} />}

          <NameAndAccount form={form} update={update} accounts={accounts} />
          <TriggerSection form={form} update={update} usedPosts={usedPosts} sharedPostUrl={sharedPostUrl} />
          <WordsSection form={form} update={update} />
          <SendSection form={form} update={update} extras={extras} setExtras={setExtras} />
          <DmSection form={form} update={update} extras={extras} setExtras={setExtras} />

          <CampaignExtrasPanel
            value={extras}
            onChange={setExtras}
            followUpEnabled={form.followUpEnabled}
            firstFollowUpDelay={form.followUpEnabled ? form.followUpDelayMinutes : 0}
          />
        </div>

        {/* The preview. On phones it comes first, folded, so the form stays in reach. */}
        <div className="min-w-0 max-lg:order-first">
          <button
            type="button"
            onClick={() => setPreviewOpen((open) => !open)}
            aria-expanded={previewOpen}
            className="flex w-full items-center justify-between border border-foreground px-4 py-3 text-sm lg:hidden"
          >
            <span>What they see</span>
            <span aria-hidden="true">{previewOpen ? "−" : "+"}</span>
          </button>
          <div className={`lg:sticky lg:top-6 ${previewOpen ? "max-lg:mt-3" : "max-lg:hidden"}`}>
            <CampaignPreview
              tab={previewTab}
              onTabChange={setPreviewTab}
              username={username}
              avatarUrl={avatarUrl}
              postThumb={form.postThumb}
              {...builderPreviewContent(form)}
            />
          </div>
        </div>
      </div>

      {/* Phones: the main action stays at the thumb, above the tab bar. */}
      <div
        className="sticky z-30 -mx-4 border-t-2 border-foreground bg-background px-4 py-3 lg:hidden"
        style={{ bottom: "calc(3.5rem + env(safe-area-inset-bottom))" }}
      >
        <button
          type="button"
          onClick={saveKeepingStatus}
          disabled={saving}
          className="w-full rounded bg-accent py-3 text-sm font-medium text-white disabled:opacity-50"
        >
          {saveLabel}
        </button>
      </div>
    </div>
  );
}
