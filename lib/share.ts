/**
 * The share sheet hands us whatever the sharing app put in title/text/url
 * (Instagram puts the post link in text, often after a caption). Pull out the
 * post's shortcode so it can be matched against the account's posts.
 */
const POST_URL = /https?:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/i;

export function instagramPostUrl(...parts: (string | null | undefined)[]): string | null {
  for (const part of parts) {
    const m = part?.match(POST_URL);
    if (m) return `https://www.instagram.com/p/${m[1]}/`;
  }
  return null;
}

export function shortcodeOf(url: string | null | undefined): string | null {
  return url?.match(POST_URL)?.[1] ?? null;
}
