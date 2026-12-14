import { parseCsv } from "@/lib/utils/csv";

/**
 * The hand-off between the CSV import page and the campaign builder: the page
 * stages the rows (and the chosen account) in localStorage, and the builder
 * opens them one at a time.
 */
export const IMPORT_QUEUE_KEY = "slipnote-import-queue";
export const IMPORT_ACCOUNT_KEY = "slipnote-import-account";

/** One campaign to open in the builder, prefilled. Every text field is trimmed; empty means unset. */
export interface ImportRow {
  name: string;
  keywords: string[];
  dmMessage: string;
  publicReply: string;
  trackedUrl: string;
  openingDmMessage: string;
  openingDmButtonLabel: string;
}

const MAX_KEYWORDS = 10;

/**
 * Turns a pasted CSV into import rows. Needs `keywords` (one cell, split on
 * commas or semicolons) and `dm_message` (or `message`) on every row; the
 * error names the first data row that lacks either.
 */
export function importRowsFromCsv(csv: string): { rows: ImportRow[] } | { error: string } {
  const records = parseCsv(csv);
  if (records.length === 0) return { error: "Paste a CSV with a header row and at least one campaign." };

  const rows: ImportRow[] = [];
  for (const [index, record] of records.entries()) {
    const cell = (column: string) => (record[column] ?? "").trim();
    const keywords = cell("keywords")
      .split(/[,;]/)
      .map((k) => k.trim())
      .filter(Boolean)
      .slice(0, MAX_KEYWORDS);
    const dmMessage = (record.dm_message ?? record.message ?? "").trim();
    if (keywords.length === 0 || !dmMessage) {
      return { error: `Row ${index + 1} is missing keywords or a message.` };
    }

    rows.push({
      name: cell("name"),
      keywords,
      dmMessage,
      publicReply: cell("public_reply"),
      trackedUrl: cell("tracked_url"),
      openingDmMessage: cell("opening_dm"),
      openingDmButtonLabel: cell("opening_dm_button"),
    });
  }
  return { rows };
}
