import { describe, it, expect, vi, afterEach } from "vitest";
import { callSmartModel, readMedia, resolveProvider } from "../lib/smart/llm";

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

  it("moves to another Gemini model when the chosen one is overloaded, and tells what was used", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("SMART_REPLY_GEMINI_MODEL", "gemini-3.6-flash");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 40, thoughtsTokenCount: 10 } }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);
    const onUsage = vi.fn();
    await callSmartModel({ provider: "gemini", system: "s", user: "u", schema: {}, onUsage });
    expect(String(fetchMock.mock.calls[0][0])).toContain("gemini-3.6-flash");
    expect(String(fetchMock.mock.calls[1][0])).not.toContain("gemini-3.6-flash");
    expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: "gemini", inputTokens: 900, outputTokens: 50, estimated: false }));
  });

  it("gives a picture to the model as its bytes", async () => {
    vi.stubEnv("GEMINI_API_KEY", "g");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await readMedia({ system: "s", parts: [{ text: "The picture:" }, { mimeType: "image/png", bytes: Buffer.from("hi") }], schema: {} });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).contents[0].parts).toEqual([{ text: "The picture:" }, { inline_data: { mime_type: "image/png", data: "aGk=" } }]);
  });
});
