import type { ReactNode } from "react";
import StatusBadge from "@/components/status-badge";
import type { Diagnostics } from "./use-diagnostics";

const QUEUE_STATES = ["waiting", "active", "delayed", "failed"] as const;
const when = (iso: string) => new Date(iso).toLocaleString();

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel rounded p-4 sm:p-6">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** A section's items, or a line saying there are none. */
function List<T>({ items, none, children }: { items: T[]; none: string; children: (item: T) => ReactNode }) {
  return items.length ? (
    <div className="space-y-3">{items.map(children)}</div>
  ) : (
    <p className="py-5 text-center text-sm text-muted">{none}</p>
  );
}

const rowClass = "border-b border-border pb-3 last:border-0";

export function HealthTiles({ report }: { report: Diagnostics }) {
  const { healthy, ageMs } = report.workerHealth;
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
      <div className="panel rounded p-4 sm:p-5">
        <p className="text-xs font-semibold uppercase text-muted">Worker health</p>
        <p className={`mt-3 text-2xl font-bold ${healthy ? "text-success" : "text-warning"}`}>
          {healthy ? "Healthy" : "Needs attention"}
        </p>
        <p className="mt-2 text-xs text-muted">
          {ageMs == null ? "No heartbeat found" : `Last heartbeat ${Math.round(ageMs / 1000)}s ago`}
        </p>
      </div>
      {QUEUE_STATES.map((state) => (
        <div key={state} className="panel rounded p-4 sm:p-5">
          <p className="text-xs font-semibold uppercase text-muted">Queue {state}</p>
          <p className="mt-3 text-2xl font-bold text-foreground">{report.queueCounts[state] ?? 0}</p>
        </div>
      ))}
    </div>
  );
}

export function ReportLists({ report }: { report: Diagnostics }) {
  return (
    <>
      <Section title="Recent Worker Alerts">
        <List items={report.workerAlerts} none="No worker alerts recorded.">
          {(alert) => (
            <div key={`${alert.createdAt}-${alert.jobId ?? alert.message}`} className="rounded border border-border bg-surface/50 p-4">
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <p className="min-w-0 flex-1 break-words text-sm font-semibold text-foreground">{alert.message}</p>
                <span className="shrink-0 rounded-full bg-error/10 px-2 py-1 text-xs font-semibold text-error">{alert.level}</span>
              </div>
              <p className="mt-2 text-xs text-muted">
                {when(alert.createdAt)}
                {alert.commentId ? ` · ${alert.commentId}` : ""}
              </p>
            </div>
          )}
        </List>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Campaign DM Failures And Skips">
          <List items={report.dmFailures} none="No DM failures or skips.">
            {(send) => (
              <div key={send.id} className={rowClass}>
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{send.automation.name}</p>
                  <StatusBadge status={send.status} />
                </div>
                <p className="mt-1 truncate text-xs text-muted">{send.commentText}</p>
                {send.errorMessage && <p className="mt-1 text-xs text-error">{send.errorMessage}</p>}
              </div>
            )}
          </List>
        </Section>

        <Section title="Webhook Failures">
          <List items={report.webhookFailures} none="No failed webhook events.">
            {(delivery) => (
              <div key={delivery.id} className={rowClass}>
                <p className="text-sm font-semibold text-foreground">{delivery.object ?? "Instagram webhook"}</p>
                <p className="mt-1 text-xs text-error">{delivery.errorMessage ?? "Unknown error"}</p>
                <p className="mt-1 text-xs text-muted">{when(delivery.createdAt)}</p>
              </div>
            )}
          </List>
        </Section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Token Refresh Failures">
          <List items={report.tokenRefreshFailures} none="No token refresh failures.">
            {(failure) => (
              <div key={failure.id} className={rowClass}>
                <p className="text-sm font-semibold text-foreground">{failure.message}</p>
                <p className="mt-1 text-xs text-muted">{when(failure.createdAt)}</p>
              </div>
            )}
          </List>
        </Section>
      </div>

      <Section title="Operational Event Timeline">
        <List items={report.operationalEvents} none="No operational events recorded.">
          {(event) => (
            <div key={event.id} className={`grid gap-2 ${rowClass} sm:grid-cols-[140px_1fr_auto]`}>
              <p className="text-xs font-semibold text-muted">{event.source}</p>
              <p className="text-sm text-foreground">{event.message}</p>
              <p className="text-xs text-muted">{when(event.createdAt)}</p>
            </div>
          )}
        </List>
      </Section>
    </>
  );
}
