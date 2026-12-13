import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/queue/client", () => ({ getRedisConnection: () => ({ eval: vi.fn() }) }));
vi.mock("@/lib/workspace-access", () => ({ getCurrentWorkspaceContext: vi.fn() }));

const hosted = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/entitlements", () => ({ isHosted: () => hosted.value }));

import { assertPublicUrl, isBlockedAddress, postToPublicUrl } from "@/lib/net/public-url";
import { checkAgentRate } from "@/lib/capabilities/http";

afterEach(() => {
  hosted.value = true;
});

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.5",
    "192.168.1.1",
    "169.254.169.254",
    "100.89.213.113",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "not-an-ip",
  ])("refuses %s", (ip) => expect(isBlockedAddress(ip, false)).toBe(true));

  it.each(["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"])("allows %s", (ip) =>
    expect(isBlockedAddress(ip, false)).toBe(false)
  );

  it("lets a self-hosted install post to loopback only", () => {
    expect(isBlockedAddress("127.0.0.1", true)).toBe(false);
    expect(isBlockedAddress("10.0.0.1", true)).toBe(true);
  });
});

describe("assertPublicUrl", () => {
  it("refuses metadata, private literals and names that resolve locally", async () => {
    await expect(assertPublicUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow(/private or local/);
    await expect(assertPublicUrl("https://[::1]/hook")).rejects.toThrow(/private or local/);
    await expect(assertPublicUrl("https://localhost/hook")).rejects.toThrow(/private or local/);
    await expect(assertPublicUrl("ftp://example.com/x")).rejects.toThrow(/https/);
    await expect(assertPublicUrl("https://user:pw@example.com/x")).rejects.toThrow(/credentials/);
  });

  it("accepts a public literal address", async () => {
    await expect(assertPublicUrl("https://1.1.1.1/hook")).resolves.toBeInstanceOf(URL);
  });
});

describe("postToPublicUrl at delivery time", () => {
  async function server(status: number, headers: Record<string, string> = {}) {
    const hits: string[] = [];
    const s = http.createServer((req, res) => {
      hits.push(req.url ?? "");
      res.writeHead(status, headers).end();
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return { port: (s.address() as AddressInfo).port, hits, close: () => s.close() };
  }

  it("refuses a hostname that resolves to loopback on the hosted service (rebinding-safe lookup)", async () => {
    const s = await server(200);
    await expect(postToPublicUrl(`http://localhost:${s.port}/x`, {}, "{}")).rejects.toThrow(/private or local/);
    expect(s.hits).toHaveLength(0);
    s.close();
  });

  it("refuses a private literal without connecting", async () => {
    await expect(postToPublicUrl("http://10.0.0.1/x", {}, "{}")).rejects.toThrow(/private or local/);
  });

  it("never follows a redirect", async () => {
    hosted.value = false; // self-hosted may post to loopback, so this test can run a local server
    const s = await server(302, { Location: "http://169.254.169.254/" });
    await expect(postToPublicUrl(`http://localhost:${s.port}/x`, {}, "{}")).resolves.toEqual({ status: 302 });
    expect(s.hits).toEqual(["/x"]);
    s.close();
  });
});

describe("checkAgentRate", () => {
  it("passes under the cap and refuses over it with retry_after from Redis", async () => {
    const redis = { eval: vi.fn() };
    redis.eval.mockResolvedValueOnce([120, 40]);
    await expect(checkAgentRate("k1", redis as never)).resolves.toBeUndefined();
    redis.eval.mockResolvedValueOnce([121, 40]);
    await expect(checkAgentRate("k1", redis as never)).rejects.toMatchObject({ code: "rate_limited", details: { retry_after: 40 } });
    expect(redis.eval.mock.calls[0][2]).toBe("rate:agent:k1");
  });

  it("fails open when Redis is down", async () => {
    const redis = { eval: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")) };
    await expect(checkAgentRate("k1", redis as never)).resolves.toBeUndefined();
  });
});
