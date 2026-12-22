import { getRedisConnection } from "@/lib/queue/client";

/**
 * Which messages Slipnote sent. Instagram echoes every message the account
 * sends without saying who typed it; one we did not note here was typed by
 * hand (lib/person/touches.ts).
 */
const key = (messageId: string) => `our-send:${messageId}`;

export async function noteOurSend(messageId: string | undefined): Promise<void> {
  if (!messageId || !process.env.REDIS_URL) return;
  // The message is out: a Redis that is away must not make it look failed.
  await getRedisConnection().set(key(messageId), "1", "EX", 86_400).catch(() => {});
}

export async function wasOurSend(messageId: string): Promise<boolean> {
  return Boolean(await getRedisConnection().get(key(messageId)));
}
