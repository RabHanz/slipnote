import { sessionRoute } from "@/lib/capabilities/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = sessionRoute("webhooks.list");
export const POST = sessionRoute("webhooks.create");
