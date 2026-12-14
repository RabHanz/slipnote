import type { NextRequest } from "next/server";
import { instagramPostUrl } from "@/lib/share";

/** The share sheet fields, in the order a post link is looked for. */
const SHARED_FIELDS = ["url", "text", "title"] as const;

/**
 * Where the share sheet lands (the PWA manifest's share_target, and the Android
 * app's "Share to Slipnote"). A shared Instagram post opens a new keyword with
 * that post already picked; anything else opens a blank new keyword. 303 so the
 * browser follows with a GET whatever method the share arrived with.
 */
export function GET(request: NextRequest): Response {
  const shared = request.nextUrl.searchParams;
  const post = instagramPostUrl(...SHARED_FIELDS.map((field) => shared.get(field)));
  const newKeyword = new URL("/campaigns/new", request.url);
  if (post) newKeyword.searchParams.set("post", post);
  return Response.redirect(newKeyword, 303);
}
