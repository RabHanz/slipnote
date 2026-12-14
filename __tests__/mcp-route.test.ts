import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ clientFromSession: vi.fn(), handleRpc: vi.fn(), agentContext: vi.fn(), errorResponse: vi.fn() }));
vi.mock("@/lib/capabilities/mcp", () => ({ clientFromSession: m.clientFromSession, handleRpc: m.handleRpc }));
vi.mock("@/lib/capabilities/http", () => ({ agentContext: m.agentContext, errorResponse: m.errorResponse }));

import { CapabilityError } from "@/lib/capabilities/core";
import * as route from "../app/mcp/route";

function rpc(body: string, headers: Record<string, string> = {}) {
  return new Request("https://slipnote.test/mcp", { method: "POST", headers, body }) as never;
}
async function read(res: Response) {
  const text = await res.text();
  return { status: res.status, session: res.headers.get("mcp-session-id"), body: text ? JSON.parse(text) : null };
}

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.clientFromSession.mockReturnValue("claude-code");
  m.agentContext.mockResolvedValue({ workspaceId: "w1" });
  m.errorResponse.mockImplementation((e: CapabilityError) => Response.json({ code: e.code }, { status: e.status }));
});

describe("the MCP endpoint", () => {
  it("is dynamic", () => expect(route.dynamic).toBe("force-dynamic"));

  it("answers a body that isn't JSON with a JSON-RPC parse error", async () => {
    expect(await read(await route.POST(rpc("{nope")))).toEqual({
      status: 400,
      session: null,
      body: { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
    });
    expect(m.handleRpc).not.toHaveBeenCalled();
  });

  it("answers one message with one reply, and passes the session's client to the key check", async () => {
    m.handleRpc.mockImplementation(async (msg: { id: number }, getCtx: () => Promise<unknown>) => {
      await getCtx();
      return { reply: { jsonrpc: "2.0", id: msg.id, result: {} } };
    });
    const res = await read(await route.POST(rpc('{"jsonrpc":"2.0","id":1,"method":"tools/list"}', { "mcp-session-id": "sess" })));
    expect(res).toEqual({ status: 200, session: null, body: { jsonrpc: "2.0", id: 1, result: {} } });
    expect(m.clientFromSession).toHaveBeenCalledWith("sess");
    expect(m.agentContext).toHaveBeenCalledWith(expect.any(Request), "claude-code");
  });

  it("answers a batch with an array, in order, checking the key once, with the first session id given", async () => {
    m.handleRpc.mockImplementation(async (msg: { id?: number }, getCtx: () => Promise<unknown>) => {
      await getCtx();
      await getCtx();
      if (msg.id === undefined) return null;
      return { reply: { id: msg.id }, sessionId: msg.id === 2 ? "s-2" : msg.id === 3 ? "s-3" : undefined };
    });
    const res = await read(await route.POST(rpc('[{"id":1},{"method":"notifications/initialized"},{"id":2},{"id":3}]')));
    expect(res).toEqual({ status: 200, session: "s-2", body: [{ id: 1 }, { id: 2 }, { id: 3 }] });
    expect(m.agentContext).toHaveBeenCalledTimes(1);
    expect(m.handleRpc.mock.calls.map((c) => c[0])).toEqual([{ id: 1 }, { method: "notifications/initialized" }, { id: 2 }, { id: 3 }]);
  });

  it("accepts notifications alone with an empty 202, never checking the key", async () => {
    m.handleRpc.mockResolvedValue(null);
    expect(await read(await route.POST(rpc('{"method":"notifications/initialized"}')))).toEqual({ status: 202, session: null, body: null });
    expect(await read(await route.POST(rpc("[]")))).toEqual({ status: 202, session: null, body: null });
    expect(m.agentContext).not.toHaveBeenCalled();
  });

  it("turns a key refusal into its HTTP error, so clients start signing in; other errors are thrown", async () => {
    m.handleRpc.mockRejectedValue(new CapabilityError("unauthorized", "Send a key"));
    expect(await read(await route.POST(rpc('{"id":1}')))).toEqual({ status: 401, session: null, body: { code: "unauthorized" } });
    m.handleRpc.mockRejectedValue(new Error("bug"));
    await expect(route.POST(rpc('{"id":1}'))).rejects.toThrow("bug");
  });

  it("has no event stream to GET, and ends sessions on DELETE", async () => {
    const get = await route.GET();
    expect([get.status, get.headers.get("allow"), await get.text()]).toEqual([405, "POST", ""]);
    const del = await route.DELETE();
    expect([del.status, await del.text()]).toEqual([200, ""]);
  });
});
