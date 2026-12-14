/**
 * GET /api/health: 200 "ok" when the database, Redis, the job queue and the
 * DM worker all answer, otherwise 503 "degraded" with the part that failed.
 * For uptime monitors and container health checks.
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { getDMQueue, getRedisConnection } from "@/lib/queue/client";
import { getWorkerHealth, type WorkerHealth } from "@/lib/ops/worker-health";

export const runtime = "nodejs";
// Never cached: a stored answer would report a worker that has since stopped.
export const dynamic = "force-dynamic";

/**
 * A check that hasn't answered by then has failed. The shared Redis
 * connection queues commands while Redis is down rather than failing them
 * (BullMQ needs it to), so without a limit the route would hang exactly when
 * Redis is the problem.
 */
const CHECK_TIMEOUT_MS = 5000;

interface HealthCheck {
  status: "ok" | "error";
  detail?: string;
}

function withinTimeLimit<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${CHECK_TIMEOUT_MS / 1000} s`)), CHECK_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

const reason = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** Runs one check; a failure becomes { status: "error" } with the reason. */
async function check<T extends HealthCheck>(name: string, run: () => Promise<T>): Promise<T | HealthCheck> {
  try {
    return await withinTimeLimit(run(), `${name} check`);
  } catch (error) {
    return { status: "error", detail: reason(error, `${name} check failed`) };
  }
}

export async function GET() {
  const [database, redis, queue, worker] = await Promise.all([
    check("Database", async () => {
      await prisma.$queryRaw`SELECT 1`;
      return { status: "ok" as const };
    }),
    check("Redis", async () => {
      const pong = await getRedisConnection().ping();
      return { status: pong === "PONG" ? ("ok" as const) : ("error" as const), detail: pong };
    }),
    check("Queue", async () => ({
      status: "ok" as const,
      counts: await getDMQueue().getJobCounts("waiting", "active", "delayed", "failed"),
    })),
    withinTimeLimit(getWorkerHealth(), "Worker check").catch(
      (error): WorkerHealth & { error: string } => ({
        healthy: false,
        heartbeat: null,
        ageMs: null,
        error: reason(error, "Worker check failed"),
      })
    ),
  ]);

  const healthy = database.status === "ok" && redis.status === "ok" && queue.status === "ok" && worker.healthy;
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", checks: { database, redis, queue, worker } },
    { status: healthy ? 200 : 503 }
  );
}
