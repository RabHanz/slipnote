import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { sendBroadcast } from "@/lib/broadcast-send";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Sends scheduled broadcasts whose time has come. Called every 5 minutes by scripts/cron.sh. */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const due = await prisma.broadcast.findMany({
    where: { status: "scheduled", scheduledAt: { lte: new Date() } },
    select: { id: true },
    take: 20,
  });
  let sent = 0;
  for (const b of due) sent += (await sendBroadcast(b.id))?.sent ?? 0;
  return NextResponse.json({ success: true, broadcasts: due.length, sent });
}
