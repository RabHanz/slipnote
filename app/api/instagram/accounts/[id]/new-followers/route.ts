import { sessionRoute } from "@/lib/capabilities/http";

// The app's route; the work is the capability, which agents call through /api/v1 and /mcp.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = sessionRoute("followers.queue.list");
export const PATCH = sessionRoute("followers.queue.mark");
