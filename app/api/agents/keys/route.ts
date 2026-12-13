import { sessionRoute } from "@/lib/capabilities/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = sessionRoute("keys.list");
export const POST = sessionRoute("keys.create");
