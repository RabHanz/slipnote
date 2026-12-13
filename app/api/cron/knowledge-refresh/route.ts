import { NextRequest, NextResponse } from "next/server";
import { refreshDue } from "@/lib/knowledge/sources";
import { refreshDueSkills } from "@/lib/knowledge/skills";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Every five minutes (scripts/cron.sh): read again the knowledge sources and URL skills that are due. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const sources = await refreshDue();
  const skills = await refreshDueSkills();
  return NextResponse.json({ success: true, sources: { checked: sources.checked, changed: sources.changed, failed: sources.failed }, skills });
}
