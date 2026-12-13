import { NextRequest, NextResponse } from "next/server";
import { authorizationServerMetadata, protectedResourceMetadata } from "@/lib/capabilities/oauth";

export const dynamic = "force-dynamic";

/**
 * Deep links into the native app: Android App Links and iOS Universal Links
 * for the "needs you" pages. Each is served only once its signing identity is
 * set (ANDROID_CERT_SHA256: comma-separated SHA-256 fingerprints; APPLE_TEAM_ID).
 */
function appLinks(name: string) {
  const android = process.env.ANDROID_CERT_SHA256?.split(",").map((s) => s.trim()).filter(Boolean);
  if (name === "assetlinks.json" && android?.length) {
    return [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: "app.slipnote", sha256_cert_fingerprints: android },
      },
    ];
  }
  const team = process.env.APPLE_TEAM_ID;
  if (name === "apple-app-site-association" && team) {
    return { applinks: { details: [{ appIDs: [`${team}.app.slipnote`], components: [{ "/": "/settings/agents*" }, { "/": "/share*" }] }] } };
  }
  return null;
}

/** /.well-known/* (rewritten here in next.config.ts): OAuth metadata MCP clients read before signing in, and the app-link files. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const [name] = (await params).path;
  const body =
    name === "oauth-protected-resource"
      ? protectedResourceMetadata()
      : name === "oauth-authorization-server" || name === "openid-configuration"
        ? authorizationServerMetadata()
        : appLinks(name);
  if (!body) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(body, { headers: { "Access-Control-Allow-Origin": "*" } });
}
