/**
 * Stale-while-revalidate for slow Instagram reads (profile picture, the post
 * library): show the copy this tab saved last, then refresh in the background.
 * Entries live in sessionStorage; one older than the caller's max age is still
 * returned, marked stale, so the caller knows to fetch again.
 */

const miss = () => ({ data: null, stale: true });

export function readCache<T>(key: string, maxAgeMs: number): { data: T | null; stale: boolean } {
  if (typeof window === "undefined") return miss();
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return miss();
    const { data, ts } = JSON.parse(raw) as { data: T; ts: number };
    return { data, stale: Date.now() - ts > maxAgeMs };
  } catch {
    // Unreadable entry or storage switched off: treat as a miss.
    return miss();
  }
}

export function writeCache<T>(key: string, data: T): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ data, ts: Date.now() }));
  } catch {
    // Storage full or unavailable — caching is best-effort.
  }
}
