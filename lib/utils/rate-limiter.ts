/**
 * The hourly cap on private replies, shared by every sender on an account
 * (the DM worker and replies sent by hand or by an agent).
 *
 * Meta allows 750 private replies per hour per Instagram professional account,
 * for comments on posts and reels; going over risks 429s and restrictions on
 * the app. We use the whole allowance with no margin: if Meta starts throttling
 * earlier, or other calls turn out to draw on the same allowance, lower the cap.
 * https://developers.facebook.com/docs/graph-api/overview/rate-limiting/
 */

import Redis from "ioredis";

export const RATE_LIMIT_MAX = 750;
const WINDOW_SECONDS = 60 * 60;
const REQUEUE_DELAY_MS = 30 * 60 * 1000;
/** A job refused this many times is skipped instead of waiting again. */
const MAX_REQUEUE_ATTEMPTS = 3;

export interface RateLimitResult {
  allowed: boolean;
  currentCount: number;
  remainingDMs: number;
  shouldRequeue: boolean;
  requeueDelayMs: number;
  shouldSkip: boolean;
  reserved: boolean;
}

// Check and count in one step inside Redis, so two jobs can't both take the last slot.
// The window starts with the first reply of the hour: the key expires an hour after it was created.
// Returns {granted 1|0, count after the call, slots left}.
const TAKE_SLOT = `
local used = tonumber(redis.call("GET", KEYS[1]) or "0")
local cap = tonumber(ARGV[1])
if used >= cap then
  return {0, used, 0}
end
used = redis.call("INCR", KEYS[1])
if used == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[2])
end
return {1, used, cap - used}
`;

let redis: Redis | null = null;

function connection(): Redis {
  // maxRetriesPerRequest: null matches the queue's connections, which BullMQ requires.
  redis ??= new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
  return redis;
}

/** Redis hands Lua numbers back as integers; tolerate strings, and read anything else as 0. */
function asCount(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number.parseInt(value, 10);
  return 0;
}

/**
 * Take one private-reply slot for the account, or say what the caller should do instead:
 * wait 30 minutes and try again, or (from the third requeue on) skip the reply.
 */
export async function reserveDMSlot(
  instagramAccountId: string,
  requeueAttempt = 0
): Promise<RateLimitResult> {
  const answer = await connection().eval(
    TAKE_SLOT,
    1,
    `rate:dm:${instagramAccountId}`,
    RATE_LIMIT_MAX,
    WINDOW_SECONDS
  );
  const [granted, count, left] = (Array.isArray(answer) ? answer : []).map(asCount);
  const currentCount = count ?? 0;

  if (granted === 1) {
    return {
      allowed: true,
      currentCount,
      remainingDMs: left ?? 0,
      shouldRequeue: false,
      requeueDelayMs: 0,
      shouldSkip: false,
      reserved: true,
    };
  }

  const giveUp = requeueAttempt >= MAX_REQUEUE_ATTEMPTS;
  return {
    allowed: false,
    currentCount,
    remainingDMs: 0,
    shouldRequeue: !giveUp,
    requeueDelayMs: giveUp ? 0 : REQUEUE_DELAY_MS,
    shouldSkip: giveUp,
    reserved: false,
  };
}
