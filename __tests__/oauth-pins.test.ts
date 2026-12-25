import { createCipheriv, createHmac } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOAuthState,
  decryptToken,
  encryptToken,
  exchangeCodeForToken,
  getAuthorizationUrl,
  verifyOAuthState,
} from "../lib/meta/oauth";

const SECRET = "test-secret-with-enough-length";
const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = new Date("2026-12-14T10:00:00Z").getTime();

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_SECRET", SECRET);
  vi.stubEnv("ENCRYPTION_KEY", KEY);
  vi.stubEnv("INSTAGRAM_APP_ID", "app1");
  vi.stubEnv("INSTAGRAM_APP_SECRET", "shh");
  vi.stubEnv("META_CONFIG_ID", "");
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const sign = (payload: string) => createHmac("sha256", SECRET).update(payload).digest("base64url");
const stateOf = (value: unknown) => {
  const payload = Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
  return `${payload}.${sign(payload)}`;
};

describe("OAuth state", () => {
  it("is base64url JSON of the workspace and time, then its HMAC", () => {
    const state = createOAuthState("ws_1");
    expect(state).toBe(stateOf({ workspaceId: "ws_1", ts: NOW }));
    expect(verifyOAuthState(state)).toEqual({ workspaceId: "ws_1", ts: NOW });
  });

  it("holds for exactly ten minutes", () => {
    const state = createOAuthState("ws_1");
    vi.setSystemTime(NOW + 10 * 60 * 1000);
    expect(verifyOAuthState(state)).not.toBeNull();
    vi.setSystemTime(NOW + 10 * 60 * 1000 + 1);
    expect(verifyOAuthState(state)).toBeNull();
  });

  it("refuses missing, malformed and forged states", () => {
    const good = createOAuthState("ws_1");
    const [payload, sig] = good.split(".");
    for (const bad of [null, "", "nodot", `${payload}.`, `.${sig}`, `${payload}.${sig.slice(1)}`, `${payload}.${sig.slice(0, -1)}A`]) {
      expect(verifyOAuthState(bad)).toBeNull();
    }
    expect(verifyOAuthState(`${payload}x.${sig}`)).toBeNull();
  });

  it("refuses a signed payload without a workspace, or that isn't JSON", () => {
    expect(verifyOAuthState(stateOf({ ts: NOW }))).toBeNull();
    expect(verifyOAuthState(stateOf({ workspaceId: "", ts: NOW }))).toBeNull();
    expect(verifyOAuthState(stateOf("not json"))).toBeNull();
    expect(verifyOAuthState(stateOf("null"))).toBeNull();
  });

  it("passes extra fields of a signed payload through", () => {
    expect(verifyOAuthState(stateOf({ workspaceId: "w", ts: NOW, x: 1 }))).toEqual({ workspaceId: "w", ts: NOW, x: 1 });
  });
});

describe("authorization URL", () => {
  it("asks Instagram for the four business scopes", () => {
    expect(getAuthorizationUrl("https://a.test/cb", "st")).toBe(
      "https://www.instagram.com/oauth/authorize?client_id=app1&redirect_uri=https%3A%2F%2Fa.test%2Fcb&scope=instagram_business_basic%2Cinstagram_business_manage_messages%2Cinstagram_business_manage_comments%2Cinstagram_business_manage_insights&response_type=code&state=st"
    );
  });

  it("uses the Facebook dialog with the configuration under Unified Login", () => {
    vi.stubEnv("META_CONFIG_ID", "cfg");
    vi.stubEnv("META_GRAPH_API_VERSION", "v99.0");
    expect(getAuthorizationUrl("https://a.test/cb", "st")).toBe(
      "https://www.facebook.com/v99.0/dialog/oauth?client_id=app1&config_id=cfg&redirect_uri=https%3A%2F%2Fa.test%2Fcb&response_type=code&override_default_response_type=true&prompt=login&state=st"
    );
  });
});

function stubFetch(status: number, body: unknown) {
  const calls: Array<[string, RequestInit | undefined]> = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push([String(url), init]);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  });
  return calls;
}

describe("code exchange, Instagram Login", () => {
  it("posts the code as a form and returns the token and user id", async () => {
    const calls = stubFetch(200, { access_token: "tok", user_id: 42 });
    expect(await exchangeCodeForToken("c1", "https://a.test/cb")).toEqual({ accessToken: "tok", userId: "42" });
    expect(calls).toEqual([
      [
        "https://api.instagram.com/oauth/access_token",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "client_id=app1&client_secret=shh&grant_type=authorization_code&redirect_uri=https%3A%2F%2Fa.test%2Fcb&code=c1",
        },
      ],
    ]);
  });

  it("names Instagram's error message, or the whole body", async () => {
    stubFetch(400, { error_type: "OAuthException", error_message: "code used" });
    await expect(exchangeCodeForToken("c", "r")).rejects.toThrow("Token exchange failed: code used");
    stubFetch(400, { error: { message: "nested" } });
    await expect(exchangeCodeForToken("c", "r")).rejects.toThrow('Token exchange failed: {"error":{"message":"nested"}}');
  });
});

describe("code exchange, Unified Login", () => {
  beforeEach(() => {
    vi.stubEnv("META_CONFIG_ID", "cfg");
    vi.stubEnv("META_GRAPH_API_VERSION", "v99.0");
  });

  it("GETs the token with the app credentials and has no user id", async () => {
    const calls = stubFetch(200, { access_token: "suat" });
    expect(await exchangeCodeForToken("c1", "https://a.test/cb")).toEqual({ accessToken: "suat", userId: "" });
    expect(calls).toEqual([
      [
        "https://graph.facebook.com/v99.0/oauth/access_token?client_id=app1&client_secret=shh&redirect_uri=https%3A%2F%2Fa.test%2Fcb&code=c1",
        undefined,
      ],
    ]);
  });

  it("fails on an error status or a body without a token", async () => {
    stubFetch(400, { error: { message: "bad code" } });
    await expect(exchangeCodeForToken("c", "r")).rejects.toThrow("Token exchange failed: bad code");
    stubFetch(200, { nope: 1 });
    await expect(exchangeCodeForToken("c", "r")).rejects.toThrow('Token exchange failed: {"nope":1}');
  });
});

describe("token encryption", () => {
  it("stores base64 of iv, tag, then ciphertext, under AES-256-GCM", () => {
    const raw = Buffer.from(encryptToken("secret-token"), "base64");
    expect(raw).toHaveLength(16 + 16 + "secret-token".length);
    expect(encryptToken("secret-token")).not.toBe(encryptToken("secret-token"));
  });

  it("reads a token written in that layout", () => {
    const iv = Buffer.alloc(16, 7);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(KEY, "hex"), iv);
    const ct = Buffer.concat([cipher.update("hello", "utf8"), cipher.final()]);
    const stored = Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
    expect(decryptToken(stored)).toBe("hello");
  });

  it("refuses a tampered token and a bad key", () => {
    const raw = Buffer.from(encryptToken("abc"), "base64");
    raw[raw.length - 1] ^= 1;
    expect(() => decryptToken(raw.toString("base64"))).toThrow();
    vi.stubEnv("ENCRYPTION_KEY", "short");
    expect(() => encryptToken("x")).toThrow("ENCRYPTION_KEY must be a 32-byte hex string");
  });
});

describe("fixes in the rewrite", () => {
  it("refuses a state with anything after the signature", () => {
    expect(verifyOAuthState(`${createOAuthState("ws_1")}.extra`)).toBeNull();
  });

  it("reports a non-JSON error page instead of a parse error", async () => {
    stubFetch(502, "<html>Bad gateway</html>");
    await expect(exchangeCodeForToken("c", "r")).rejects.toThrow("Token exchange failed: <html>Bad gateway</html>");
    stubFetch(500, "");
    await expect(exchangeCodeForToken("c", "r")).rejects.toThrow("Token exchange failed: HTTP 500");
  });

  it("fails an Instagram reply without a token instead of returning none", async () => {
    stubFetch(200, { user_id: 1 });
    await expect(exchangeCodeForToken("c", "r")).rejects.toThrow('Token exchange failed: {"user_id":1}');
  });
});
