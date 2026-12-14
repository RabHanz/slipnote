import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  workspace: vi.fn(),
  contextFromKey: vi.fn(),
  runCapability: vi.fn(),
  capabilities: vi.fn(),
  redisEval: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ getBaseUrl: () => "https://slipnote.test" }));
vi.mock("@/lib/queue/client", () => ({ getRedisConnection: () => ({ eval: m.redisEval }) }));
vi.mock("@/lib/workspace-access", () => ({ getCurrentWorkspaceContext: m.workspace }));
vi.mock("@/lib/capabilities/keys", async (real) => ({ ...(await real<object>()), contextFromKey: m.contextFromKey }));
vi.mock("@/lib/capabilities/registry", () => ({ capabilities: m.capabilities }));
vi.mock("@/lib/capabilities/run", () => ({ runCapability: m.runCapability }));

import { CapabilityError } from "@/lib/capabilities/core";
import {
  agentContext,
  errorResponse,
  findRoute,
  handleV1,
  matchPath,
  sessionRoute,
  toResponse,
} from "@/lib/capabilities/http";

const cap = (name: string, method: string, path: string) => ({ name, rest: { method, path } });
const agent = { workspaceId: "ws_1", actor: { kind: "agent", keyId: "key_1" } };

async function read(res: Response) {
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: Object.fromEntries(res.headers), body };
}

function request(url: string, init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {}) {
  return new NextRequest(`https://slipnote.test${url}`, init);
}

let errorLog: ReturnType<typeof vi.spyOn>;
let infoLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.workspace.mockResolvedValue({ workspaceId: "ws_1", userId: "u_1", role: "OWNER" });
  m.contextFromKey.mockResolvedValue(agent);
  m.runCapability.mockResolvedValue({ kind: "json", status: 200, body: { ok: true } });
  m.redisEval.mockResolvedValue([1, 60]);
  m.capabilities.mockReturnValue([
    cap("automations.get", "GET", "/automations/{id}"),
    cap("automations.deleted", "GET", "/automations/deleted"),
    cap("automations.create", "POST", "/automations"),
    cap("links.get", "GET", "/automations/{id}/links/{linkId}"),
  ]);
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  infoLog = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  errorLog.mockRestore();
  infoLog.mockRestore();
});

describe("toResponse", () => {
  it("sends json with the handler's headers, and held or dry-run replies as plain json", async () => {
    expect(await read(toResponse({ kind: "json", status: 201, body: { a: 1 }, headers: { "X-A": "1" } }))).toEqual({
      status: 201,
      headers: { "content-type": "application/json", "x-a": "1" },
      body: { a: 1 },
    });
    expect(await read(toResponse({ kind: "held", status: 202, body: { held: true } }))).toEqual({
      status: 202,
      headers: { "content-type": "application/json" },
      body: { held: true },
    });
  });

  it("sends raw bodies with their type, as a download only when named", async () => {
    expect(await read(toResponse({ kind: "raw", status: 200, body: "a,b", contentType: "text/csv", filename: "leads.csv" }))).toEqual({
      status: 200,
      headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="leads.csv"' },
      body: "a,b",
    });
    expect((await read(toResponse({ kind: "raw", status: 200, body: "x", contentType: "text/plain" }))).headers).toEqual({
      "content-type": "text/plain",
    });
  });
});

describe("errorResponse", () => {
  it("sends a capability error's body and status, with Retry-After when rate limited", async () => {
    const res = await read(errorResponse(new CapabilityError("rate_limited", "Slow down", { retry_after: 7 })));
    expect(res).toMatchObject({ status: 429, headers: { "retry-after": "7" }, body: { success: false, error: "Slow down", code: "rate_limited", retry_after: 7 } });
    expect((await read(errorResponse(new CapabilityError("rate_limited", "x", { retry_after: "7" })))).headers).not.toHaveProperty("retry-after");
    expect((await read(errorResponse(new CapabilityError("not_found", "Gone")))).headers).toEqual({ "content-type": "application/json" });
  });

  it("points an unauthorized caller at the OAuth metadata", async () => {
    const res = await read(errorResponse(new CapabilityError("unauthorized", "Who?")));
    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toBe('Bearer resource_metadata="https://slipnote.test/.well-known/oauth-protected-resource"');
  });

  it("hides anything else behind a logged 500", async () => {
    const boom = new Error("db exploded");
    const res = await read(errorResponse(boom));
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ success: false, error: "Something failed on our side.", code: "internal" });
    expect(errorLog).toHaveBeenCalledWith("[capabilities] unexpected error:", boom);
  });
});

describe("sessionRoute", () => {
  it("refuses with no signed-in workspace", async () => {
    m.workspace.mockResolvedValue(null);
    const res = await read(await sessionRoute("x")(request("/api/x")));
    expect(res.status).toBe(401);
    expect(m.runCapability).not.toHaveBeenCalled();
  });

  it("runs as the person, merging query, then body, then route params, and lifting the meta fields out", async () => {
    const res = await sessionRoute("automations.update")(
      request("/api/automations/a1?id=query&q=1&dry_run=false", {
        method: "PATCH",
        headers: { "content-type": "application/json", "idempotency-key": "idem_h" },
        body: JSON.stringify({ q: 2, name: "N", reason: "because", dry_run: "true", idempotency_key: "idem_b" }),
      }),
      { params: Promise.resolve({ id: "a1" }) }
    );
    expect(res.status).toBe(200);
    expect(m.runCapability).toHaveBeenCalledWith(
      "automations.update",
      { workspaceId: "ws_1", userId: "u_1", role: "OWNER", actor: { kind: "person" } },
      { id: "a1", q: 2, name: "N" },
      { reason: "because", dryRun: true, idempotencyKey: "idem_h" }
    );
  });

  it("reads meta from headers and the query, and empty or odd values as none", async () => {
    await sessionRoute("x")(request("/api/x?dry_run=true", { headers: { "x-slipnote-reason": "" } }));
    expect(m.runCapability.mock.calls[0].slice(2)).toEqual([{}, { reason: null, dryRun: true, idempotencyKey: null }]);
    await sessionRoute("x")(
      request("/api/x", { method: "POST", headers: { "x-slipnote-reason": "hdr" }, body: JSON.stringify({ reason: "body", dry_run: 1, idempotency_key: 5 }) })
    );
    expect(m.runCapability.mock.calls[1].slice(2)).toEqual([{}, { reason: "hdr", dryRun: false, idempotencyKey: null }]);
    await sessionRoute("x")(request("/api/x", { method: "POST", body: JSON.stringify({ reason: 3, dry_run: true }) }));
    expect(m.runCapability.mock.calls[2][3]).toEqual({ reason: null, dryRun: true, idempotencyKey: null });
  });

  it("reads bodies: none on GET, empty, form data, non-object JSON, bad JSON", async () => {
    const inputs = async (init: Parameters<typeof request>[1]) => {
      m.runCapability.mockClear();
      const res = await sessionRoute("x")(request("/api/x", init));
      return m.runCapability.mock.calls[0]?.[2] ?? (await read(res));
    };
    expect(await inputs({ method: "GET" })).toEqual({});
    expect(await inputs({ method: "POST", body: "   " })).toEqual({});
    expect(await inputs({ method: "POST", body: "[1,2]" })).toEqual({ body: [1, 2] });
    expect(await inputs({ method: "POST", body: "42" })).toEqual({ body: 42 });
    expect(await inputs({ method: "POST", body: "null" })).toEqual({ body: null });
    const form = new FormData();
    form.set("name", "Shop");
    expect(await inputs({ method: "POST", body: form })).toEqual({ name: "Shop" });
    expect(await inputs({ method: "POST", headers: { "content-type": "multipart/form-data; boundary=x" }, body: "garbage" })).toEqual({});
    expect(await inputs({ method: "POST", body: "{nope" })).toMatchObject({
      status: 400,
      body: { error: "The request body is not valid JSON.", code: "invalid_input" },
    });
  });

  it("turns a thrown error into its response", async () => {
    m.runCapability.mockRejectedValue(new CapabilityError("forbidden", "No"));
    expect((await read(await sessionRoute("x")(request("/api/x")))).status).toBe(403);
  });
});

describe("routing", () => {
  it("matches templates, decoding parameters", () => {
    expect(matchPath("/automations/{id}", ["automations", "a%20b"])).toEqual({ id: "a b" });
    expect(matchPath("/automations", ["automations"])).toEqual({});
    expect(matchPath("/automations/{id}", ["automations"])).toBeNull();
    expect(matchPath("/automations/{id}", ["broadcasts", "a"])).toBeNull();
    expect(matchPath("/a/{x}/b/{y}", ["a", "1", "b", "2"])).toEqual({ x: "1", y: "2" });
  });

  it("finds the route by method, literal paths before templated ones", () => {
    expect(findRoute("GET", ["automations", "deleted"])).toEqual({ cap: cap("automations.deleted", "GET", "/automations/deleted"), params: {} });
    expect(findRoute("GET", ["automations", "a1"])?.cap.name).toBe("automations.get");
    expect(findRoute("GET", ["automations", "a1", "links", "l1"])?.params).toEqual({ id: "a1", linkId: "l1" });
    expect(findRoute("POST", ["automations", "a1"])).toBeNull();
    expect(findRoute("DELETE", ["automations"])).toBeNull();
  });
});

describe("agents", () => {
  it("needs a bearer key, and counts calls only for agent keys", async () => {
    await expect(agentContext(new Request("https://x.test"))).rejects.toMatchObject({ code: "unauthorized", message: "Send 'Authorization: Bearer <API key>'." });
    const req = new Request("https://x.test", { headers: { authorization: "Bearer sk_1", "x-slipnote-client": "claude" } });
    expect(await agentContext(req)).toBe(agent);
    expect(m.contextFromKey).toHaveBeenCalledWith("sk_1", "claude");
    expect(m.redisEval).toHaveBeenCalledWith(expect.stringContaining("INCR"), 1, "rate:agent:key_1");
    await agentContext(req, "cursor");
    expect(m.contextFromKey).toHaveBeenLastCalledWith("sk_1", "cursor");
    m.redisEval.mockClear();
    m.contextFromKey.mockResolvedValue({ workspaceId: "ws_1", actor: { kind: "person" } });
    await agentContext(req);
    expect(m.redisEval).not.toHaveBeenCalled();
  });

  it("serves /api/v1 by route, refusing an unknown path before checking the key", async () => {
    const miss = await read(await handleV1(request("/api/v1/nope/x", { method: "GET" }), ["nope", "x"]));
    expect(miss).toMatchObject({ status: 404, body: { error: "No route GET /api/v1/nope/x. See /api/v1/openapi.json.", code: "not_found" } });
    expect(m.contextFromKey).not.toHaveBeenCalled();

    const res = await handleV1(
      request("/api/v1/automations/a1?id=q&limit=5", { headers: { authorization: "Bearer sk_1" } }),
      ["automations", "a1"]
    );
    expect(res.status).toBe(200);
    expect(m.runCapability).toHaveBeenCalledWith("automations.get", agent, { id: "a1", limit: "5" }, { reason: null, dryRun: false, idempotencyKey: null });

    const noKey = await read(await handleV1(request("/api/v1/automations"), ["automations"]));
    expect(noKey).toMatchObject({ status: 404 });
    const unauth = await read(await handleV1(request("/api/v1/automations/a1"), ["automations", "a1"]));
    expect(unauth.status).toBe(401);
  });
});
