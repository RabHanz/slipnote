import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { issueCode } from "@/lib/capabilities/oauth";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

/** The consent form posts here: Allow issues a one-time code, Deny says so to the client. */
export async function POST(request: NextRequest) {
  // Only our own consent page may post here (the session cookie is SameSite=Lax too).
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(getBaseUrl()).origin) {
    return NextResponse.json({ error: "invalid_request" }, { status: 403 });
  }
  const form = await request.formData();
  const get = (k: string) => String(form.get(k) ?? "");
  const client = await prisma.oAuthClient.findUnique({ where: { id: get("client_id") } });
  const redirectUri = get("redirect_uri");
  if (!client || !client.redirectUris.includes(redirectUri)) {
    return NextResponse.json({ error: "invalid_client" }, { status: 400 });
  }
  const back = new URL(redirectUri);
  if (get("state")) back.searchParams.set("state", get("state"));
  const context = await getCurrentWorkspaceContext();
  if (get("decision") !== "allow" || !context) {
    back.searchParams.set("error", "access_denied");
    return NextResponse.redirect(back, 303);
  }
  // Members may grant read; changing things through an agent needs the same rights as changing them by hand.
  const scopes = form.getAll("scope").map(String).filter((s) => s === "read" || canManageWorkspace(context.role));
  const code = await issueCode({
    clientId: client.id,
    workspaceId: context.workspaceId,
    userId: context.userId,
    scopes: scopes.length ? scopes : ["read"],
    codeChallenge: get("code_challenge"),
    redirectUri,
  });
  back.searchParams.set("code", code);
  return NextResponse.redirect(back, 303);
}
