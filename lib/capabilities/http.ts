import { NextRequest, NextResponse } from "next/server";
import type Redis from "ioredis";
import { getRedisConnection } from "@/lib/queue/client";
import { getBaseUrl } from "@/lib/env";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { CapabilityError, type Capability, type CapabilityContext } from "./core";
import { bearerOf, contextFromKey } from "./keys";
import { capabilities } from "./registry";
import { runCapability, type RunOptions, type RunResult } from "./run";

/** Fields any write accepts beside its own input. */
export const META_FIELDS = ["reason", "dry_run", "idempotency_key"] as const;

export function toResponse(result: RunResult): Response {
  if (result.kind === "raw") {
    return new NextResponse(result.body, {
      status: result.status,
      headers: {
        "Content-Type": result.contentType,
        ...(result.filename ? { "Content-Disposition": `attachment; filename="${result.filename}"` } : {}),
      },
    });
  }
  return NextResponse.json(result.body, { status: result.status, headers: result.kind === "json" ? result.headers : undefined });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof CapabilityError) {
    const headers: Record<string, string> = {};
    if (error.code === "rate_limited" && typeof error.details?.retry_after === "number") {
      headers["Retry-After"] = String(error.details.retry_after);
    }
    if (error.code === "unauthorized") {
      headers["WWW-Authenticate"] = `Bearer resource_metadata="${getBaseUrl()}/.well-known/oauth-protected-resource"`;
    }
    return NextResponse.json(error.toBody(), { status: error.status, headers });
  }
  console.error("[capabilities] unexpected error:", error);
  return NextResponse.json(new CapabilityError("internal", "Something failed on our side.").toBody(), { status: 500 });
}

async function bodyOf(request: Request): Promise<Record<string, unknown>> {
  if (request.method === "GET" || request.method === "HEAD") return {};
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    return form ? Object.fromEntries(form.entries()) : {};
  }
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { body: parsed };
  } catch {
    throw new CapabilityError("invalid_input", "The request body is not valid JSON.");
  }
}

function splitMeta(input: Record<string, unknown>, request: Request): { input: Record<string, unknown>; opts: RunOptions } {
  const { reason, dry_run, idempotency_key, ...rest } = input;
  const url = new URL(request.url);
  return {
    input: rest,
    opts: {
      reason: (request.headers.get("x-slipnote-reason") ?? (typeof reason === "string" ? reason : null)) || null,
      dryRun: dry_run === true || dry_run === "true" || url.searchParams.get("dry_run") === "true",
      idempotencyKey:
        request.headers.get("idempotency-key") ?? (typeof idempotency_key === "string" ? idempotency_key : null),
    },
  };
}

/**
 * The app's own routes. The UI keeps calling the URLs it always did; each one
 * is now this adapter over the same capability an agent calls.
 */
export function sessionRoute(name: string) {
  return async (request: NextRequest, route?: { params?: Promise<Record<string, string>> }) => {
    try {
      const workspace = await getCurrentWorkspaceContext();
      if (!workspace) throw new CapabilityError("unauthorized", "Unauthorized");
      const ctx: CapabilityContext = { ...workspace, actor: { kind: "person" } };
      const params = (await route?.params) ?? {};
      const query = Object.fromEntries(request.nextUrl.searchParams.entries());
      const { input, opts } = splitMeta({ ...query, ...(await bodyOf(request)), ...params }, request);
      return toResponse(await runCapability(name, ctx, input, opts));
    } catch (error) {
      return errorResponse(error);
    }
  };
}

// One counter per key per minute in Redis, so every app replica shares the cap.
const RATE_PER_MINUTE = 120;
const RATE_SCRIPT = `
local n = redis.call("INCR", KEYS[1])
if n == 1 then redis.call("EXPIRE", KEYS[1], 60) end
return {n, redis.call("TTL", KEYS[1])}
`;
export async function checkAgentRate(keyId: string, redis: Pick<Redis, "eval"> = getRedisConnection()) {
  let count: number, ttl: number;
  try {
    [count, ttl] = (await redis.eval(RATE_SCRIPT, 1, `rate:agent:${keyId}`)) as [number, number];
  } catch (error) {
    // Fail open: a Redis outage should not take the API down too (the DM worker is already down then).
    console.log("[agent-rate] Redis unavailable, not counting:", error instanceof Error ? error.message : error);
    return;
  }
  if (count > RATE_PER_MINUTE) {
    throw new CapabilityError("rate_limited", `More than ${RATE_PER_MINUTE} calls a minute with this key.`, {
      retry_after: Math.max(1, ttl),
    });
  }
}

/** Bearer key → agent context, rate-limited per key. */
export async function agentContext(request: Request, client?: string | null): Promise<CapabilityContext> {
  const secret = bearerOf(request.headers.get("authorization"));
  if (!secret) throw new CapabilityError("unauthorized", "Send 'Authorization: Bearer <API key>'.");
  const ctx = await contextFromKey(secret, client ?? request.headers.get("x-slipnote-client"));
  if (ctx.actor.kind === "agent") await checkAgentRate(ctx.actor.keyId);
  return ctx;
}

/** "/automations/{id}" matched against ["automations", "abc"] → { id: "abc" }. */
export function matchPath(template: string, segments: string[]): Record<string, string> | null {
  const parts = template.split("/").filter(Boolean);
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    const m = parts[i].match(/^\{(\w+)\}$/);
    if (m) params[m[1]] = decodeURIComponent(segments[i]);
    else if (parts[i] !== segments[i]) return null;
  }
  return params;
}

export function findRoute(method: string, segments: string[]): { cap: Capability; params: Record<string, string> } | null {
  // Literal paths win over templated ones (/automations/deleted before /automations/{id}).
  const ranked = capabilities()
    .filter((c) => c.rest.method === method)
    .sort((a, b) => (a.rest.path.match(/\{/g)?.length ?? 0) - (b.rest.path.match(/\{/g)?.length ?? 0));
  for (const cap of ranked) {
    const params = matchPath(cap.rest.path, segments);
    if (params) return { cap, params };
  }
  return null;
}

/** /api/v1/<path>: the REST adapter for agents and scripts. */
export async function handleV1(request: NextRequest, segments: string[]): Promise<Response> {
  try {
    const found = findRoute(request.method, segments);
    if (!found) throw new CapabilityError("not_found", `No route ${request.method} /api/v1/${segments.join("/")}. See /api/v1/openapi.json.`);
    const ctx = await agentContext(request);
    const query = Object.fromEntries(request.nextUrl.searchParams.entries());
    const { input, opts } = splitMeta({ ...query, ...(await bodyOf(request)), ...found.params }, request);
    return toResponse(await runCapability(found.cap.name, ctx, input, opts));
  } catch (error) {
    return errorResponse(error);
  }
}
