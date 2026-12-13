/**
 * Service-token authentication for the `/api/service/*` routes.
 *
 * Upstream has exactly one way into campaign CRUD: a NextAuth session cookie,
 * obtained through an email magic link. That is the right default for a product
 * a person operates. It is unusable for a harness, which has no mailbox and no
 * browser, so this fork adds a static-token path — and adds it on its OWN route
 * prefix rather than as a second branch inside `app/api/automations/route.ts`,
 * so the session check on the route a human uses is never weakened and a rebase
 * onto upstream leaves both alone.
 *
 * Rules this file exists to keep:
 *
 *   - Compare in constant time. A `===` on a secret leaks its prefix through
 *     timing, one character at a time. Both sides are hashed to a fixed 32-byte
 *     digest first, which makes `timingSafeEqual` legal for inputs of different
 *     lengths (it throws on a length mismatch) without leaking the length.
 *   - An unconfigured instance authenticates nobody. No token in the
 *     environment is not "allow everything" and not "allow an empty bearer" —
 *     it is 401, loudly logged, every time.
 *   - Refuse a short token. 32 characters is the floor; a service credential
 *     short enough to guess is worse than no route at all, and the failure has
 *     to happen here rather than at the first unauthorised campaign.
 *   - Say nothing back. The caller learns only that it failed. Which of the
 *     four reasons applied stays on this side of the wire.
 */
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Minimum accepted length for `SERVICE_TOKEN`.
 *
 * 32 characters of a random alphabet is comfortably past brute force over a
 * network, and it is short enough that no legitimate generated token fails it.
 */
export const MIN_SERVICE_TOKEN_LENGTH = 32;

export type ServiceAuthFailure =
  /** No `SERVICE_TOKEN` in the environment: the route is not enabled here. */
  | "not_configured"
  /** `SERVICE_TOKEN` is set but too short to be a credential. */
  | "token_too_short"
  /** No `Authorization: Bearer …` header on the request. */
  | "missing_bearer"
  /** A bearer arrived and is not the configured token. */
  | "mismatch";

export type ServiceAuthResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ServiceAuthFailure };

/** Fixed-width digest, so the comparison below can never see uneven inputs. */
function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Pull the bearer out of an `Authorization` header.
 *
 * Case-insensitive on the scheme, because RFC 7235 says the scheme is, and a
 * caller sending `bearer` deserves an auth failure rather than a parse failure.
 */
export function parseBearer(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer[ \t]+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

/**
 * Verify a request's `Authorization` header against `SERVICE_TOKEN`.
 *
 * Pure: takes the header and the environment, returns a verdict. The route
 * turns the verdict into a 401 and decides what, if anything, to log.
 */
export function verifyServiceToken(
  authorizationHeader: string | null | undefined,
  // Narrower than `NodeJS.ProcessEnv` on purpose: this function reads one
  // variable, and a test should be able to hand it one variable. Next augments
  // `ProcessEnv` with a required `NODE_ENV`, which is why the default is cast
  // rather than typed.
  env: Readonly<Record<string, string | undefined>> = process.env as Readonly<
    Record<string, string | undefined>
  >
): ServiceAuthResult {
  const configured = (env.SERVICE_TOKEN ?? "").trim();
  if (configured.length === 0) return { ok: false, reason: "not_configured" };
  if (configured.length < MIN_SERVICE_TOKEN_LENGTH) {
    return { ok: false, reason: "token_too_short" };
  }

  const presented = parseBearer(authorizationHeader);
  if (presented === null) return { ok: false, reason: "missing_bearer" };

  return timingSafeEqual(digest(presented), digest(configured))
    ? { ok: true }
    : { ok: false, reason: "mismatch" };
}

/**
 * The one line a misconfigured instance needs in its logs.
 *
 * `not_configured` and `token_too_short` are operator mistakes that look
 * identical to a wrong password from the caller's side, and an operator who
 * cannot tell them apart will spend the afternoon on the wrong one. A mismatch
 * or a missing bearer is the caller's business and is not logged: at volume it
 * is just noise, and at low volume it is a reason to look at the caller.
 */
export function serviceAuthLogLine(reason: ServiceAuthFailure): string | null {
  if (reason === "not_configured") {
    return "[service-auth] SERVICE_TOKEN is not set — /api/service/* answers 401 to everything";
  }
  if (reason === "token_too_short") {
    return `[service-auth] SERVICE_TOKEN is shorter than ${MIN_SERVICE_TOKEN_LENGTH} characters — refusing to use it`;
  }
  return null;
}
