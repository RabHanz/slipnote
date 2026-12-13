import { NextResponse } from "next/server";
import { openApiDocument } from "@/lib/capabilities/openapi";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(openApiDocument(), { headers: { "Access-Control-Allow-Origin": "*" } });
}
