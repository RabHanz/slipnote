import { exchangeCode } from "@/lib/capabilities/oauth";

export const dynamic = "force-dynamic";

/**
 * The token's form fields. OAuth sends them form-encoded; some clients send
 * JSON, whose values are read as text. A JSON body that isn't an object, or
 * can't be read, gives no fields.
 */
async function tokenFields(request: Request): Promise<URLSearchParams> {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    return new URLSearchParams(await request.text());
  }
  const json: unknown = await request.json().catch(() => null);
  const entries = json && typeof json === "object" ? Object.entries(json) : [];
  return new URLSearchParams(entries.map(([field, value]) => [field, String(value)]));
}

/** Authorization code + PKCE in, an access token out (an ApiKey of kind "oauth"). Never cached. */
export async function POST(request: Request): Promise<Response> {
  const token = await exchangeCode(await tokenFields(request));
  return Response.json(token, { status: "error" in token ? 400 : 200, headers: { "Cache-Control": "no-store" } });
}
