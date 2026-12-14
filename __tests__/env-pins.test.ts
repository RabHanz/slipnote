import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getBaseUrl,
  getEncryptionKeyHex,
  getMetaConfigId,
  getMetaGraphApiVersion,
  getMissingInstagramOAuthEnv,
  isUnifiedLogin,
  requireEnv,
} from "../lib/env";

const KEY = "ab".repeat(32);

afterEach(() => vi.unstubAllEnvs());

const unset = (...names: string[]) => names.forEach((n) => vi.stubEnv(n, undefined as unknown as string));

describe("env pins", () => {
  it("names a missing or empty variable", () => {
    unset("SOME_VAR");
    expect(() => requireEnv("SOME_VAR")).toThrow("SOME_VAR environment variable is required");
    vi.stubEnv("SOME_VAR", "");
    expect(() => requireEnv("SOME_VAR")).toThrow("SOME_VAR environment variable is required");
    vi.stubEnv("SOME_VAR", "x");
    expect(requireEnv("SOME_VAR")).toBe("x");
  });

  it("checks the encryption key is 64 hex characters, either case", () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY.toUpperCase());
    expect(getEncryptionKeyHex()).toBe(KEY.toUpperCase());
    for (const bad of [KEY.slice(1), `${KEY}0`, `${KEY.slice(1)}g`]) {
      vi.stubEnv("ENCRYPTION_KEY", bad);
      expect(() => getEncryptionKeyHex()).toThrow("ENCRYPTION_KEY must be a 32-byte hex string");
    }
  });

  it("uses NEXTAUTH_URL as the base, else localhost", () => {
    vi.stubEnv("NEXTAUTH_URL", "https://app.test");
    expect(getBaseUrl()).toBe("https://app.test");
    vi.stubEnv("NEXTAUTH_URL", "https://app.test//");
    expect(getBaseUrl()).toBe("https://app.test");
    unset("NEXTAUTH_URL");
    expect(getBaseUrl()).toBe("http://localhost:3000");
  });

  it("lists what the Instagram connect needs, in order, and a malformed key", () => {
    unset("INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET", "ENCRYPTION_KEY", "NEXTAUTH_SECRET");
    expect(getMissingInstagramOAuthEnv()).toEqual(["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET", "ENCRYPTION_KEY", "NEXTAUTH_SECRET"]);
    vi.stubEnv("INSTAGRAM_APP_ID", "a");
    vi.stubEnv("INSTAGRAM_APP_SECRET", "b");
    vi.stubEnv("NEXTAUTH_SECRET", "c");
    vi.stubEnv("ENCRYPTION_KEY", "short");
    expect(getMissingInstagramOAuthEnv()).toEqual(["ENCRYPTION_KEY"]);
    vi.stubEnv("ENCRYPTION_KEY", KEY);
    expect(getMissingInstagramOAuthEnv()).toEqual([]);
  });

  it("switches to Unified Login only with a non-empty config id", () => {
    unset("META_CONFIG_ID");
    expect([getMetaConfigId(), isUnifiedLogin()]).toEqual([null, false]);
    vi.stubEnv("META_CONFIG_ID", "");
    expect([getMetaConfigId(), isUnifiedLogin()]).toEqual([null, false]);
    vi.stubEnv("META_CONFIG_ID", "cfg");
    expect([getMetaConfigId(), isUnifiedLogin()]).toEqual(["cfg", true]);
  });

  it("defaults the Graph API version, also when it is set empty", () => {
    unset("META_GRAPH_API_VERSION");
    expect(getMetaGraphApiVersion()).toBe("v25.0");
    vi.stubEnv("META_GRAPH_API_VERSION", "v30.0");
    expect(getMetaGraphApiVersion()).toBe("v30.0");
    vi.stubEnv("META_GRAPH_API_VERSION", "");
    expect(getMetaGraphApiVersion()).toBe("v25.0");
  });
});
