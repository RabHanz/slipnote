import { sessionRoute } from "@/lib/capabilities/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const PATCH = sessionRoute("webhooks.update");
export const DELETE = sessionRoute("webhooks.delete");
