import { NextRequest, NextResponse } from "next/server";
import { refreshDue } from "@/lib/knowledge/sources";
import { refreshDueSkills } from "@/lib/knowledge/skills";
import { refreshDueBriefs } from "@/lib/posts/brief-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Every five minutes (scripts/cron.sh): read the knowledge sources and URL skills that are due, then the posts that have no brief yet. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const sources = await refreshDue();
  const skills = await refreshDueSkills();
  // Last: looking at a video can take minutes, and the others must not wait for it.
  const posts = await refreshDueBriefs();
  return NextResponse.json({ success: true, posts, sources: { checked: sources.checked, changed: sources.changed, failed: sources.failed }, skills });
}
