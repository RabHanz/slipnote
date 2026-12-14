import type Redis from "ioredis";
import { getBaseUrl } from "@/lib/env";
import { getRedisConnection } from "@/lib/queue/client";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { CapabilityError, type Capability, type CapabilityContext } from "./core";
import { bearerOf, contextFromKey } from "./keys";
import { capabilities } from "./registry";
import { runCapability, type RunOptions, type RunResult } from "./run";

/**
 * HTTP in and out of the capability layer. Two doors lead to the same
 * capabilities: the app's own routes (signed-in person, sessionRoute) and
 * /api/v1 (bearer key, handleV1). Both read a call the same way: query, then
 * body, then path parameters, each overriding the one before, with the meta
 * fields (reason, dry_run, idempotency_key) lifted out into run options.
 */

type Input = Record<string, unknown>;

/** A capability's result as an HTTP response. */
export function toResponse(result: RunResult): Response {
  if (result.kind !== "raw") {
    return Response.json(result.body, { status: result.status, headers: result.kind === "json" ? result.headers : undefined });
  }
  const headers: Record<string, string> = { "Content-Type": result.contentType };
  if (result.filename) headers["Content-Disposition"] = `attachment; filename="${result.filename}"`;
  return new Response(result.body, { status: result.status, headers });
}

/** Anything thrown while serving a call, as the response the caller should see. Unexpected errors are logged and hidden. */
export function errorResponse(error: unknown): Response {
  if (!(error instanceof CapabilityError)) {
    console.error("[capabilities] unexpected error:", error);
    return Response.json(new CapabilityError("internal", "Something failed on our side.").toBody(), { status: 500 });
  }
  const headers: Record<string, string> = {};
  const retryAfter = error.details?.retry_after;
  if (error.code === "rate_limited" && typeof retryAfter === "number") headers["Retry-After"] = String(retryAfter);
  if (error.code === "unauthorized") {
    // Tells an MCP client where to start signing in.
    headers["WWW-Authenticate"] = `Bearer resource_metadata="${getBaseUrl()}/.well-known/oauth-protected-resource"`;
  }
  return Response.json(error.toBody(), { status: error.status, headers });
}

/** The request body as fields. GET and HEAD have none; form posts give their fields; a JSON value that isn't an object arrives as `body`. */
async function readBody(request: Request): Promise<Input> {
  if (request.method === "GET" || request.method === "HEAD") return {};

  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    return form ? Object.fromEntries(form.entries()) : {};
  }

  const text = await request.text();
  if (!text.trim()) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new CapabilityError("invalid_input", "The request body is not valid JSON.");
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Input) : { body: value };
}

const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * Everything the call carries, split into the capability's own input and the
 * run options. A header beats the same meta field in the body; an empty reason
 * counts as none.
 */
async function readCall(request: Request, params: Record<string, string>): Promise<{ input: Input; opts: RunOptions }> {
  const query = new URL(request.url).searchParams;
  const { reason, dry_run, idempotency_key, ...input } = { ...Object.fromEntries(query), ...(await readBody(request)), ...params };
  const header = (name: string) => request.headers.get(name);
  return {
    input,
    opts: {
      reason: (header("x-slipnote-reason") ?? textOrNull(reason)) || null,
      dryRun: dry_run === true || dry_run === "true" || query.get("dry_run") === "true",
      idempotencyKey: header("idempotency-key") ?? textOrNull(idempotency_key),
    },
  };
}

/**
 * A route of the app's own, for the signed-in person. The UI keeps calling the
 * URLs it always did, and each is this adapter over the capability an agent
 * would call.
 */
export function sessionRoute(name: string) {
  return async (request: Request, route?: { params?: Promise<Record<string, string>> }): Promise<Response> => {
    try {
      const workspace = await getCurrentWorkspaceContext();
      if (!workspace) throw new CapabilityError("unauthorized", "Unauthorized");
      const ctx: CapabilityContext = { ...workspace, actor: { kind: "person" } };
      const { input, opts } = await readCall(request, (await route?.params) ?? {});
      return toResponse(await runCapability(name, ctx, input, opts));
    } catch (error) {
      return errorResponse(error);
    }
  };
}

const AGENT_CALLS_PER_MINUTE = 120;
// One counter per key per minute, kept in Redis so every app replica shares the cap.
const COUNT_THIS_MINUTE = `
local n = redis.call("INCR", KEYS[1])
if n == 1 then redis.call("EXPIRE", KEYS[1], 60) end
return {n, redis.call("TTL", KEYS[1])}
`;

/** Count one call for this key; throws rate_limited past the cap, with the seconds until the minute resets. */
export async function checkAgentRate(keyId: string, redis: Pick<Redis, "eval"> = getRedisConnection()): Promise<void> {
  let calls: number;
  let secondsLeft: number;
  try {
    [calls, secondsLeft] = (await redis.eval(COUNT_THIS_MINUTE, 1, `rate:agent:${keyId}`)) as [number, number];
  } catch (error) {
    // Fail open: a Redis outage shouldn't take the API down as well (the DM worker is already down then).
    console.log("[agent-rate] Redis unavailable, not counting:", error instanceof Error ? error.message : error);
    return;
  }
  if (calls > AGENT_CALLS_PER_MINUTE) {
    throw new CapabilityError("rate_limited", `More than ${AGENT_CALLS_PER_MINUTE} calls a minute with this key.`, {
      retry_after: Math.max(1, secondsLeft),
    });
  }
}

/** The context a bearer key acts in. Agent keys are rate-limited per key. */
export async function agentContext(request: Request, client?: string | null): Promise<CapabilityContext> {
  const secret = bearerOf(request.headers.get("authorization"));
  if (!secret) throw new CapabilityError("unauthorized", "Send 'Authorization: Bearer <API key>'.");
  const ctx = await contextFromKey(secret, client ?? request.headers.get("x-slipnote-client"));
  if (ctx.actor.kind === "agent") await checkAgentRate(ctx.actor.keyId);
  return ctx;
}

/** Match a path template against URL segments: "/automations/{id}" and ["automations", "abc"] give { id: "abc" }. */
export function matchPath(template: string, segments: string[]): Record<string, string> | null {
  const parts = template.split("/").filter(Boolean);
  if (parts.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of parts.entries()) {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    if (name) params[name] = decodeURIComponent(segments[i]);
    else if (part !== segments[i]) return null;
  }
  return params;
}

const placeholders = (path: string) => path.split("{").length - 1;

/** The capability serving this method and path. Fewer placeholders win, so /automations/deleted beats /automations/{id}. */
export function findRoute(method: string, segments: string[]): { cap: Capability; params: Record<string, string> } | null {
  const candidates = capabilities()
    .filter((cap) => cap.rest.method === method)
    .sort((a, b) => placeholders(a.rest.path) - placeholders(b.rest.path));
  for (const cap of candidates) {
    const params = matchPath(cap.rest.path, segments);
    if (params) return { cap, params };
  }
  return null;
}

/** /api/v1/<path>: the REST door for agents and scripts. An unknown path is refused before the key is checked. */
export async function handleV1(request: Request, segments: string[]): Promise<Response> {
  try {
    const route = findRoute(request.method, segments);
    if (!route) {
      throw new CapabilityError("not_found", `No route ${request.method} /api/v1/${segments.join("/")}. See /api/v1/openapi.json.`);
    }
    const ctx = await agentContext(request);
    const { input, opts } = await readCall(request, route.params);
    return toResponse(await runCapability(route.cap.name, ctx, input, opts));
  } catch (error) {
    return errorResponse(error);
  }
}
