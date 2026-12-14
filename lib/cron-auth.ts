import { createHash, timingSafeEqual } from "node:crypto";

/** The secret scripts/cron.sh sends: CRON_SECRET, or NEXTAUTH_SECRET when that isn't set. */
function cronSecret(): string | null {
  return process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET || null;
}

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Whether a request to a cron route comes from our own scheduler. With no
 * secret configured, nothing is let in (before, the header "Bearer undefined"
 * was). Compared in constant time.
 */
export function isCronRequest(request: Request): boolean {
  const secret = cronSecret();
  if (!secret) return false;
  return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}
