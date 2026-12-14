"use client";

import { useEffect, useState } from "react";
import type { OverviewResponse } from "@/lib/capabilities/handlers/overview";

const LOAD_FAILED = "Failed to load overview";

export type OverviewState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: OverviewResponse };

function overviewUrl(accountId: string, count: string): string {
  const query = new URLSearchParams();
  if (accountId !== "all") query.set("instagramAccountId", accountId);
  query.set("count", count);
  return `/api/instagram/overview?${query}`;
}

/**
 * The overview for the picked account and range, loaded again whenever
 * either changes. A failed reload replaces what was shown with the error.
 */
export function useOverview() {
  const [state, setState] = useState<OverviewState>({ status: "loading" });
  const [accountId, setAccountId] = useState("all");
  const [count, setCount] = useState("50");

  useEffect(() => {
    let current = true;
    fetch(overviewUrl(accountId, count))
      .then((res) => res.json())
      .then((body) => {
        if (!current) return;
        setState(body.success ? { status: "ready", data: body.data } : { status: "error", message: body.error ?? LOAD_FAILED });
      })
      .catch(() => {
        if (current) setState({ status: "error", message: LOAD_FAILED });
      });
    // A slower answer for a range or account no longer picked must not win.
    return () => {
      current = false;
    };
  }, [accountId, count]);

  function chooseAccount(id: string) {
    setState({ status: "loading" });
    setAccountId(id);
  }

  function chooseCount(next: string) {
    setState({ status: "loading" });
    setCount(next);
  }

  return { state, accountId, count, chooseAccount, chooseCount };
}
