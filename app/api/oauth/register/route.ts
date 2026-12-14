import { registerClient } from "@/lib/capabilities/oauth";

export const dynamic = "force-dynamic";

/**
 * OAuth dynamic client registration (RFC 7591), for public clients only: an
 * MCP client registers itself here before it asks the person to sign in. A
 * body that isn't JSON is read as empty, which registerClient refuses.
 */
export async function POST(request: Request): Promise<Response> {
  const metadata = await request.json().catch(() => ({}));
  const registered = await registerClient(metadata);
  return Response.json(registered, { status: "error" in registered ? 400 : 201 });
}
