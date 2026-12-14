import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ registerClient: vi.fn(), exchangeCode: vi.fn() }));
vi.mock("@/lib/capabilities/oauth", () => m);

import * as register from "../app/api/oauth/register/route";
import * as token from "../app/api/oauth/token/route";

function post(path: string, body: string, type = "application/json") {
  return new Request(`https://slipnote.test${path}`, { method: "POST", headers: { "content-type": type }, body }) as never;
}
async function read(res: Response) {
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}

beforeEach(() => {
  m.registerClient.mockReset();
  m.exchangeCode.mockReset();
});

describe("POST /api/oauth/register", () => {
  it("is dynamic", () => expect(register.dynamic).toBe("force-dynamic"));

  it("registers the client from the JSON body and answers 201", async () => {
    m.registerClient.mockResolvedValue({ client_id: "c1" });
    expect(await read(await register.POST(post("/api/oauth/register", '{"client_name":"Claude","redirect_uris":["https://x"]}')))).toEqual({
      status: 201,
      cache: null,
      body: { client_id: "c1" },
    });
    expect(m.registerClient).toHaveBeenCalledWith({ client_name: "Claude", redirect_uris: ["https://x"] });
  });

  it("passes an unreadable body as empty and answers 400 for a refusal", async () => {
    m.registerClient.mockResolvedValue({ error: "invalid_redirect_uri" });
    expect((await read(await register.POST(post("/api/oauth/register", "{nope")))).status).toBe(400);
    expect(m.registerClient).toHaveBeenCalledWith({});
  });

  it("reads a JSON body that isn't an object as empty, instead of failing with a 500", async () => {
    m.registerClient.mockImplementation(async (body: { redirect_uris?: unknown }) => (body.redirect_uris ? { client_id: "c1" } : { error: "invalid_redirect_uri" }));
    for (const body of ["null", "42", '"text"']) {
      expect((await read(await register.POST(post("/api/oauth/register", body)))).status).toBe(400);
    }
    expect(m.registerClient.mock.calls).toEqual([[{}], [{}], [{}]]);
  });
});

describe("POST /api/oauth/token", () => {
  const formOf = () => Object.fromEntries(m.exchangeCode.mock.calls.at(-1)![0] as URLSearchParams);

  it("is dynamic", () => expect(token.dynamic).toBe("force-dynamic"));

  it("exchanges a form-encoded code, never cached", async () => {
    m.exchangeCode.mockResolvedValue({ access_token: "t", token_type: "Bearer" });
    const res = await read(await token.POST(post("/api/oauth/token", "grant_type=authorization_code&code=abc&code_verifier=v", "application/x-www-form-urlencoded")));
    expect(res).toEqual({ status: 200, cache: "no-store", body: { access_token: "t", token_type: "Bearer" } });
    expect(formOf()).toEqual({ grant_type: "authorization_code", code: "abc", code_verifier: "v" });
  });

  it("reads a JSON body as form fields, every value as text", async () => {
    m.exchangeCode.mockResolvedValue({ access_token: "t" });
    await token.POST(post("/api/oauth/token", '{"grant_type":"authorization_code","code":123,"flag":true}', "application/json; charset=utf-8"));
    expect(formOf()).toEqual({ grant_type: "authorization_code", code: "123", flag: "true" });
  });

  it("reads bad JSON or no type as what it can, and answers a refusal with 400, never cached", async () => {
    m.exchangeCode.mockResolvedValue({ error: "unsupported_grant_type" });
    expect(await read(await token.POST(post("/api/oauth/token", "{nope")))).toEqual({ status: 400, cache: "no-store", body: { error: "unsupported_grant_type" } });
    expect(formOf()).toEqual({});
    await token.POST(new Request("https://slipnote.test/api/oauth/token", { method: "POST", body: "code=x" }) as never);
    expect(formOf()).toEqual({ code: "x" });
  });

  it("reads a JSON body that isn't an object as no fields, instead of failing with a 500", async () => {
    m.exchangeCode.mockResolvedValue({ error: "unsupported_grant_type" });
    for (const body of ["null", "7"]) {
      expect((await read(await token.POST(post("/api/oauth/token", body)))).status).toBe(400);
      expect(formOf()).toEqual({});
    }
  });
});
