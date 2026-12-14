"use client";

import { useCallback, useEffect, useState } from "react";
import type { CampaignWithStats } from "@/lib/campaigns/detail";

/** How many of the account's latest posts to search for the campaign's thumbnail. */
const THUMBNAIL_SEARCH_LIMIT = 50;

interface PostSummary {
  id: string;
  thumbnail_url?: string;
  media_url?: string;
}

async function getJson(url: string, init?: RequestInit) {
  return (await fetch(url, init)).json();
}

export type CampaignState =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "ready"; campaign: CampaignWithStats };

/**
 * One campaign with its numbers, plus the account avatar and post thumbnail that
 * dress its summary and preview, and a Stop/Resume switch.
 */
export function useCampaignDetail(id: string) {
  const [state, setState] = useState<CampaignState>({ status: "loading" });
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [postThumb, setPostThumb] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);

  // There is no single-campaign read, so pick it out of the workspace's list.
  useEffect(() => {
    getJson("/api/automations", { cache: "no-store" })
      .then((body) => {
        const found = body.success ? (body.data as CampaignWithStats[]).find((c) => c.id === id) : undefined;
        setState(found ? { status: "ready", campaign: found } : { status: "missing" });
      })
      .catch(() => setState({ status: "missing" }));
  }, [id]);

  const campaign = state.status === "ready" ? state.campaign : null;
  const accountId = campaign?.instagramAccountId;
  const postId = campaign?.postId;

  // Decoration only: a failed lookup leaves the avatar or thumbnail blank.
  useEffect(() => {
    if (!accountId) return;
    getJson(`/api/instagram/profile?instagramAccountId=${accountId}`)
      .then((body) => setAvatarUrl(body.success ? (body.data.profilePictureUrl ?? null) : null))
      .catch(() => setAvatarUrl(null));
    if (!postId) return;
    getJson(`/api/instagram/posts?instagramAccountId=${accountId}&limit=${THUMBNAIL_SEARCH_LIMIT}`)
      .then((body) => {
        if (!body.success) return;
        const post = (body.data as PostSummary[]).find((p) => p.id === postId);
        setPostThumb(post?.thumbnail_url ?? post?.media_url ?? null);
      })
      .catch(() => setPostThumb(null));
  }, [accountId, postId]);

  const toggleActive = useCallback(async () => {
    if (!campaign) return;
    const isActive = !campaign.isActive;
    setToggling(true);
    try {
      await fetch(`/api/automations?id=${campaign.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      setState({ status: "ready", campaign: { ...campaign, isActive } });
    } finally {
      setToggling(false);
    }
  }, [campaign]);

  return { state, avatarUrl, postThumb, toggling, toggleActive };
}
