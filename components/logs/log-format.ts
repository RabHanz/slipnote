/** What the logs page shows for a log row, worked out from GET /api/logs. Pure. */

export interface DmLogRow {
  id: string;
  commenterId: string;
  commenterName: string | null;
  commentText: string;
  /** "Comment", "Message", "Button tap", ... */
  kind: string;
  postPermalink: string | null;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  automation: { name: string; keywords: string[] };
  instagramAccount: { username: string };
}

export interface LogPage {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const STATUS_FILTERS = [
  "ALL",
  "SENT",
  "FAILED",
  "PENDING",
  "SKIPPED_RATE_LIMIT",
  "SKIPPED_PLAN_LIMIT",
  "SKIPPED_DEDUP",
] as const;

export const LOGS_PER_PAGE = 20;

/** Today links here with ?status=FAILED; anything not a filter starts on All. */
export function startingStatus(fromLink: string | null): string {
  return fromLink && (STATUS_FILTERS as readonly string[]).includes(fromLink) ? fromLink : "ALL";
}

/** "All", "SENT", ... and the skipped ones by their reason: "RATE LIMIT", "PLAN LIMIT", "DEDUP". */
export function statusFilterLabel(status: string): string {
  if (status === "ALL") return "All";
  return status.replace("SKIPPED_", "").replace("_", " ");
}

export function logsUrl(query: { status: string; accountId: string; page: number }): string {
  const params = new URLSearchParams({ page: String(query.page), limit: String(LOGS_PER_PAGE) });
  if (query.status !== "ALL") params.set("status", query.status);
  if (query.accountId !== "all") params.set("instagramAccountId", query.accountId);
  return `/api/logs?${params}`;
}

/** Their username, or the start of their Instagram id when Meta gave no name. */
export function personHandle(log: Pick<DmLogRow, "commenterName" | "commenterId">): string {
  return `@${log.commenterName ?? log.commenterId.slice(0, 8)}`;
}

/** "/p/ABC" from a post link: enough to recognise it, short enough for the column. */
export function postPath(permalink: string): string {
  return permalink.replace(/^https?:\/\/(www\.)?instagram\.com/, "").replace(/\/$/, "");
}

/** The words people wrote are shown for comments and messages; other kinds have none worth showing. */
export function showsText(kind: string): boolean {
  return kind === "Comment" || kind === "Message";
}

export function loggedAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** "21–40 of 45" */
export function pageRange({ page, limit, total }: LogPage): string {
  return `${(page - 1) * limit + 1}–${Math.min(page * limit, total)} of ${total}`;
}
