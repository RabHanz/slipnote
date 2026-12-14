"use client";

import AccountSelect from "@/components/account-select";
import { STATUS_FILTERS, statusFilterLabel } from "@/components/logs/log-format";
import { LogsPager, LogsTable } from "@/components/logs/logs-table";
import { useLogs } from "@/components/logs/use-logs";

/** Every reply and skip, newest first, filtered by status and account, a page at a time. */
export default function LogsPage() {
  const logs = useLogs();
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {STATUS_FILTERS.map((status) => (
            <button
              key={status}
              onClick={() => logs.chooseStatus(status)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                logs.status === status
                  ? "bg-accent/15 text-accent border border-accent/20"
                  : "bg-surface text-muted border border-border hover:border-border-hover hover:text-foreground"
              }`}
            >
              {statusFilterLabel(status)}
            </button>
          ))}
        </div>
        {logs.accounts.length > 1 && (
          <AccountSelect accounts={logs.accounts} value={logs.accountId} onChange={logs.chooseAccount} />
        )}
      </div>

      <div className="panel rounded overflow-hidden">
        <LogsTable logs={logs.logs} loading={logs.loading} />
        {logs.pagination && logs.pagination.totalPages > 1 && (
          <LogsPager pagination={logs.pagination} page={logs.page} onPage={logs.goToPage} />
        )}
      </div>
    </div>
  );
}
