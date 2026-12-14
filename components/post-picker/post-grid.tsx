"use client";

import { useState } from "react";
import { postThumb, searchPosts, type LibraryPost } from "@/lib/posts/library";

/**
 * Tiles revealed at a time. The whole library loads, and rendering hundreds
 * of tiles at once is enough to make mobile Safari drop the page.
 */
const BATCH = 60;

export type PickPost = (postId: string, postUrl?: string, thumbUrl?: string, caption?: string) => void;

export interface PostGridProps {
  posts: LibraryPost[];
  selectedPostId: string | null;
  /** Post id → the campaign already using it. */
  usedPostIds?: Record<string, string>;
  sharedPostMissing: boolean;
  onSelect: PickPost;
}

/** Search by caption, then a scrolling grid of tiles, revealed in batches. */
export function PostGrid({ posts, selectedPostId, usedPostIds, sharedPostMissing, onSelect }: PostGridProps) {
  const [search, setSearch] = useState("");
  // Hovering a reel plays it in its tile.
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [limit, setLimit] = useState(BATCH);

  const matches = searchPosts(posts, search);
  const visible = matches.slice(0, limit);
  const hidden = matches.length - visible.length;
  const anyUsed = usedPostIds !== undefined && Object.keys(usedPostIds).length > 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <input
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            // Each new search starts from one batch, so a grid expanded for an
            // earlier search doesn't stay expanded once it is cleared.
            setLimit(BATCH);
          }}
          placeholder="Search your posts by caption…"
          className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
        />
        <span className="shrink-0 text-xs text-muted">{posts.length}</span>
      </div>
      {sharedPostMissing && (
        <p className="text-xs text-warning" role="status">
          The post you shared isn&apos;t on this account. Pick one below, or switch accounts.
        </p>
      )}
      {visible.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">No posts match &ldquo;{search}&rdquo;</p>
      ) : (
        <>
          {anyUsed && (
            <p className="flex items-center gap-1.5 px-1 text-[11px] text-muted">
              <span className="inline-block h-2.5 w-2.5 rounded-sm border border-warning/50" />
              Already used
            </p>
          )}
          {/* auto-rows-min and content-start keep rows at their natural height;
              without them the rows share out max-h-64 and the squares flatten. */}
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-64 auto-rows-min content-start overflow-y-auto p-1">
            {visible.map((post) => (
              <PostTile
                key={post.id}
                post={post}
                selected={selectedPostId === post.id}
                usedBy={usedPostIds?.[post.id]}
                playing={hoveredId === post.id}
                onHover={(hovering) => setHoveredId((current) => (hovering ? post.id : current === post.id ? null : current))}
                onSelect={onSelect}
              />
            ))}
          </div>
          {hidden > 0 && (
            <button
              type="button"
              onClick={() => setLimit((n) => n + BATCH)}
              className="w-full rounded-lg border border-border py-2 text-sm text-muted hover:text-foreground"
            >
              Show {Math.min(BATCH, hidden)} more
            </button>
          )}
        </>
      )}
    </div>
  );
}

interface PostTileProps {
  post: LibraryPost;
  selected: boolean;
  /** The campaign already using this post, if any. */
  usedBy?: string;
  playing: boolean;
  onHover: (hovering: boolean) => void;
  onSelect: PickPost;
}

function PostTile({ post, selected, usedBy, playing, onHover, onSelect }: PostTileProps) {
  const thumb = postThumb(post);
  // Picking a post some campaign already uses is allowed, so it is only flagged.
  const used = Boolean(usedBy) && !selected;
  const border = selected
    ? "border-accent"
    : used
      ? "border-warning/40 hover:border-warning/60"
      : "border-border hover:border-border-hover";
  const showVideo = playing && post.media_type === "VIDEO" && Boolean(post.media_url);

  return (
    <button
      type="button"
      onClick={() => onSelect(post.id, post.permalink, thumb, post.caption)}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      aria-pressed={selected}
      title={used ? `Already used by "${usedBy}"` : undefined}
      className={`relative aspect-square rounded overflow-hidden border-2 ${border}`}
    >
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- Instagram's expiring CDN URLs
        <img
          src={thumb}
          alt={post.caption?.slice(0, 50) ?? "Instagram post"}
          loading="lazy"
          decoding="async"
          className={`w-full h-full object-cover ${used ? "opacity-75" : ""}`}
        />
      ) : (
        <div className="w-full h-full bg-surface flex items-center justify-center">
          <span className="text-xs text-muted">No image</span>
        </div>
      )}
      {showVideo && (
        <video
          src={post.media_url}
          poster={thumb}
          autoPlay
          muted
          loop
          playsInline
          preload="none"
          className={`absolute inset-0 h-full w-full object-cover ${used ? "opacity-60" : ""}`}
        />
      )}
      {selected && <span className="absolute bottom-0 inset-x-0 bg-accent text-white text-xs py-1">Selected</span>}
    </button>
  );
}
