import { z } from "zod";
import type { ProFeature } from "@/lib/entitlements";
import type { WorkspaceContext } from "@/lib/workspace-access";

/**
 * The one capability layer. Every action a person has in the app, and every
 * tool an agent has, is a Capability: the UI routes, /api/v1 and /mcp are thin
 * adapters over `runCapability`, so a person and an agent can never drift apart.
 */

export type Scope = "read" | "write" | "send";
export const SCOPES: readonly Scope[] = ["read", "write", "send"];

export type Actor =
  | { kind: "person" }
  | { kind: "agent"; keyId: string; agent: string; client: string; scopes: Scope[] };

export type CapabilityContext = WorkspaceContext & { actor: Actor };

export type HandlerResult =
  | { kind: "json"; status: number; body: unknown; headers?: Record<string, string> }
  | { kind: "raw"; status: number; body: string; contentType: string; filename?: string };

/** Same call shape as NextResponse.json, so handlers moved out of routes read the same. */
export function json(body: unknown, init?: { status?: number; headers?: Record<string, string> }): HandlerResult {
  return { kind: "json", status: init?.status ?? 200, body, headers: init?.headers };
}

export function raw(body: string, contentType: string, filename?: string): HandlerResult {
  return { kind: "raw", status: 200, body, contentType, filename };
}

export type ErrorCode =
  | "invalid_input"
  | "unauthorized"
  | "insufficient_scope"
  | "plan_required"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "window_closed"
  | "rate_limited"
  | "reason_required"
  | "idempotency_key_required"
  | "in_progress"
  | "hold_not_pending"
  | "human_only"
  | "upstream_error"
  | "internal";

const NEXT_STEP: Record<ErrorCode, string> = {
  invalid_input: "Fix the field named in the message and call again.",
  unauthorized: "Send a valid API key as 'Authorization: Bearer sk_slip_…', or sign in again.",
  insufficient_scope: "Ask the workspace owner for a key with the scope named in the message.",
  plan_required: "This needs a paid plan on hosted Slipnote. Self-hosted has every feature on.",
  forbidden: "Only owners and admins can do this. Ask one of them.",
  not_found: "List the items first and use an id from that list.",
  conflict: "Read the current state, then try again.",
  window_closed: "Instagram allows a reply only within 24 hours of their last message. Wait for them to write again.",
  rate_limited: "Wait for the time in retry_after (seconds), then try again.",
  reason_required: "Add a short 'reason' saying why you are making this change. It is shown to the person beside the row.",
  idempotency_key_required: "Send an 'idempotency_key' (any unique string per intended send) so a retry never sends twice.",
  in_progress: "The same idempotency key is still running. Wait a moment and call again with the same key.",
  hold_not_pending: "This hold was already confirmed, cancelled or expired. List holds to see its state.",
  human_only: "This is done by a person in Settings, not through the API.",
  upstream_error: "Instagram refused the call. The message says why; retry later if it is temporary.",
  internal: "Something failed on our side. Try again; if it repeats, check the logs page.",
};

const STATUS_CODE: Record<number, ErrorCode> = {
  400: "invalid_input",
  401: "unauthorized",
  402: "plan_required",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  429: "rate_limited",
  502: "upstream_error",
};

export const CODE_STATUS: Record<ErrorCode, number> = {
  invalid_input: 400,
  unauthorized: 401,
  insufficient_scope: 403,
  plan_required: 402,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  window_closed: 409,
  rate_limited: 429,
  reason_required: 400,
  idempotency_key_required: 400,
  in_progress: 409,
  hold_not_pending: 409,
  human_only: 403,
  upstream_error: 502,
  internal: 500,
};

export class CapabilityError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
    public readonly status = CODE_STATUS[code]
  ) {
    super(message);
  }
  get nextStep() {
    return NEXT_STEP[this.code];
  }
  toBody() {
    return { success: false, error: this.message, code: this.code, next_step: this.nextStep, ...(this.details ?? {}) };
  }
}

/** A handler's own error reply, turned into a typed error. A body may name its own code. */
export function errorFromBody(status: number, body: unknown): CapabilityError {
  const b = (body ?? {}) as Record<string, unknown>;
  const message = typeof b.error === "string" ? b.error : "Request failed";
  const code = (typeof b.code === "string" && b.code in NEXT_STEP ? b.code : STATUS_CODE[status] ?? "internal") as ErrorCode;
  const details = Object.fromEntries(Object.entries(b).filter(([k]) => !["success", "error", "code"].includes(k)));
  return new CapabilityError(code, message, details, status);
}

export type Annotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint?: boolean;
};

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export type Capability<S extends z.ZodType = z.ZodType> = {
  /** Dotted id, e.g. "automations.create". */
  name: string;
  /** MCP tool name and CLI subcommand, e.g. "create_automation". */
  tool: string;
  area: string;
  title: string;
  description: string;
  scope: Scope;
  /** The /api/v1 route. Path params like {id} are read into the input. */
  rest: { method: Method; path: string };
  input: S;
  annotations: Annotations;
  /** Agents get a held proposal with an exact preview; nothing runs until confirm_hold. */
  hold?: boolean;
  /** Sends something outward: agents must pass an idempotency_key. */
  sideEffect?: boolean;
  /** Hosted plans: the feature the workspace needs. */
  feature?: ProFeature;
  /** Set to a reason when only a signed-in person may do this. */
  humanOnly?: string;
  /** Provenance: which row this write touched, from the input and the reply's data. */
  entity?: (input: z.infer<S>, data: unknown) => { type: string; id: string } | null;
  /** What would happen, for dry runs and holds. Defaults to the validated input. */
  preview?: (ctx: CapabilityContext, input: z.infer<S>) => Promise<unknown>;
  handler: (ctx: CapabilityContext, input: z.infer<S>) => Promise<HandlerResult>;
};

export function defineCapability<S extends z.ZodType>(c: Capability<S>): Capability<S> {
  return c;
}

/** Common annotation sets. */
export const READ: Annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
export const WRITE: Annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };
export const UPDATE: Annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
export const DESTRUCTIVE: Annotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true };
export const SEND: Annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

/** A query-string value: agents may send numbers or booleans, handlers read strings. */
export const q = () => z.coerce.string().optional();

/** The `data` of a `{ success, data }` reply, or the body itself. */
export function dataOf(body: unknown): unknown {
  if (body && typeof body === "object" && "data" in body) return (body as { data: unknown }).data;
  return body;
}

export function idOf(value: unknown): string | null {
  if (value && typeof value === "object" && "id" in value && typeof (value as { id: unknown }).id === "string") {
    return (value as { id: string }).id;
  }
  return null;
}

/** A handler input after the layer validated it against the capability schema. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Input = Record<string, any>;

/** The common provenance shape: the reply's data.id, else the input's id. */
export function entityById(type: string) {
  return (input: object, data: unknown) => {
    const id = idOf(data) ?? idOf(input);
    return id ? { type, id } : null;
  };
}
