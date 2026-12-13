import { describe, it, expect, vi, afterEach } from "vitest";
import { callSmartModel, resolveProvider } from "../lib/smart/llm";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const BRIDGE = "http://172.22.0.1:8787/";
const FAKE = "fake-test-value";

describe("Claude Sonnet through the subscription bridge", () => {
  it("is chosen first when the bridge is configured", () => {
    expect(resolveProvider(null)).toBe("gemini");
    vi.stubEnv("CLAUDE_BRIDGE_URL", BRIDGE);
    vi.stubEnv("CLAUDE_BRIDGE_TOKEN", FAKE);
    expect(resolveProvider(null)).toBe("claude-cli");
  });

  it("answers through the bridge, and falls back to Gemini when it fails", async () => {
    vi.stubEnv("CLAUDE_BRIDGE_URL", BRIDGE);
    vi.stubEnv("CLAUDE_BRIDGE_TOKEN", FAKE);
    vi.stubEnv("GEMINI_API_KEY", "g");
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ text: '{"reply":"hi"}' }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const opts = { provider: "claude-cli" as const, system: "s", user: "u", schema: {} };
    expect(await callSmartModel(opts)).toBe('{"reply":"hi"}');
    expect(fetchMock.mock.calls[0][0]).toBe("http://172.22.0.1:8787/complete");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${FAKE}`);

    fetchMock
      .mockResolvedValueOnce(new Response("{}", { status: 502 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"reply":"from gemini"}' }] } }] }), { status: 200 })
      );
    expect(await callSmartModel(opts)).toBe('{"reply":"from gemini"}');
    expect(String(fetchMock.mock.calls[2][0])).toContain("generativelanguage.googleapis.com");
  });
});
