"use client";

/** The workspace's operations report: worker health, the DM queue, and recent failures and alerts. */

import { HealthTiles, ReportLists } from "@/components/diagnostics/report";
import { useDiagnostics } from "@/components/diagnostics/use-diagnostics";

export default function DiagnosticsPage() {
  const { report, loading, problem, refresh } = useDiagnostics();
  if (loading && !report) return <div className="panel rounded p-8 h-64" />;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Production Diagnostics</h1>
          <p className="mt-1 text-sm text-muted">Worker health, the DM queue, and recent failures and alerts.</p>
        </div>
        <button
          onClick={refresh}
          disabled={loading}
          className="rounded border border-border bg-surface px-4 py-2 text-sm font-semibold text-foreground transition hover:border-border-hover disabled:opacity-50"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {problem && (
        <p className="rounded border border-error/20 bg-error/10 p-4 text-sm text-error" role="alert">
          {report
            ? `Refresh failed (${problem}). Below is the last report that loaded.`
            : `Diagnostics didn't load (${problem}). Try Refresh in a minute.`}
        </p>
      )}

      {/* With no report, empty lists would read as "nothing is failing", so show none. */}
      {report && (
        <>
          <HealthTiles report={report} />
          <ReportLists report={report} />
        </>
      )}
    </div>
  );
}
