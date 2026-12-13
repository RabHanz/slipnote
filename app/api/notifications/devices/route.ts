import { sessionRoute } from "@/lib/capabilities/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = sessionRoute("notifications.devices");
export const POST = sessionRoute("notifications.add_device");
