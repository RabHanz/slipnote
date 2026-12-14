// Turns Prisma groupBy rows into the numbers the dashboard and reports show.

type GroupCount<Field extends string> =
  | number
  | ({ [K in Field]?: number } & { _all?: number });

export interface StatusCountRow {
  status: string;
  _count: GroupCount<"status">;
}

export interface KeywordCountRow {
  matchedKeyword: string | null;
  _count: GroupCount<"matchedKeyword">;
}

/** A groupBy count is a bare number, `{ <field>: n }` or `{ _all: n }`. */
function countOf(value: StatusCountRow["_count"] | KeywordCountRow["_count"]): number {
  if (typeof value === "number") return value;
  const byField =
    "status" in value && typeof value.status === "number"
      ? value.status
      : "matchedKeyword" in value && typeof value.matchedKeyword === "number"
        ? value.matchedKeyword
        : undefined;
  return byField ?? value._all ?? 0;
}

/** Click-through rate as a percentage with one decimal place. */
export function calculateCtr(clicks: number, sent: number) {
  if (sent <= 0) return 0;
  // Raw clicks can exceed sends (repeat clicks, link-preview bots hitting the
  // tracked URL), which makes a "rate" over 100% — cap it so CTR stays sane.
  return Math.min(100, Number(((clicks / sent) * 100).toFixed(1)));
}

/** Sent, skipped (any SKIPPED_* reason) and failed DM totals. */
export function summarizeDmStatuses(rows: StatusCountRow[]) {
  const summary = { sent: 0, skipped: 0, failed: 0 };
  for (const { status, _count } of rows) {
    const count = countOf(_count);
    if (status === "SENT") summary.sent += count;
    else if (status === "FAILED") summary.failed += count;
    else if (status.startsWith("SKIPPED_")) summary.skipped += count;
  }
  return summary;
}

/** The most-matched keywords, busiest first, ties in keyword order. */
export function normalizeTopKeywords(rows: KeywordCountRow[], limit = 5) {
  return rows
    .flatMap(({ matchedKeyword, _count }) =>
      matchedKeyword ? [{ keyword: matchedKeyword, count: countOf(_count) }] : []
    )
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword))
    .slice(0, limit);
}
