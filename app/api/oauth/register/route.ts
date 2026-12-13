import { NextRequest, NextResponse } from "next/server";
import { registerClient } from "@/lib/capabilities/oauth";

export const dynamic = "force-dynamic";

/** OAuth dynamic client registration (RFC 7591), public clients only. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const result = await registerClient(body);
  return NextResponse.json(result, { status: "error" in result ? 400 : 201 });
}
