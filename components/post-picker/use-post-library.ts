"use client";

import { useEffect, useState } from "react";
import { readCache, writeCache } from "@/lib/client-cache";
import { postLibraryCacheKey, postLibraryUrl, type LibraryPost } from "@/lib/posts/library";

const LOAD_FAILED = "Failed to load posts";
/** After this a cached library still shows at once, but the refresh matters more. */
const CACHE_FRESH_MS = 15 * 60 * 1000;

export type PostLibrary =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; posts: LibraryPost[] };

/**
 * The account's whole post library. The tab's cached copy shows at once and
 * the fresh one replaces it; a failed refresh keeps the cached copy rather
 * than showing an error.
 */
export function usePostLibrary(instagramAccountId?: string | null): PostLibrary {
  const [library, setLibrary] = useState<PostLibrary>({ status: "loading" });

  useEffect(() => {
    let current = true;
    const cacheKey = postLibraryCacheKey(instagramAccountId);
    const cached = readCache<LibraryPost[]>(cacheKey, CACHE_FRESH_MS).data;
    // Showing the cached copy while the fresh one loads is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (cached) setLibrary({ status: "ready", posts: cached });

    const failed = (message: string) => {
      if (current && !cached) setLibrary({ status: "error", message });
    };
    fetch(postLibraryUrl(instagramAccountId))
      .then((res) => res.json())
      .then((body) => {
        if (!current) return;
        if (!body.success) return failed(body.error ?? LOAD_FAILED);
        setLibrary({ status: "ready", posts: body.data });
        writeCache(cacheKey, body.data);
      })
      .catch(() => failed(LOAD_FAILED));
    return () => {
      current = false;
    };
  }, [instagramAccountId]);

  return library;
}
