"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AccountSelect from "@/components/account-select";
import { CampaignRow } from "@/components/campaign-list/campaign-row";
import { ReelLightbox, type PlayingReel } from "@/components/campaign-list/reel-lightbox";
import { useCampaignList } from "@/components/campaign-list/use-campaign-list";
import { filterCampaigns, listSummary, STATUS_FILTERS, type StatusFilter } from "@/lib/campaigns/list-view";

const SECONDARY_BUTTON =
  "flex-1 rounded border border-border px-4 py-2 text-center text-sm font-medium text-muted hover:text-foreground sm:flex-none";

/** Every campaign in the workspace as a row: search it, filter it, switch campaigns on and off. */
export default function CampaignsPage() {
  const router = useRouter();
  const { campaigns, accounts, accountId, chooseAccount, loading, media, copiedId, actions } = useCampaignList();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [playing, setPlaying] = useState<PlayingReel | null>(null);
  const closeReel = useCallback(() => setPlaying(null), []);

  if (loading) {
    return (
      <div className="space-y-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="panel rounded p-6 h-36" />
        ))}
      </div>
    );
  }

  const shown = filterCampaigns(campaigns, status, search);
  const listening = campaigns.filter((c) => c.isActive).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm text-muted">{listSummary(shown.length, campaigns.length, listening)}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {accounts.length > 1 && <AccountSelect accounts={accounts} value={accountId} onChange={chooseAccount} />}
          {listening > 0 && (
            <button type="button" onClick={actions.pauseAll} className={SECONDARY_BUTTON}>
              Pause all
            </button>
          )}
          <Link href="/campaigns/import" className={SECONDARY_BUTTON}>
            Import
          </Link>
          <Link
            href="/campaigns/new"
            className="flex-1 rounded bg-accent px-4 py-2 text-center text-sm font-medium text-white hover:bg-accent-hover sm:flex-none"
          >
            New keyword
          </Link>
        </div>
      </div>

      {campaigns.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by keyword, name or message…"
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
          />
          <div className="inline-flex shrink-0 rounded-lg bg-surface p-1">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter}
                type="button"
                onClick={() => setStatus(filter)}
                className={`rounded-md px-3 py-1.5 text-sm capitalize transition-colors ${
                  status === filter
                    ? "bg-background font-medium text-foreground ring-1 ring-accent/40"
                    : "text-muted hover:text-foreground"
                }`}
              >
                {filter}
              </button>
            ))}
          </div>
        </div>
      )}

      {campaigns.length === 0 && (
        <div className="panel rounded p-8 text-center sm:p-12">
          <h3 className="text-lg font-semibold mb-2">No keywords yet</h3>
          <p className="text-sm text-muted mb-6 max-w-sm mx-auto">
            Pick a post, choose a word people comment, and write the note they get in their DMs.
          </p>
          <Link
            href="/campaigns/new"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded bg-accent text-sm font-semibold text-white hover:bg-accent-hover transition-colors"
          >
            Create Campaign
          </Link>
        </div>
      )}

      {campaigns.length > 0 && shown.length === 0 && (
        <div className="panel rounded p-8 text-center text-sm text-muted">No campaigns match your search.</div>
      )}

      <div className="border-t-2 border-foreground">
        {shown.map((campaign) => (
          <CampaignRow
            key={campaign.id}
            campaign={campaign}
            thumbnail={campaign.postId ? media.thumbs[campaign.postId] : undefined}
            videoUrl={campaign.postId ? media.videos[campaign.postId] : undefined}
            copied={copiedId === campaign.id}
            onOpen={() => router.push(`/campaigns/${campaign.id}`)}
            onPlay={setPlaying}
            onToggle={() => void actions.setActive(campaign.id, !campaign.isActive)}
            onCopyPostUrl={() => void actions.copyPostUrl(campaign)}
            onDuplicate={() => void actions.duplicate(campaign)}
            onDelete={() => void actions.remove(campaign.id)}
          />
        ))}
      </div>

      {playing && <ReelLightbox reel={playing} onClose={closeReel} />}
    </div>
  );
}
