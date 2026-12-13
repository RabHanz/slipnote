import { sessionRoute } from "@/lib/capabilities/http";

// The app's route; the work is the capability, which agents call through /api/v1 and /mcp.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = sessionRoute("automations.list");
export const POST = sessionRoute("automations.create");
export const PATCH = sessionRoute("automations.update");
export const DELETE = sessionRoute("automations.delete");
