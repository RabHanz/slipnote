import { NextRequest, NextResponse } from "next/server";
import { instagramPostUrl } from "@/lib/share";

/**
 * The share sheet target (the PWA manifest's share_target, and the Android
 * app's "Share to Slipnote"): a shared Instagram post opens a new keyword with
 * that post picked. Anything else opens a blank new keyword.
 */
export function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const post = instagramPostUrl(p.get("url"), p.get("text"), p.get("title"));
  const to = new URL("/campaigns/new", request.url);
  if (post) to.searchParams.set("post", post);
  return NextResponse.redirect(to, 303);
}
