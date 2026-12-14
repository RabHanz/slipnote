import { shortcodeOf } from "@/lib/share";

/** A post as GET /api/instagram/posts returns it. */
export interface LibraryPost {
  id: string;
  caption?: string;
  media_type: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp: string;
}

/** The whole library, not just the latest page, so older posts and reels can be picked too. */
export function postLibraryUrl(instagramAccountId?: string | null): string {
  const query = new URLSearchParams();
  if (instagramAccountId) query.set("instagramAccountId", instagramAccountId);
  query.set("all", "true");
  return `/api/instagram/posts?${query}`;
}

export function postLibraryCacheKey(instagramAccountId?: string | null): string {
  return `ig-posts:${instagramAccountId ?? "default"}`;
}

/** A video's cover, or the image itself. */
export function postThumb(post: LibraryPost): string | undefined {
  return post.thumbnail_url ?? post.media_url;
}

/** Posts whose caption contains the search, ignoring case and surrounding spaces. */
export function searchPosts(posts: LibraryPost[], search: string): LibraryPost[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return posts;
  return posts.filter((post) => (post.caption ?? "").toLowerCase().includes(needle));
}

/** The post a shared Instagram link points at, matched by shortcode. */
export function findSharedPost(posts: LibraryPost[], sharedUrl: string | null | undefined): LibraryPost | undefined {
  const code = shortcodeOf(sharedUrl);
  if (!code) return undefined;
  return posts.find((post) => shortcodeOf(post.permalink) === code);
}
