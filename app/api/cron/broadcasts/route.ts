import { sendBroadcast } from "@/lib/broadcast-send";
import { isCronRequest } from "@/lib/cron-auth";
import { prisma } from "@/lib/db/client";

export const dynamic = "force-dynamic";

/** At most this many broadcasts start per run; the rest wait for the next one, five minutes on. */
const PER_RUN = 20;

/**
 * Send the scheduled broadcasts whose time has come, one after another.
 * scripts/cron.sh calls this every 5 minutes.
 */
export async function GET(request: Request): Promise<Response> {
  if (!isCronRequest(request)) return Response.json({ success: false, error: "Unauthorized" }, { status: 401 });

  const due = await prisma.broadcast.findMany({
    where: { status: "scheduled", scheduledAt: { lte: new Date() } },
    select: { id: true },
    take: PER_RUN,
  });
  let sent = 0;
  for (const { id } of due) {
    const outcome = await sendBroadcast(id);
    sent += outcome?.sent ?? 0;
  }
  return Response.json({ success: true, broadcasts: due.length, sent });
}
