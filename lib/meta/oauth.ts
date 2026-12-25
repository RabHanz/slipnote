/**
 * Connecting an Instagram account: the signed state that carries the
 * workspace through Meta's login, the login URL, the code-for-token exchange,
 * and the encryption every stored access token goes through.
 *
 * Two login modes. With META_CONFIG_ID set it is Unified Login (Facebook's
 * dialog, a configuration instead of scopes, a system-user token); without it,
 * Instagram Login (instagram.com, four business scopes).
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { getEncryptionKeyHex, getMetaConfigId, getMetaGraphApiVersion, requireEnv } from "@/lib/env";

// Instagram Login authorizes on www.instagram.com: the api.instagram.com
// authorize page was retired and now shows "page isn't available". The token
// exchange itself still lives on api.instagram.com.
const INSTAGRAM_AUTHORIZE_URL = "https://www.instagram.com/oauth/authorize";
const INSTAGRAM_TOKEN_URL = "https://api.instagram.com/oauth/access_token";
const INSTAGRAM_SCOPES = [
  "instagram_business_basic",
  "instagram_business_manage_messages",
  "instagram_business_manage_comments",
  "instagram_business_manage_insights",
];

const STATE_TTL_MS = 10 * 60 * 1000;

// ---------------------------------------------------------------------------
// State: base64url(JSON {workspaceId, ts}) + "." + HMAC-SHA256 of that, keyed
// by NEXTAUTH_SECRET.
// ---------------------------------------------------------------------------

interface OAuthState {
  workspaceId: string;
  ts: number;
}

const stateSignature = (payload: string) =>
  createHmac("sha256", requireEnv("NEXTAUTH_SECRET")).update(payload).digest("base64url");

export function createOAuthState(workspaceId: string): string {
  const state: OAuthState = { workspaceId, ts: Date.now() };
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${payload}.${stateSignature(payload)}`;
}

/** The state's contents if it is ours, untouched and under ten minutes old; otherwise null. */
export function verifyOAuthState(state: string | null): OAuthState | null {
  const parts = state?.split(".") ?? [];
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;

  const given = Buffer.from(signature);
  const expected = Buffer.from(stateSignature(payload));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OAuthState;
    if (!parsed.workspaceId || Date.now() - parsed.ts > STATE_TTL_MS) return null;
    return parsed;
  } catch {
    return null; // signed by us but unreadable: treat as forged
  }
}

// ---------------------------------------------------------------------------
// Login and code exchange
// ---------------------------------------------------------------------------

export function getAuthorizationUrl(redirectUri: string, state: string): string {
  const appId = requireEnv("INSTAGRAM_APP_ID");
  const configId = getMetaConfigId();

  if (configId) {
    // The configuration carries the permissions and assets, so there is no scope.
    // prompt=login: without it a browser signed in to Facebook goes straight on as
    // that Facebook account, and the choice "Log in with Instagram" never shows.
    const query = new URLSearchParams({
      client_id: appId,
      config_id: configId,
      redirect_uri: redirectUri,
      response_type: "code",
      override_default_response_type: "true",
      prompt: "login",
      state,
    });
    return `https://www.facebook.com/${getMetaGraphApiVersion()}/dialog/oauth?${query}`;
  }

  const query = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    scope: INSTAGRAM_SCOPES.join(","),
    response_type: "code",
    state,
  });
  return `${INSTAGRAM_AUTHORIZE_URL}?${query}`;
}

/**
 * Trades the login code for a short-lived token. Under Unified Login the token
 * belongs to a system user whose accounts are listed separately, so userId is "".
 */
export async function exchangeCodeForToken(
  code: string,
  redirectUri: string
): Promise<{ accessToken: string; userId: string }> {
  const clientId = requireEnv("INSTAGRAM_APP_ID");
  const clientSecret = requireEnv("INSTAGRAM_APP_SECRET");

  if (getMetaConfigId()) {
    const url = new URL(`https://graph.facebook.com/${getMetaGraphApiVersion()}/oauth/access_token`);
    url.search = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code }).toString();
    const body = await tokenResponse(await fetch(url.toString()), (b) => b.error?.message);
    return { accessToken: body.access_token, userId: "" };
  }

  const form = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code,
  });
  const response = await fetch(INSTAGRAM_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const body = await tokenResponse(response, (b) => b.error_message);
  // shortcut: user_id can exceed 2^53 and lose digits in JSON.parse; no caller reads it, parse it from the raw text if one ever does.
  return { accessToken: body.access_token, userId: String(body.user_id) };
}

/** What either token endpoint may answer; the error fields differ by mode. */
interface TokenBody {
  access_token?: string;
  user_id?: string | number;
  error_message?: string;
  error?: { message?: string };
}

/** The parsed body of a successful exchange; otherwise throws "Token exchange failed: <Meta's reason>". */
async function tokenResponse(response: Response, reasonOf: (body: TokenBody) => string | undefined): Promise<TokenBody & { access_token: string }> {
  const text = await response.text();
  let body: TokenBody | null = null;
  try {
    body = JSON.parse(text);
  } catch {
    // an HTML error page or an empty reply: report the text itself
  }
  if (response.ok && body?.access_token) return { ...body, access_token: body.access_token };

  const reason = body ? reasonOf(body) || JSON.stringify(body) : text.slice(0, 300) || `HTTP ${response.status}`;
  throw new Error(`Token exchange failed: ${reason}`);
}

// ---------------------------------------------------------------------------
// Stored tokens: base64(iv[16] + GCM tag[16] + ciphertext), AES-256-GCM, key
// from ENCRYPTION_KEY. Changing this layout makes every stored token unreadable.
// ---------------------------------------------------------------------------

const CIPHER = "aes-256-gcm";
const IV_BYTES = 16;
const TAG_BYTES = 16;

const encryptionKey = () => Buffer.from(getEncryptionKeyHex(), "hex");

export function encryptToken(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

/** Throws if the token was altered or written under another key. */
export function decryptToken(stored: string): string {
  const bytes = Buffer.from(stored, "base64");
  const iv = bytes.subarray(0, IV_BYTES);
  const tag = bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(CIPHER, encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}
