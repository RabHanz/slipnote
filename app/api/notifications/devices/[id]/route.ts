import { sessionRoute } from "@/lib/capabilities/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const DELETE = sessionRoute("notifications.remove_device");
