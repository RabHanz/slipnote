import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => {
  class KnownError extends Error {
    constructor(public code: string) {
      super(code);
    }
  }
  return {
    KnownError,
    caps: [] as unknown[],
    workspaceHas: vi.fn(),
    notifyWorkspace: vi.fn(),
    agentAction: { create: vi.fn() },
    heldAction: { create: vi.fn() },
    idempotencyRecord: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
  };
});
vi.mock("@/app/generated/prisma/client", () => ({ Prisma: { PrismaClientKnownRequestError: m.KnownError } }));
vi.mock("@/lib/db/client", () => ({ prisma: { agentAction: m.agentAction, heldAction: m.heldAction, idempotencyRecord: m.idempotencyRecord } }));
vi.mock("@/lib/entitlements", () => ({ workspaceHas: m.workspaceHas }));
vi.mock("@/lib/notify", () => ({ notifyWorkspace: m.notifyWorkspace }));
vi.mock("@/lib/capabilities/registry", () => ({ getCapability: (name: string) => m.caps.find((c) => (c as { name: string }).name === name) }));

import { CapabilityError, entityById, json, type Capability, type CapabilityContext } from "@/lib/capabilities/core";
import { HOLD_TTL_MS, runCapability, validate } from "@/lib/capabilities/run";

const handler = vi.fn();
const preview = vi.fn();
function cap(over: Partial<Capability> = {}): Capability {
  return {
    name: "t.write",
    tool: "t_write",
    area: "T",
    title: "Rename thing",
    description: "",
    scope: "write",
    rest: { method: "POST", path: "/t" },
    input: z.object({ name: z.string().min(2), nested: z.object({ n: z.number() }).optional() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    handler,
    entity: entityById("thing"),
    ...over,
  } as Capability;
}
const base = { userId: "u1", workspaceId: "w1", workspace: {} as never, role: "OWNER" as const };
const agentCtx = (scopes = ["read", "write", "send"]): CapabilityContext =>
  ({ ...base, actor: { kind: "agent", keyId: "k1", agent: "Claude", client: "Claude Code", scopes } }) as CapabilityContext;
const person = { ...base, actor: { kind: "person" } } as CapabilityContext;

async function refusal(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof CapabilityError) return { code: e.code, message: e.message, details: e.details, status: e.status };
    throw e;
  }
  throw new Error("expected a refusal");
}

beforeEach(() => {
  for (const fn of [m.workspaceHas, m.notifyWorkspace, m.agentAction.create, m.heldAction.create, ...Object.values(m.idempotencyRecord), handler, preview]) fn.mockReset();
  m.caps.length = 0;
  m.caps.push(cap());
  handler.mockResolvedValue(json({ success: true, data: { id: "thing-9" } }, { status: 201 }));
  m.workspaceHas.mockResolvedValue(true);
  m.heldAction.create.mockImplementation(async ({ data }) => ({ id: "hold_1", ...data }));
  m.idempotencyRecord.create.mockResolvedValue({ id: "rec_1" });
  m.idempotencyRecord.delete.mockResolvedValue({});
  vi.useFakeTimers({ now: new Date("2026-12-14T08:00:00Z"), toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("validate", () => {
  it("names the first bad field and lists every issue", () => {
    const err = (() => {
      try {
        validate(cap(), { name: "a", nested: { n: "x" } });
      } catch (e) {
        return e as CapabilityError;
      }
    })()!;
    expect(err.code).toBe("invalid_input");
    expect(err.message).toMatch(/^name: /);
    expect(err.details).toEqual({ issues: [{ path: "name", message: expect.any(String) }, { path: "nested.n", message: expect.any(String) }] });
    expect(validate(cap({ input: z.object({}) }), undefined)).toEqual({});
    expect(() => validate(cap({ input: z.string() }), undefined)).toThrow(/^Invalid input/);
  });
});

describe("runCapability", () => {
  it("refuses an unknown capability", async () => {
    expect(await refusal(runCapability("nope", person, {}))).toMatchObject({ code: "not_found", message: "No capability named nope" });
  });

  it("refuses a key without the scope, naming what it has", async () => {
    expect(await refusal(runCapability("t.write", agentCtx([]), { name: "ok" }))).toEqual({
      code: "insufficient_scope",
      message: "This needs the 'write' scope; this key has none.",
      details: { required_scope: "write" },
      status: 403,
    });
    expect((await refusal(runCapability("t.write", agentCtx(["read", "send"]), { name: "ok" }))).message).toBe(
      "This needs the 'write' scope; this key has read, send."
    );
  });

  it("checks the plan before the input, for people too", async () => {
    m.caps[0] = cap({ feature: "integrations" } as Partial<Capability>);
    m.workspaceHas.mockResolvedValue(false);
    expect(await refusal(runCapability("t.write", person, { name: "x" }))).toMatchObject({
      code: "plan_required",
      message: "Your plan does not include this feature.",
      details: { feature: "integrations" },
    });
    expect(m.workspaceHas).toHaveBeenCalledWith("w1", "integrations");
  });

  it("trims the reason, caps it at 280, and lets a person write without one", async () => {
    await runCapability("t.write", agentCtx(), { name: "ok" }, { reason: `  ${"r".repeat(300)}  ` });
    expect(m.agentAction.create.mock.calls[0][0].data.reason).toBe("r".repeat(280));
    expect(await refusal(runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "   " }))).toMatchObject({ code: "reason_required" });
    expect(await runCapability("t.write", person, { name: "ok" })).toMatchObject({ status: 201 });
    expect(m.agentAction.create).toHaveBeenCalledTimes(1);
  });

  it("records an agent's write with the entity from the reply's data", async () => {
    await runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "tidy" });
    expect(m.agentAction.create).toHaveBeenCalledWith({
      data: { workspaceId: "w1", apiKeyId: "k1", agent: "Claude", client: "Claude Code", capability: "t.write", entityType: "thing", entityId: "thing-9", reason: "tidy", outcome: "ok" },
    });
  });

  it("does not record an agent's read, and ignores dry_run on reads", async () => {
    m.caps[0] = cap({ scope: "read" });
    expect(await runCapability("t.write", agentCtx(), { name: "ok" }, { dryRun: true })).toMatchObject({ kind: "json", status: 201 });
    expect(m.agentAction.create).not.toHaveBeenCalled();
  });

  it("previews a dry run with the capability's preview, or the input", async () => {
    expect(await runCapability("t.write", person, { name: "ok" }, { dryRun: true })).toEqual({
      kind: "dry_run",
      status: 200,
      body: { success: true, dry_run: true, data: { capability: "t_write", input: { name: "ok" }, preview: { name: "ok" }, would_hold: false } },
    });
    m.caps[0] = cap({ hold: true, preview } as Partial<Capability>);
    preview.mockResolvedValue({ action: "rename" });
    const res = await runCapability("t.write", agentCtx(), { name: "ok" }, { dryRun: true, reason: "why" });
    expect(res.body).toMatchObject({ data: { preview: { action: "rename" }, would_hold: true } });
    expect(m.agentAction.create.mock.calls[0][0].data).toMatchObject({ outcome: "dry_run", entityType: null, entityId: null, reason: "why" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("holds an agent's held action: stores it for a day, tells the workspace, and runs nothing", async () => {
    m.caps[0] = cap({ hold: true, preview } as Partial<Capability>);
    preview.mockResolvedValue(undefined);
    const res = await runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "clean up" });
    expect(m.heldAction.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "w1", apiKeyId: "k1", agent: "Claude", client: "Claude Code", capability: "t.write",
        input: { name: "ok" }, preview: null, reason: "clean up", expiresAt: new Date(Date.now() + HOLD_TTL_MS),
      },
    });
    expect(HOLD_TTL_MS).toBe(86_400_000);
    expect(m.notifyWorkspace).toHaveBeenCalledWith("w1", "holds", {
      title: "Claude needs you",
      body: "Rename thing: clean up. Nothing happens until you confirm.",
      url: "/settings/agents?hold=hold_1",
      tag: "hold-hold_1",
    });
    expect(res).toEqual({
      kind: "held",
      status: 202,
      body: {
        success: true,
        held: true,
        data: {
          hold_id: "hold_1",
          capability: "t_write",
          preview: undefined,
          expires_at: "2026-12-15T08:00:00.000Z",
          next_step: 'Nothing has happened yet. Show the preview, then call confirm_hold with hold_id "hold_1" to run it, or cancel_hold to drop it.',
        },
      },
    });
    expect(m.agentAction.create.mock.calls[0][0].data.outcome).toBe("held");
    expect(handler).not.toHaveBeenCalled();

    expect(await runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "x", fromHold: "hold_1" })).toMatchObject({ status: 201 });
    expect(await runCapability("t.write", person, { name: "ok" })).toMatchObject({ status: 201 });
  });

  it("keys a write once: stores the reply, replays it, refuses a reused or running key", async () => {
    await runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "  idem  " });
    expect(m.idempotencyRecord.create).toHaveBeenCalledWith({ data: { workspaceId: "w1", key: "idem", capability: "t.write" } });
    expect(m.idempotencyRecord.update).toHaveBeenCalledWith({
      where: { id: "rec_1" },
      data: { status: "done", httpStatus: 201, response: { success: true, data: { id: "thing-9" } } },
    });

    m.idempotencyRecord.create.mockRejectedValue(new m.KnownError("P2002"));
    m.idempotencyRecord.findUnique.mockResolvedValue({ capability: "t.write", status: "done", httpStatus: 201, response: { success: true, data: 1 } });
    expect(await runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "idem" })).toEqual({
      kind: "json",
      status: 201,
      body: { success: true, data: 1, replayed: true },
    });
    expect(m.idempotencyRecord.findUnique).toHaveBeenCalledWith({ where: { workspaceId_key: { workspaceId: "w1", key: "idem" } } });
    m.idempotencyRecord.findUnique.mockResolvedValue({ capability: "t.write", status: "done", httpStatus: null, response: {} });
    expect((await runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "idem" })).status).toBe(200);
    m.idempotencyRecord.findUnique.mockResolvedValue({ capability: "t.write", status: "running" });
    expect((await refusal(runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "idem" }))).code).toBe("in_progress");
    m.idempotencyRecord.findUnique.mockResolvedValue({ capability: "other", status: "done" });
    expect((await refusal(runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "idem" }))).code).toBe("conflict");
    m.idempotencyRecord.findUnique.mockResolvedValue(null);
    expect((await refusal(runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "idem" }))).code).toBe("conflict");
    expect(handler).toHaveBeenCalledTimes(1);

    m.idempotencyRecord.create.mockRejectedValue(new Error("db down"));
    await expect(runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "idem" })).rejects.toThrow("db down");
    m.idempotencyRecord.create.mockRejectedValue(new m.KnownError("P2003"));
    await expect(runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "idem" })).rejects.toThrow("P2003");
  });

  it("ignores a key on reads and a blank key, and stores a raw reply as raw", async () => {
    m.caps[0] = cap({ scope: "read" });
    await runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "idem" });
    m.caps[0] = cap();
    await runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "  " });
    expect(m.idempotencyRecord.create).not.toHaveBeenCalled();
    handler.mockResolvedValue({ kind: "raw", status: 200, body: "a,b", contentType: "text/csv" });
    await runCapability("t.write", person, { name: "ok" }, { idempotencyKey: "k" });
    expect(m.idempotencyRecord.update.mock.calls[0][0].data.response).toEqual({ raw: true });
  });

  it("needs an agent's key for a side effect, unless it runs from a hold", async () => {
    m.caps[0] = cap({ scope: "send", sideEffect: true } as Partial<Capability>);
    expect(await refusal(runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "r" }))).toMatchObject({
      code: "idempotency_key_required",
      message: "This sends something; pass an idempotency_key.",
    });
    expect(await runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "r", fromHold: "h" })).toMatchObject({ status: 201 });
    expect(await runCapability("t.write", person, { name: "ok" })).toMatchObject({ status: 201 });
  });

  it("turns a handler's error reply into its typed error, frees the key and records the refusal", async () => {
    handler.mockResolvedValue(json({ success: false, code: "window_closed", error: "closed", hint: 1 }, { status: 409 }));
    expect(await refusal(runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "r", idempotencyKey: "k" }))).toEqual({
      code: "window_closed",
      message: "closed",
      details: { hint: 1 },
      status: 409,
    });
    expect(m.idempotencyRecord.delete).toHaveBeenCalledWith({ where: { id: "rec_1" } });
    expect(m.agentAction.create.mock.calls[0][0].data).toMatchObject({ outcome: "refused", entityId: null });
    expect(m.idempotencyRecord.update).not.toHaveBeenCalled();
  });

  it("lets a thrown error through, even when freeing the key or recording fails", async () => {
    handler.mockRejectedValue(new Error("boom"));
    m.idempotencyRecord.delete.mockRejectedValue(new Error("gone"));
    await expect(runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "r", idempotencyKey: "k" })).rejects.toThrow("boom");
    expect(m.agentAction.create).not.toHaveBeenCalled();
    handler.mockRejectedValue(new CapabilityError("forbidden", "no"));
    m.agentAction.create.mockRejectedValue(new Error("log down"));
    expect((await refusal(runCapability("t.write", agentCtx(), { name: "ok" }, { reason: "r" }))).code).toBe("forbidden");
  });
});
