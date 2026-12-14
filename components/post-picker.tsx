"use client";

import { useEffect, useState } from "react";
import { findSharedPost, postThumb } from "@/lib/posts/library";
import { PostGrid, type PickPost } from "./post-picker/post-grid";
import { usePostLibrary } from "./post-picker/use-post-library";

interface PostPickerProps {
  selectedPostId: string | null;
  instagramAccountId?: string | null;
  /** Post id → the campaign already using it. Flagged in the grid. */
  usedPostIds?: Record<string, string>;
  /** A post link shared into the app: picked once the library loads. */
  preselectUrl?: string | null;
  onSelect: PickPost;
}

/** Pick one of the account's posts or reels from a searchable grid of thumbnails. */
export default function PostPicker({ selectedPostId, instagramAccountId, usedPostIds, preselectUrl, onSelect }: PostPickerProps) {
  const library = usePostLibrary(instagramAccountId);
  // A shared link picks its post once; after that the person is free to change it.
  const [shared, setShared] = useState<"pending" | "done" | "missing">(preselectUrl ? "pending" : "done");

  useEffect(() => {
    if (shared !== "pending" || library.status === "loading") return;
    const post = library.status === "ready" ? findSharedPost(library.posts, preselectUrl) : undefined;
    if (post) onSelect(post.id, post.permalink, postThumb(post), post.caption);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one match, once the library is in
    setShared(post ? "done" : "missing");
  }, [shared, library, preselectUrl, onSelect]);

  if (library.status === "loading") {
    return (
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="aspect-square rounded bg-surface" />
        ))}
      </div>
    );
  }

  if (library.status === "error") {
    return (
      <div className="text-center py-8">
        <p className="text-sm text-muted">{library.message}</p>
        <p className="text-xs text-zinc-500 mt-1">Connect your Instagram account first</p>
      </div>
    );
  }

  if (library.posts.length === 0) {
    return (
      <div className="text-center py-8">
        <p className="text-sm text-muted">No posts found</p>
      </div>
    );
  }

  return (
    <PostGrid
      posts={library.posts}
      selectedPostId={selectedPostId}
      usedPostIds={usedPostIds}
      sharedPostMissing={shared === "missing"}
      onSelect={onSelect}
    />
  );
}
