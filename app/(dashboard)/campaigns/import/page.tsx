"use client";

/**
 * Bulk import: paste a CSV of campaigns (everything but the post). The rows are
 * staged for the campaign builder, which opens each one prefilled so the owner
 * reviews it and picks its reel before saving.
 */

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AccountSelect, { type AccountOption } from "@/components/account-select";
import { IMPORT_ACCOUNT_KEY, IMPORT_QUEUE_KEY, importRowsFromCsv, type ImportRow } from "@/lib/import-queue";

// Two campaigns: one using every column, one with only the required ones and two keywords.
const SAMPLE = [
  "keywords,dm_message,public_reply,tracked_url,opening_dm,opening_dm_button",
  '"GUIDE","here\'s the guide: {link}","sent! check your DMs","https://yourstore.com/guide","hey! tap below and I\'ll send it","send it"',
  '"LINK,SHOP","grab it here: {link}","sent you a DM",,,',
].join("\n");

const OPTIONAL_COLUMNS = ["name", "public_reply", "tracked_url", "opening_dm", "opening_dm_button"];

function useInstagramAccounts() {
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selectedId, setSelectedId] = useState("");

  useEffect(() => {
    fetch("/api/dashboard/stats")
      .then((res) => res.json())
      .then((payload) => {
        if (!payload.success) return;
        const loaded: AccountOption[] = payload.data.instagramAccounts ?? [];
        setAccounts(loaded);
        setSelectedId(loaded[0]?.id ?? "");
      })
      .catch(() => setAccounts([]));
  }, []);

  return { accounts, selectedId, setSelectedId };
}

/** False when the browser refuses storage (full, or blocked in private mode). */
function stageImport(rows: ImportRow[], accountId: string): boolean {
  try {
    window.localStorage.setItem(IMPORT_QUEUE_KEY, JSON.stringify(rows));
    // An abandoned earlier import may have left its account behind.
    if (accountId) window.localStorage.setItem(IMPORT_ACCOUNT_KEY, accountId);
    else window.localStorage.removeItem(IMPORT_ACCOUNT_KEY);
    return true;
  } catch {
    return false;
  }
}

const Column = ({ name }: { name: string }) => <code className="text-accent">{name}</code>;

export default function ImportCampaignsPage() {
  const router = useRouter();
  const { accounts, selectedId, setSelectedId } = useInstagramAccounts();
  const [csv, setCsv] = useState("");
  const [error, setError] = useState<string | null>(null);

  function startImport() {
    const parsed = importRowsFromCsv(csv);
    if ("error" in parsed) return setError(parsed.error);
    if (!stageImport(parsed.rows, selectedId)) return setError("Could not stage the import in this browser.");
    setError(null);
    router.push("/campaigns/new");
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-lg font-semibold">Import campaigns</h1>
        <p className="text-sm text-muted mt-1">
          Paste a CSV with one row per campaign. Each row opens in the builder
          prefilled and editable, so you can review it and pick the reel before
          saving. Required columns are <Column name="keywords" /> and{" "}
          <Column name="dm_message" />. Optional:{" "}
          {OPTIONAL_COLUMNS.map((name, i) => (
            <Fragment key={name}>
              {i > 0 && ", "}
              <Column name={name} />
            </Fragment>
          ))}
          . Keywords go in one cell, separated by commas. Use{" "}
          <Column name="{link}" /> in the message to insert the tracked link.
        </p>
      </div>

      {error && (
        <div className="p-4 rounded bg-error/10 border border-error/20 text-error text-sm">{error}</div>
      )}

      {accounts.length > 1 && (
        <div className="space-y-2">
          <p className="block text-sm font-medium text-foreground">Instagram account</p>
          <AccountSelect
            accounts={accounts}
            value={selectedId}
            onChange={setSelectedId}
            includeAll={false}
            label="Account"
          />
        </div>
      )}

      <div className="space-y-2">
        <label htmlFor="import-csv" className="block text-sm font-medium text-foreground">
          CSV
        </label>
        <textarea
          id="import-csv"
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
          placeholder={SAMPLE}
          rows={10}
          className="w-full px-4 py-3 rounded bg-surface border border-border text-sm font-mono text-foreground placeholder:text-zinc-600 focus:border-accent/40 focus:outline-none resize-y"
        />
        <button type="button" onClick={() => setCsv(SAMPLE)} className="text-xs text-muted hover:text-foreground">
          Fill with a sample
        </button>
      </div>

      <div className="flex items-center gap-4">
        <button
          onClick={startImport}
          className="px-5 py-2 rounded bg-accent text-sm font-medium text-white hover:bg-accent-hover"
        >
          Review and import
        </button>
        <button
          onClick={() => router.push("/campaigns")}
          className="px-5 py-2 rounded text-sm text-muted hover:text-foreground border border-border"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
