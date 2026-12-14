"use client";

/**
 * Campaign detail: what opens when a campaign is clicked. A read-only summary
 * of its settings on the left; Insights and Preview tabs on the right, with
 * Edit and Stop/Resume in their top bar.
 */

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import CampaignPreview, { type PreviewTab } from "@/components/campaign-preview";
import { CampaignInsights } from "@/components/campaign-detail/insights";
import { CampaignSummary } from "@/components/campaign-detail/summary";
import { useCampaignDetail } from "@/components/campaign-detail/use-campaign";
import { detailPreviewContent } from "@/lib/campaigns/detail";

type Tab = "insights" | "preview";

export default function CampaignDetailPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { state, avatarUrl, postThumb, toggling, toggleActive } = useCampaignDetail(id);
  const [tab, setTab] = useState<Tab>("insights");
  const [previewTab, setPreviewTab] = useState<PreviewTab>("dm");

  if (state.status === "loading") {
    return <div className="panel h-64 rounded" />;
  }
  if (state.status === "missing") {
    return (
      <div className="panel rounded p-8 text-center">
        <p className="text-sm text-muted">Campaign not found.</p>
        <button
          onClick={() => router.push("/campaigns")}
          className="mt-4 rounded border border-border px-4 py-2 text-sm text-muted hover:text-foreground"
        >
          Back to campaigns
        </button>
      </div>
    );
  }

  const { campaign } = state;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,340px)_1fr]">
      <div className="space-y-6">
        <div className="flex items-center gap-2">
          <Link href="/campaigns" className="text-sm text-muted hover:text-foreground">
            &larr; Keywords
          </Link>
        </div>
        <div className="flex items-center gap-2">
          <h1 className="truncate text-lg font-semibold">{campaign.name}</h1>
          <span
            className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold ${
              campaign.isActive ? "bg-success/10 text-success" : "bg-zinc-500/10 text-muted"
            }`}
          >
            {campaign.isActive ? "LIVE" : "Paused"}
          </span>
        </div>
        <CampaignSummary campaign={campaign} postThumb={postThumb} />
      </div>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-3 border-b border-border pb-3">
          <div className="flex gap-4">
            <TabButton active={tab === "insights"} onClick={() => setTab("insights")}>
              Insights
            </TabButton>
            <TabButton active={tab === "preview"} onClick={() => setTab("preview")}>
              Preview
            </TabButton>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={`/campaigns/${campaign.id}/edit`}
              className="rounded border border-border px-3 py-1.5 text-sm text-muted hover:text-foreground"
            >
              Edit
            </Link>
            <button
              onClick={toggleActive}
              disabled={toggling}
              className={`rounded border px-3 py-1.5 text-sm disabled:opacity-50 ${
                campaign.isActive
                  ? "border-error/30 text-error hover:bg-error/10"
                  : "border-success/30 text-success hover:bg-success/10"
              }`}
            >
              {campaign.isActive ? "Stop" : "Resume"}
            </button>
          </div>
        </div>

        {tab === "insights" && <CampaignInsights analytics={campaign.analytics} />}

        {tab === "preview" && (
          <div className="flex justify-center sm:justify-start">
            <CampaignPreview
              tab={previewTab}
              onTabChange={setPreviewTab}
              username={campaign.instagramAccount.username}
              avatarUrl={avatarUrl}
              postThumb={postThumb}
              caption=""
              {...detailPreviewContent(campaign)}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`border-b-2 pb-2 text-sm font-medium ${
        active ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}
