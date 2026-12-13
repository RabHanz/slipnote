import { getRedisConnection } from "@/lib/queue/client";
import type { SmartStore } from "./decide";

/** Smart-reply cache and daily budget in the instance's Redis. */
export const redisSmartStore: SmartStore = {
  get: (key) => getRedisConnection().get(key),
  set: async (key, value, ttl) => {
    await getRedisConnection().set(key, value, "EX", ttl);
  },
  incr: async (key, ttl) => {
    const redis = getRedisConnection();
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, ttl);
    return n;
  },
};
