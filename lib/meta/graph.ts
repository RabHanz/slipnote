import { getMetaGraphApiVersion, isUnifiedLogin } from "@/lib/env";

/**
 * The one way this app talks to Meta's Graph API: build a URL, send it, and
 * turn Meta's error envelope into a typed error. Every Instagram call in
 * lib/meta goes through here.
 */

/**
 * Meta's error, typed. `code` is Meta's own code for the generic case; the
 * subclasses below pin the code their kind is known by, so callers can check
 * `instanceof` instead of remembering numbers.
 */
export class MetaApiError extends Error {
  override name = "MetaApiError";
  readonly code: number;
  readonly subcode: number | undefined;
  readonly fbTraceId: string | undefined;

  constructor(code: number, subcode: number | undefined, fbTraceId: string | undefined, message: string) {
    super(message);
    this.code = code;
    this.subcode = subcode;
    this.fbTraceId = fbTraceId;
  }
}

/** The token is expired or revoked: the owner must reconnect. */
export class TokenExpiredError extends MetaApiError {
  override name = "TokenExpiredError";
  constructor(message: string, traceId?: string) {
    super(190, undefined, traceId, message);
  }
}

/** Meta is throttling this app or account: retry later, don't hammer. */
export class RateLimitError extends MetaApiError {
  override name = "RateLimitError";
  constructor(message: string, traceId?: string) {
    super(368, undefined, traceId, message);
  }
}

/** A permission or scope is missing, or the object is off limits. */
export class PermissionError extends MetaApiError {
  override name = "PermissionError";
  constructor(message: string, traceId?: string) {
    super(100, undefined, traceId, message);
  }
}

const TYPED_ERRORS: Record<number, new (message: string, traceId?: string) => MetaApiError> = {
  190: TokenExpiredError,
  4: RateLimitError,
  17: RateLimitError,
  368: RateLimitError,
  10: PermissionError,
  100: PermissionError,
  200: PermissionError,
};

const MESSAGES_TURNED_OFF =
  "Instagram is blocking messages for this account. In the Instagram app open Settings and activity, then Messages and story replies, Message controls, Connected tools, and turn on Allow access to messages.";

/** Meta's error, in words an account owner can act on where we know them. */
export function plainMetaError(error: unknown, fallback: string): string {
  if (!(error instanceof MetaApiError)) return fallback;
  if (/disabled access to Instagram Direct Messaging/i.test(error.message)) return MESSAGES_TURNED_OFF;
  return error.message;
}

type GraphHost = "instagram" | "facebook";

function hostName(host: GraphHost): string {
  // Unified Login tokens only work on graph.facebook.com, and every Instagram
  // path we use (/{ig-user-id}/messages, /{media-id}/comments, ...) exists
  // there unchanged. Without it, Instagram calls go to graph.instagram.com.
  if (host === "facebook" || isUnifiedLogin()) return "graph.facebook.com";
  return "graph.instagram.com";
}

/**
 * A Graph URL for `path` (no leading slash) at the configured API version.
 * Instagram calls follow the login mode; "facebook" is for the endpoints that
 * only exist there (token debugging, assigned accounts).
 */
export function graphUrl(
  path: string,
  query: Record<string, string> = {},
  host: GraphHost = "instagram"
): URL {
  const url = new URL(`https://${hostName(host)}/${getMetaGraphApiVersion()}/${path}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return url;
}

/**
 * Account-level reads take the Instagram account id when we have it: with a
 * Unified Login token `/me` is the business's system user, not the account.
 */
export function accountNode(igUserId?: string): string {
  return igUserId ?? "me";
}

export interface GraphRequest {
  method?: "GET" | "POST" | "DELETE";
  /** Sent as `Authorization: Bearer`. Reads that carry the token in the query leave this out. */
  bearer?: string;
  /** Sent as JSON. */
  body?: unknown;
}

interface GraphErrorEnvelope {
  error?: { message?: string; type?: string; code?: number; error_subcode?: number; fbtrace_id?: string };
}

/**
 * Send one Graph request and return its JSON. A non-2xx status, or an `error`
 * envelope on any status, throws the matching MetaApiError.
 */
export async function graphRequest<T>(url: URL | string, request: GraphRequest = {}): Promise<T> {
  const { method = "GET", bearer, body } = request;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (bearer !== undefined) headers.Authorization = `Bearer ${bearer}`;

  const response = await fetch(String(url), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload: unknown = await response.json();
  const { error } = payload as GraphErrorEnvelope;
  if (response.ok && !error) return payload as T;
  throw toMetaError(response, error);
}

function toMetaError(response: Response, error: GraphErrorEnvelope["error"]): MetaApiError {
  const code = error?.code ?? response.status;
  const subcode = error?.error_subcode;
  const traceId = error?.fbtrace_id;
  const message =
    `${error?.message ?? "Unknown Meta API error"}${requestPath(response)}` +
    ` [code=${code} sub=${subcode ?? "-"} type=${error?.type ?? "-"} trace=${traceId ?? "-"}]`;

  const Typed = TYPED_ERRORS[code];
  return Typed ? new Typed(message, traceId) : new MetaApiError(code, subcode, traceId, message);
}

/**
 * " (/v25.0/123/messages)", so an error says which call failed: one connect
 * makes several calls that can fail with the same words. Only the pathname,
 * because the query string can carry the access token.
 */
function requestPath(response: Response): string {
  try {
    return ` (${new URL(response.url).pathname})`;
  } catch {
    return "";
  }
}

type GraphPage<T> = { data?: T[]; paging?: { next?: string } };

/**
 * Follow `paging.next` from `first` until `max` items are in hand, Meta has no
 * more pages, or `isLastWanted` says the page just read reaches past what the
 * caller needs. The result can run past `max`; callers trim.
 */
export async function collectPages<T>(
  first: URL,
  max: number,
  isLastWanted: (page: T[]) => boolean = () => false
): Promise<T[]> {
  const items: T[] = [];
  let next: string | undefined = first.toString();
  while (next && items.length < max) {
    const page: GraphPage<T> = await graphRequest<GraphPage<T>>(next);
    const pageItems = page.data ?? [];
    items.push(...pageItems);
    if (isLastWanted(pageItems)) break;
    next = page.paging?.next;
  }
  return items;
}
