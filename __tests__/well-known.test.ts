import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/capabilities/oauth", () => ({
  protectedResourceMetadata: () => ({ resource: "R" }),
  authorizationServerMetadata: () => ({ issuer: "I" }),
}));

import { GET, dynamic } from "../app/api/oauth/well-known/[...path]/route";

async function wellKnown(...path: string[]) {
  const res = await GET(new Request("https://slipnote.test/.well-known/" + path.join("/")) as Parameters<typeof GET>[0], {
    params: Promise.resolve({ path }),
  });
  return { status: res.status, cors: res.headers.get("access-control-allow-origin"), type: res.headers.get("content-type"), body: await res.json() };
}

afterEach(() => vi.unstubAllEnvs());

describe("the .well-known route", () => {
  it("is never cached at build", () => expect(dynamic).toBe("force-dynamic"));

  it("serves the OAuth metadata to any origin, whatever follows the name", async () => {
    expect(await wellKnown("oauth-protected-resource")).toEqual({ status: 200, cors: "*", type: "application/json", body: { resource: "R" } });
    expect((await wellKnown("oauth-protected-resource", "mcp")).body).toEqual({ resource: "R" });
    expect((await wellKnown("oauth-authorization-server")).body).toEqual({ issuer: "I" });
    expect((await wellKnown("openid-configuration")).body).toEqual({ issuer: "I" });
  });

  it("answers 404 without CORS for anything else, and for app links not yet configured", async () => {
    vi.stubEnv("ANDROID_CERT_SHA256", " , ");
    vi.stubEnv("APPLE_TEAM_ID", "");
    for (const name of ["nope", "assetlinks.json", "apple-app-site-association"]) {
      expect(await wellKnown(name)).toEqual({ status: 404, cors: null, type: "application/json", body: { error: "not_found" } });
    }
  });

  it("serves Android app links for every configured fingerprint", async () => {
    vi.stubEnv("ANDROID_CERT_SHA256", "AA:BB, CC:DD ,");
    expect(await wellKnown("assetlinks.json")).toEqual({
      status: 200,
      cors: "*",
      type: "application/json",
      body: [
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: { namespace: "android_app", package_name: "app.slipnote", sha256_cert_fingerprints: ["AA:BB", "CC:DD"] },
        },
      ],
    });
  });

  it("serves iOS universal links for the agents and share pages", async () => {
    vi.stubEnv("APPLE_TEAM_ID", "TEAM1");
    expect((await wellKnown("apple-app-site-association")).body).toEqual({
      applinks: { details: [{ appIDs: ["TEAM1.app.slipnote"], components: [{ "/": "/settings/agents*" }, { "/": "/share*" }] }] },
    });
  });
});
