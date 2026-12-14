"use client";

import { useCallback, useEffect, useState } from "react";

export interface Diagnostics {
  queueCounts: Record<string, number>;
  workerHealth: {
    healthy: boolean;
    ageMs: number | null;
    heartbeat: { checkedAt: string; hostname?: string; pid: number; startedAt?: string } | null;
  };
  workerAlerts: Array<{ level: string; message: string; jobId?: string; commentId?: string; createdAt: string }>;
  webhookFailures: Array<{ id: string; object: string | null; errorMessage: string | null; createdAt: string }>;
  dmFailures: Array<{
    id: string;
    status: string;
    commentId: string;
    commentText: string;
    errorMessage: string | null;
    updatedAt: string;
    automation: { name: string };
  }>;
  tokenRefreshFailures: Array<{ id: string; message: string; createdAt: string }>;
  operationalEvents: Array<{
    id: string;
    source: string;
    level: string;
    message: string;
    createdAt: string;
    resolvedAt: string | null;
  }>;
}

/**
 * The diagnostics report, loaded once and again on Refresh. A failed load keeps
 * the last good report and says what went wrong, rather than showing empty
 * lists that would read as "nothing is failing".
 */
export function useDiagnostics() {
  const [report, setReport] = useState<Diagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async (stillWanted: () => boolean = () => true) => {
    let fresh: Diagnostics | null = null;
    let failure: string | null = null;
    try {
      const payload = await (await fetch("/api/admin/diagnostics")).json();
      if (payload.success) fresh = payload.data;
      else failure = payload.error ?? "the server refused";
    } catch {
      failure = "no answer from the server";
    }
    if (!stillWanted()) return;
    if (fresh) setReport(fresh);
    setProblem(failure);
    setLoading(false);
  }, []);

  useEffect(() => {
    let wanted = true;
    // load sets state only after its request answers, not during the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(() => wanted);
    return () => {
      wanted = false;
    };
  }, [load]);

  const refresh = () => {
    setLoading(true);
    void load();
  };

  return { report, loading, problem, refresh };
}
