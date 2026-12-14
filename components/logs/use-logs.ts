"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { AccountOption } from "@/components/account-select";
import { logsUrl, startingStatus, type DmLogRow, type LogPage } from "./log-format";

interface LogQuery {
  status: string;
  accountId: string;
  page: number;
}

/**
 * One page of the workspace's DM logs for the picked status and account.
 * While a new page loads, the last one's pager stays; a failed load keeps
 * the rows already shown.
 */
export function useLogs() {
  const [result, setResult] = useState<{ logs: DmLogRow[]; pagination: LogPage | null }>({ logs: [], pagination: null });
  const [loading, setLoading] = useState(true);
  const linkedStatus = useSearchParams().get("status");
  const [query, setQuery] = useState<LogQuery>(() => ({ status: startingStatus(linkedStatus), accountId: "all", page: 1 }));
  const [accounts, setAccounts] = useState<AccountOption[]>([]);

  useEffect(() => {
    fetch("/api/dashboard/stats")
      .then((res) => res.json())
      .then((body) => {
        if (body.success) setAccounts(body.data.instagramAccounts ?? []);
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    let current = true;
    fetch(logsUrl(query))
      .then((res) => res.json())
      .then((body) => {
        if (current && body.success) setResult({ logs: body.data.logs, pagination: body.data.pagination });
      })
      .catch((error) => console.error("Failed to fetch logs:", error))
      .finally(() => {
        if (current) setLoading(false);
      });
    // A slower answer for a page or filter no longer picked must not win.
    return () => {
      current = false;
    };
  }, [query]);

  function change(patch: Partial<LogQuery>) {
    setLoading(true);
    setQuery((previous) => ({ ...previous, page: 1, ...patch }));
  }

  return {
    ...result,
    loading,
    accounts,
    ...query,
    chooseStatus: (status: string) => change({ status }),
    chooseAccount: (accountId: string) => change({ accountId }),
    goToPage: (page: number) => change({ page }),
  };
}
