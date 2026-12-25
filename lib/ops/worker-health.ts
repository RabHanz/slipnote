/**
 * How the web app knows the DM worker (a separate process) is alive: the
 * worker writes a heartbeat to Redis that expires after two minutes, and
 * pushes alerts for jobs that failed for good. The health route and the
 * diagnostics page read both.
 */
import { getRedisConnection } from "@/lib/queue/client";

const HEARTBEAT_KEY = "health:worker:dm";
const ALERTS_KEY = "alerts:worker:dm";
/** A heartbeat older than this means the worker is down; it also expires from Redis then. */
const HEARTBEAT_TTL_SECONDS = 120;
const ALERTS_KEPT = 25;

export interface WorkerHeartbeat {
  status: "running";
  worker: "dm";
  pid: number;
  hostname?: string;
  startedAt?: string;
  checkedAt: string;
}

export interface WorkerHealth {
  healthy: boolean;
  heartbeat: WorkerHeartbeat | null;
  ageMs: number | null;
}

export interface WorkerAlert {
  level: "warning" | "error";
  message: string;
  jobId?: string;
  instagramAccountId?: string;
  commentId?: string;
  createdAt: string;
}

/** null for anything that isn't stored JSON, so one bad entry can't break the health page. */
function readJson<T>(stored: string | null): T | null {
  if (!stored) return null;
  try {
    return JSON.parse(stored) as T;
  } catch {
    return null;
  }
}

export async function recordWorkerHeartbeat(beat: Pick<WorkerHeartbeat, "pid" | "hostname" | "startedAt">) {
  const heartbeat: WorkerHeartbeat = { ...beat, status: "running", worker: "dm", checkedAt: new Date().toISOString() };
  await getRedisConnection().set(HEARTBEAT_KEY, JSON.stringify(heartbeat), "EX", HEARTBEAT_TTL_SECONDS);
}

export async function getWorkerHealth(): Promise<WorkerHealth> {
  const heartbeat = readJson<WorkerHeartbeat>(await getRedisConnection().get(HEARTBEAT_KEY));
  if (!heartbeat) return { healthy: false, heartbeat: null, ageMs: null };

  const ageMs = Date.now() - new Date(heartbeat.checkedAt).getTime();
  return { healthy: ageMs <= HEARTBEAT_TTL_SECONDS * 1000, heartbeat, ageMs };
}

export async function recordWorkerAlert(alert: Omit<WorkerAlert, "createdAt">) {
  const redis = getRedisConnection();
  await redis.lpush(ALERTS_KEY, JSON.stringify({ ...alert, createdAt: new Date().toISOString() } satisfies WorkerAlert));
  await redis.ltrim(ALERTS_KEY, 0, ALERTS_KEPT - 1);
}

/** The newest alerts about these Instagram accounts (Instagram's own ids). One list serves the whole server, so the caller names whose it may show. */
export async function getWorkerAlerts(instagramIds: string[], limit = 10): Promise<WorkerAlert[]> {
  const stored = await getRedisConnection().lrange(ALERTS_KEY, 0, ALERTS_KEPT - 1);
  return stored
    .map((entry) => readJson<WorkerAlert>(entry))
    .filter((alert): alert is WorkerAlert => Boolean(alert?.instagramAccountId && instagramIds.includes(alert.instagramAccountId)))
    .slice(0, limit);
}
