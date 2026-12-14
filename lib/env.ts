/**
 * Reading the instance's configuration from the environment. Every variable
 * the app needs at run time goes through here, so a missing or malformed one
 * fails with its name instead of somewhere deep inside a request.
 */

/** 32 bytes, written as 64 hex characters. */
const HEX_32_BYTES = /^[a-f0-9]{64}$/i;

/** The value, or an error naming the variable when it is unset or empty. */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} environment variable is required`);
  return value;
}

/** The public address of this instance, without a trailing slash (callers append paths). */
export function getBaseUrl(): string {
  return (process.env.NEXTAUTH_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

/** The key every stored access token is encrypted with. */
export function getEncryptionKeyHex(): string {
  const value = requireEnv("ENCRYPTION_KEY");
  if (!HEX_32_BYTES.test(value)) throw new Error("ENCRYPTION_KEY must be a 32-byte hex string");
  return value;
}

const INSTAGRAM_CONNECT_ENV = ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET", "ENCRYPTION_KEY", "NEXTAUTH_SECRET"] as const;

/**
 * What an Instagram connect would trip over, checked before sending the owner
 * to Meta: the connect page names the variables instead of failing after the
 * round trip. A malformed ENCRYPTION_KEY counts as missing.
 */
export function getMissingInstagramOAuthEnv(): string[] {
  return INSTAGRAM_CONNECT_ENV.filter((name) => {
    const value = process.env[name];
    return !value || (name === "ENCRYPTION_KEY" && !HEX_32_BYTES.test(value));
  });
}

/**
 * The Unified Login configuration id, or null for Instagram Login.
 *
 * Meta no longer offers Instagram Login to new apps, so a new app uses Unified
 * Login (Facebook Login for Business): setting META_CONFIG_ID (App Dashboard >
 * API setup with Unified login) switches the instance to it. Login then runs on
 * facebook.com with that configuration, each login yields one system-user
 * token covering every Instagram account the person shares, and calls go to
 * graph.facebook.com/{ig-user-id}. INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET
 * then hold the Meta app's id and secret.
 */
export function getMetaConfigId(): string | null {
  return process.env.META_CONFIG_ID || null;
}

export function isUnifiedLogin(): boolean {
  return getMetaConfigId() !== null;
}

export function getMetaGraphApiVersion(): string {
  return process.env.META_GRAPH_API_VERSION || "v25.0";
}

/**
 * Optional sign-in allowlist. A self-hosted instance on a public domain is
 * otherwise open: a magic link creates an account, with its own workspace, for
 * whoever asks. ALLOWED_EMAILS (comma-separated) limits sign-in to those
 * addresses; unset or empty, everyone may sign in.
 */
export function isEmailAllowedToSignIn(email: string | null | undefined): boolean {
  const allowed = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length === 0) return true;
  return !!email && allowed.includes(email.toLowerCase());
}
