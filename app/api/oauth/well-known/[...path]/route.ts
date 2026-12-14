import { authorizationServerMetadata, protectedResourceMetadata } from "@/lib/capabilities/oauth";

export const dynamic = "force-dynamic";

/** The native app's id on both stores. */
const APP_ID = "app.slipnote";

/** The pages a tapped link opens in the app instead of the browser. */
const APP_PATHS = ["/settings/agents*", "/share*"];

/** Android App Links: served once the release key's SHA-256 fingerprints are set (comma-separated). */
function androidAssetLinks() {
  const fingerprints = (process.env.ANDROID_CERT_SHA256 ?? "")
    .split(",")
    .map((print) => print.trim())
    .filter(Boolean);
  if (fingerprints.length === 0) return null;
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: APP_ID, sha256_cert_fingerprints: fingerprints },
    },
  ];
}

/** iOS Universal Links: served once the Apple team id is set. */
function appleAppSiteAssociation() {
  const team = process.env.APPLE_TEAM_ID;
  if (!team) return null;
  return { applinks: { details: [{ appIDs: [`${team}.${APP_ID}`], components: APP_PATHS.map((path) => ({ "/": path })) }] } };
}

/** Each document by its name under /.well-known/. A builder returning null means "not set up here". */
const DOCUMENTS: Record<string, () => object | null> = {
  "oauth-protected-resource": protectedResourceMetadata,
  "oauth-authorization-server": authorizationServerMetadata,
  "openid-configuration": authorizationServerMetadata,
  "assetlinks.json": androidAssetLinks,
  "apple-app-site-association": appleAppSiteAssociation,
};

/**
 * /.well-known/* (next.config.ts rewrites it here): the OAuth metadata MCP
 * clients read before signing in, and the app-link files. Only the first path
 * segment names the document, so /oauth-protected-resource/mcp works too.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const [name] = (await params).path;
  const body = Object.hasOwn(DOCUMENTS, name) ? DOCUMENTS[name]() : null;
  if (!body) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(body, { headers: { "Access-Control-Allow-Origin": "*" } });
}
