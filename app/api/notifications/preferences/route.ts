import { sessionRoute } from "@/lib/capabilities/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = sessionRoute("notifications.preferences");
export const PATCH = sessionRoute("notifications.set_preferences");
