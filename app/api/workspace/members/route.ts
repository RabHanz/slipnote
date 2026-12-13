import { sessionRoute } from "@/lib/capabilities/http";

// The app's route; the work is the capability, which agents call through /api/v1 and /mcp.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = sessionRoute("members.list");
export const POST = sessionRoute("members.invite");
export const PATCH = sessionRoute("members.update");
export const DELETE = sessionRoute("members.remove");
