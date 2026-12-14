"use client";

import { OverviewError, OverviewLoading, OverviewView } from "@/components/overview/overview-view";
import { useOverview } from "@/components/overview/use-overview";

/** The connected account's posts at a glance: totals, the follower trend, and each post's numbers. */
export default function OverviewPage() {
  const { state, accountId, count, chooseAccount, chooseCount } = useOverview();
  if (state.status === "loading") return <OverviewLoading />;
  if (state.status === "error") return <OverviewError message={state.message} />;
  return (
    <OverviewView
      data={state.data}
      accountId={accountId}
      count={count}
      onAccountChange={chooseAccount}
      onCountChange={chooseCount}
    />
  );
}
