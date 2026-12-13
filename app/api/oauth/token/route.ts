import { NextRequest, NextResponse } from "next/server";
import { exchangeCode } from "@/lib/capabilities/oauth";

export const dynamic = "force-dynamic";

/** Authorization code + PKCE → an access token (an ApiKey of kind "oauth"). */
export async function POST(request: NextRequest) {
  const type = request.headers.get("content-type") ?? "";
  const form = type.includes("application/json")
    ? new URLSearchParams(Object.entries(await request.json().catch(() => ({}))).map(([k, v]) => [k, String(v)]))
    : new URLSearchParams(await request.text());
  const result = await exchangeCode(form);
  return NextResponse.json(result, { status: "error" in result ? 400 : 200, headers: { "Cache-Control": "no-store" } });
}
