import { afterEach, describe, expect, it, vi } from "vitest";
import { exchangeCodeForToken, getAuthorizationUrl } from "../lib/meta/oauth";
import { getAssignedInstagramAccounts, getUserInfo, getUserMedia } from "../lib/meta/client";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubFetch(body: unknown) {
  const fetchMock = vi.fn(async (_url: string | URL) => new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Unified Login mode (META_CONFIG_ID set)", () => {
  it("sends the login to facebook.com with the config id and no scope", () => {
    vi.stubEnv("META_CONFIG_ID", "cfg123");
    vi.stubEnv("INSTAGRAM_APP_ID", "app456");
    const url = new URL(getAuthorizationUrl("https://x.test/api/instagram/callback", "st"));
    expect(url.hostname).toBe("www.facebook.com");
    expect(url.pathname).toMatch(/\/dialog\/oauth$/);
    expect(url.searchParams.get("config_id")).toBe("cfg123");
    expect(url.searchParams.get("client_id")).toBe("app456");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBeNull();
  });

  it("exchanges the code on graph.facebook.com", async () => {
    vi.stubEnv("META_CONFIG_ID", "cfg123");
    vi.stubEnv("INSTAGRAM_APP_ID", "app456");
    vi.stubEnv("INSTAGRAM_APP_SECRET", "secret");
    const fetchMock = stubFetch({ access_token: "suat" });
    const result = await exchangeCodeForToken("code1", "https://x.test/cb");
    expect(result.accessToken).toBe("suat");
    const called = new URL(String(fetchMock.mock.calls[0][0]));
    expect(called.hostname).toBe("graph.facebook.com");
    expect(called.pathname).toMatch(/\/oauth\/access_token$/);
  });

  it("reads accounts by id on graph.facebook.com, never /me", async () => {
    vi.stubEnv("META_CONFIG_ID", "cfg123");
    const fetchMock = stubFetch({ id: "1784", username: "acct" });
    const info = await getUserInfo("t", "1784");
    expect(info.user_id).toBe("1784");
    await getUserMedia("t", 5, "1784");
    for (const [arg] of fetchMock.mock.calls) {
      const u = new URL(String(arg));
      expect(u.hostname).toBe("graph.facebook.com");
      expect(u.pathname).not.toMatch(/\/me(\/|$)/);
    }
  });

  it("lists every shared Instagram account", async () => {
    stubFetch({ data: [{ id: "1" }, { id: "2" }] });
    expect(await getAssignedInstagramAccounts("t")).toEqual(["1", "2"]);
  });
});

describe("Instagram Login mode (META_CONFIG_ID unset)", () => {
  it("keeps the instagram.com login and graph.instagram.com host", async () => {
    vi.stubEnv("INSTAGRAM_APP_ID", "app456");
    const url = new URL(getAuthorizationUrl("https://x.test/cb", "st"));
    expect(url.hostname).toBe("www.instagram.com");
    const fetchMock = stubFetch({ id: "a", user_id: "b", username: "u" });
    await getUserInfo("t");
    expect(new URL(String(fetchMock.mock.calls[0][0])).hostname).toBe("graph.instagram.com");
  });
});
