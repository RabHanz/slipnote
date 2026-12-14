import StatusBadge from "@/components/status-badge";
import { loggedAt, pageRange, personHandle, postPath, showsText, type DmLogRow, type LogPage } from "./log-format";

const COLUMNS = ["Person", "What they did", "Campaign", "Account", "Status", "Time"];
const LOADING_ROWS = 5;
const CELL = "px-4 py-4 sm:px-6";
const PAGER_BUTTON =
  "px-3 py-1.5 rounded-lg text-xs font-medium text-muted border border-border hover:text-foreground hover:border-border-hover transition-all disabled:opacity-30 disabled:pointer-events-none";

export function LogsTable({ logs, loading }: { logs: DmLogRow[]; loading: boolean }) {
  return (
    // Six columns don't fit a phone: the table keeps its width and scrolls inside the panel.
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="border-b border-border text-left">
            {COLUMNS.map((column) => (
              <th key={column} className="px-4 py-4 text-xs font-semibold text-muted uppercase tracking-wider sm:px-6">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {loading ? (
            Array.from({ length: LOADING_ROWS }, (_, i) => (
              <tr key={i}>
                <td colSpan={COLUMNS.length} className={CELL}>
                  <div className="h-4 bg-surface-hover rounded" />
                </td>
              </tr>
            ))
          ) : logs.length === 0 ? (
            <tr>
              <td colSpan={COLUMNS.length} className="px-4 py-12 text-center text-muted sm:px-6">
                No logs found
              </td>
            </tr>
          ) : (
            logs.map((log) => <LogRow key={log.id} log={log} />)
          )}
        </tbody>
      </table>
    </div>
  );
}

function LogRow({ log }: { log: DmLogRow }) {
  return (
    <tr className="hover:bg-surface-hover/50 transition-colors">
      <td className={CELL}>
        <span className="font-medium text-foreground">{personHandle(log)}</span>
      </td>
      <td className="px-4 py-4 max-w-[200px] sm:px-6">
        <span className="block text-xs font-semibold uppercase tracking-wide text-muted">{log.kind}</span>
        {showsText(log.kind) && <span className="text-muted truncate block">{log.commentText}</span>}
        {log.postPermalink && (
          <a
            href={log.postPermalink}
            target="_blank"
            rel="noreferrer"
            className="block truncate text-xs text-muted hover:underline"
          >
            {postPath(log.postPermalink)}
          </a>
        )}
      </td>
      <td className={CELL}>
        <span className="text-muted">{log.automation.name}</span>
      </td>
      <td className={CELL}>
        <span className="text-muted">@{log.instagramAccount.username}</span>
      </td>
      <td className={CELL}>
        <StatusBadge status={log.status} />
      </td>
      <td className="px-4 py-4 text-muted whitespace-nowrap sm:px-6">{loggedAt(log.createdAt)}</td>
    </tr>
  );
}

/** Which rows these are, and Previous / Next. Shown only when there is more than one page. */
export function LogsPager({ pagination, page, onPage }: { pagination: LogPage; page: number; onPage: (page: number) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 border-t border-border sm:px-6">
      <p className="text-xs text-muted">Showing {pageRange(pagination)}</p>
      <div className="flex items-center gap-2">
        <button disabled={page <= 1} onClick={() => onPage(page - 1)} className={PAGER_BUTTON}>
          Previous
        </button>
        <span className="text-xs text-muted px-2">
          {page} / {pagination.totalPages}
        </span>
        <button disabled={page >= pagination.totalPages} onClick={() => onPage(page + 1)} className={PAGER_BUTTON}>
          Next
        </button>
      </div>
    </div>
  );
}
