import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { retryDueDeliveries } from "@/lib/webhooks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Agents and API upkeep, every 5 minutes from scripts/cron.sh: retry webhooks, expire holds, purge what is past its keep date. */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const now = Date.now();
  const [webhooks, holds, purged, keys, deliveries] = await Promise.all([
    retryDueDeliveries(),
    prisma.heldAction.updateMany({ where: { status: "pending", expiresAt: { lte: new Date(now) } }, data: { status: "expired" } }),
    // Recently deleted keeps a campaign 30 days; after that it goes with its logs.
    prisma.automation.deleteMany({ where: { deletedAt: { lte: new Date(now - 30 * 86_400_000) } } }),
    // A retry with the same key comes within minutes; a week is plenty.
    prisma.idempotencyRecord.deleteMany({ where: { createdAt: { lte: new Date(now - 7 * 86_400_000) } } }),
    prisma.webhookDelivery.deleteMany({ where: { createdAt: { lte: new Date(now - 30 * 86_400_000) }, status: { not: "pending" } } }),
  ]);
  return NextResponse.json({
    success: true,
    webhooks,
    holdsExpired: holds.count,
    campaignsPurged: purged.count,
    idempotencyKeysDropped: keys.count,
    deliveriesDropped: deliveries.count,
  });
}
