"use client";

import { useCallback, useEffect, useState } from "react";
import type { AccountOption } from "@/components/account-select";
import { readCache, writeCache } from "@/lib/client-cache";
import {
  buildPostMediaLookup,
  campaignsUrl,
  duplicateBody,
  mediaAccountIds,
  POST_MEDIA_CACHE_MS,
  postMediaCacheKey,
  postsUrl,
  type CampaignListItem,
  type PostMedia,
  type PostMediaLookup,
} from "@/lib/campaigns/list-view";

const COPIED_FOR_MS = 1500;
const NO_MEDIA: PostMediaLookup = { thumbs: {}, videos: {} };

async function getJson(url: string, init?: RequestInit) {
  return (await fetch(url, init)).json();
}

function updateCampaign(id: string, isActive: boolean) {
  return fetch(`/api/automations?id=${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ isActive }),
  });
}

/**
 * The workspace's campaigns for the picked account, its accounts for the
 * picker, live post thumbnails, and the row actions. A failed call is logged
 * and leaves the list as it was.
 */
export function useCampaignList() {
  const [campaigns, setCampaigns] = useState<CampaignListItem[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState("all");
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const body = await getJson(campaignsUrl(accountId), { cache: "no-store" });
      if (body.success) setCampaigns(body.data);
    } catch (error) {
      console.error("Failed to fetch campaigns:", error);
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    getJson("/api/dashboard/stats")
      .then((body) => {
        if (body.success) setAccounts(body.data.instagramAccounts ?? []);
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    // Deferred a tick so the load's state updates land outside the effect body.
    const timer = window.setTimeout(() => void reload(), 0);
    return () => window.clearTimeout(timer);
  }, [reload]);

  const media = usePostMedia(campaigns);

  function chooseAccount(id: string) {
    setLoading(true);
    setAccountId(id);
  }

  async function setActive(id: string, isActive: boolean) {
    try {
      const res = await updateCampaign(id, isActive);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setCampaigns((list) => list.map((c) => (c.id === id ? { ...c, isActive } : c)));
    } catch (error) {
      console.error("Failed to toggle:", error);
    }
  }

  function pauseAll() {
    const live = campaigns.filter((c) => c.isActive);
    if (!window.confirm(`Pause all ${live.length} listening keywords?`)) return;
    for (const campaign of live) void setActive(campaign.id, false);
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this campaign? This cannot be undone.")) return;
    try {
      const res = await fetch(`/api/automations?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setCampaigns((list) => list.filter((c) => c.id !== id));
    } catch (error) {
      console.error("Failed to delete:", error);
    }
  }

  async function duplicate(campaign: CampaignListItem) {
    try {
      const body = await getJson("/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(duplicateBody(campaign)),
      });
      if (body.success) void reload();
      else console.error("Duplicate failed:", body.error);
    } catch (error) {
      console.error("Failed to duplicate:", error);
    }
  }

  async function copyPostUrl(campaign: CampaignListItem) {
    if (!campaign.postUrl) return;
    try {
      await navigator.clipboard.writeText(campaign.postUrl);
      setCopiedId(campaign.id);
      window.setTimeout(() => setCopiedId((current) => (current === campaign.id ? null : current)), COPIED_FOR_MS);
    } catch (error) {
      console.error("Failed to copy reel URL:", error);
    }
  }

  return {
    campaigns,
    accounts,
    accountId,
    chooseAccount,
    loading,
    media,
    copiedId,
    actions: { setActive, pauseAll, remove, duplicate, copyPostUrl },
  };
}

/**
 * Current thumbnails (and playable reel URLs) for the posts the campaigns use,
 * shown from the tab's cache at once and then refreshed. Fetched again only
 * when the set of accounts changes, not on every toggle.
 */
function usePostMedia(campaigns: CampaignListItem[]): PostMediaLookup {
  const [media, setMedia] = useState<PostMediaLookup>(NO_MEDIA);
  // A string, so the effect below sees "same accounts" as unchanged.
  const accountKey = mediaAccountIds(campaigns).join(",");

  useEffect(() => {
    if (!accountKey) return;
    let cancelled = false;
    const ids = accountKey.split(",");
    const cacheKey = postMediaCacheKey(ids);

    const cached = readCache<PostMediaLookup>(cacheKey, POST_MEDIA_CACHE_MS);
    // Showing the cached copy while the fresh one loads is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (cached.data) setMedia(cached.data);

    const postsOf = (id: string): Promise<PostMedia[]> =>
      getJson(postsUrl(id))
        .then((body) => (body.success ? body.data : []))
        .catch(() => []);

    void Promise.all(ids.map(postsOf)).then((lists) => {
      if (cancelled) return;
      const lookup = buildPostMediaLookup(lists);
      setMedia(lookup);
      writeCache(cacheKey, lookup);
    });
    return () => {
      cancelled = true;
    };
  }, [accountKey]);

  return media;
}
