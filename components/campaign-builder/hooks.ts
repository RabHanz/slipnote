/** Data the builder loads for the selected account. */

import { useCallback, useEffect, useState } from "react";
import { readCache, writeCache } from "@/lib/client-cache";
import type { SavedCampaign } from "@/lib/campaigns/types";

const AVATAR_CACHE_MS = 30 * 60 * 1000;

/**
 * The account's profile picture for the preview. Served from the cache first
 * so a return visit shows it at once instead of a blank circle, then refreshed.
 */
export function useAccountAvatar(accountId: string): string | null {
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    const cacheKey = `ig-avatar:${accountId}`;
    const cached = readCache<string | null>(cacheKey, AVATAR_CACHE_MS);
    // Hydrating from the cache before the network answers is the point here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (cached.data !== null) setAvatarUrl(cached.data);

    const params = new URLSearchParams({ instagramAccountId: accountId });
    fetch(`/api/instagram/profile?${params}`)
      .then((r) => r.json())
      .then((body) => {
        if (cancelled) return;
        const url = body.success ? (body.data.profilePictureUrl ?? null) : null;
        setAvatarUrl(url);
        writeCache(cacheKey, url);
      })
      .catch(() => {
        // Keep a cached picture rather than blanking it on a network error.
        if (!cancelled && cached.data === null) setAvatarUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  return avatarUrl;
}

/**
 * Posts on the account that other campaigns already use (postId -> campaign
 * name), so the picker can flag them. The campaign being edited is left out:
 * its own post should read as selected, not taken. `markUsed` records a post
 * just saved, because during a CSV import the builder stays mounted and this
 * list is not fetched again between rows.
 */
export function useUsedPosts(accountId: string, excludeCampaignId: string | undefined) {
  const [usedPosts, setUsedPosts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    fetch("/api/automations", { cache: "no-store" })
      .then((r) => r.json())
      .then((body) => {
        if (cancelled || !body.success) return;
        const used: Record<string, string> = {};
        for (const c of body.data as SavedCampaign[]) {
          if (!c.postId || c.instagramAccountId !== accountId || c.id === excludeCampaignId) continue;
          used[c.postId] = c.name;
        }
        setUsedPosts(used);
      })
      // Only a hint in the picker; without it every post just looks free.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [accountId, excludeCampaignId]);

  const markUsed = useCallback(
    (postId: string, campaignName: string) => setUsedPosts((prev) => ({ ...prev, [postId]: campaignName })),
    []
  );

  return { usedPosts, markUsed };
}
