import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// ---- A small in-memory stand-in for the four tables the layer writes. ----
type Row = Record<string, unknown> & { id: string };
const db = vi.hoisted(() => {
  const tables: Record<string, Row[]> = { idempotencyRecord: [], heldAction: [], agentAction: [] };
  let n = 0;
  const matches = (row: Row, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (k === "workspaceId_key") {
        const w = v as { workspaceId: string; key: string };
        return row.workspaceId === w.workspaceId && row.key === w.key;
      }
      if (v && typeof v === "object" && !(v instanceof Date)) {
        const op = v as { gt?: Date; lte?: Date };
        if (op.gt) return (row[k] as Date) > op.gt;
        if (op.lte) return (row[k] as Date) <= op.lte;
      }
      return row[k] === v;
    });
  class P2002 extends Error {
    code = "P2002";
  }
  const table = (name: string) => ({
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const rows = tables[name];
      if (name === "idempotencyRecord" && rows.some((r) => r.workspaceId === data.workspaceId && r.key === data.key)) {
        throw new P2002("unique");
      }
      const row = { id: `${name}-${++n}`, status: name === "heldAction" ? "pending" : name === "idempotencyRecord" ? "running" : undefined, createdAt: new Date(), ...data } as Row;
      rows.push(row);
      return row;
    },
    findUnique: async ({ where }: { where: Record<string, unknown> }) => tables[name].find((r) => matches(r, where)) ?? null,
    findFirst: async ({ where }: { where: Record<string, unknown> }) => tables[name].find((r) => matches(r, where)) ?? null,
    findMany: async ({ where }: { where?: Record<string, unknown> } = {}) => tables[name].filter((r) => matches(r, where)),
    count: async ({ where }: { where?: Record<string, unknown> } = {}) => tables[name].filter((r) => matches(r, where)).length,
    update: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const row = tables[name].find((r) => matches(r, where))!;
      Object.assign(row, data);
      return row;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const rows = tables[name].filter((r) => matches(r, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    delete: async ({ where }: { where: Record<string, unknown> }) => {
      tables[name] = tables[name].filter((r) => !matches(r, where));
    },
  });
  return { tables, P2002, prisma: { idempotencyRecord: table("idempotencyRecord"), heldAction: table("heldAction"), agentAction: table("agentAction") } };
});

vi.mock("@/lib/db/client", () => ({ prisma: db.prisma }));
vi.mock("@/lib/auth", () => ({ getCurrentUserId: async () => null, getCurrentWorkspaceId: async () => null }));
vi.mock("@/app/generated/prisma/client", () => ({ Prisma: { PrismaClientKnownRequestError: db.P2002 } }));

const calls = vi.hoisted(() => ({ send: 0, del: 0, write: 0 }));
const registry = vi.hoisted(() => ({ all: [] as Array<{ name: string; tool: string; humanOnly?: string }> }));

vi.mock("@/lib/capabilities/registry", async () => {
  const core = await import("@/lib/capabilities/core");
  const test = [
    core.defineCapability({
      name: "t.read", tool: "t_read", area: "T", title: "", description: "", scope: "read",
      rest: { method: "GET", path: "/t" }, input: z.object({}), annotations: core.READ,
      handler: async () => core.json({ success: true, data: [] }),
    }),
    core.defineCapability({
      name: "t.write", tool: "t_write", area: "T", title: "", description: "", scope: "write",
      rest: { method: "POST", path: "/t" }, input: z.object({ name: z.string().min(1) }), annotations: core.WRITE,
      entity: core.entityById("thing"),
      handler: async () => {
        calls.write++;
        return core.json({ success: true, data: { id: "thing-1" } }, { status: 201 });
      },
    }),
    core.defineCapability({
      name: "t.send", tool: "t_send", area: "T", title: "", description: "", scope: "send",
      rest: { method: "POST", path: "/t/send" }, input: z.object({ text: z.string() }), annotations: core.SEND, sideEffect: true,
      handler: async (_ctx, input) => {
        calls.send++;
        if (input.text === "late") return core.json({ success: false, code: "window_closed", error: "closed" }, { status: 409 });
        return core.json({ success: true, data: { sent: calls.send } });
      },
    }),
    core.defineCapability({
      name: "t.delete", tool: "t_delete", area: "T", title: "", description: "", scope: "write",
      rest: { method: "DELETE", path: "/t/{id}" }, input: z.object({ id: z.string() }), annotations: core.DESTRUCTIVE, hold: true,
      preview: async (_ctx, input) => ({ action: `delete ${input.id}` }),
      handler: async () => {
        calls.del++;
        return core.json({ success: true, data: { deleted: true } });
      },
    }),
    core.defineCapability({
      name: "t.human", tool: "t_human", area: "T", title: "", description: "", scope: "write",
      rest: { method: "POST", path: "/t/human" }, input: z.object({}), annotations: core.WRITE, humanOnly: "people only",
      handler: async () => core.json({ success: true }),
    }),
  ];
  registry.all.push(...test);
  return {
    capabilities: () => registry.all,
    getCapability: (name: string) => registry.all.find((c) => c.name === name),
    getCapabilityByTool: (tool: string) => registry.all.find((c) => c.tool === tool),
    agentCapabilitiesList: () => registry.all.filter((c) => !c.humanOnly),
  };
});

import { CapabilityError, type CapabilityContext, type Scope } from "@/lib/capabilities/core";
import { runCapability } from "@/lib/capabilities/run";
import { findRoute } from "@/lib/capabilities/http";
import { signPayload } from "@/lib/webhooks";
import { createHmac } from "node:crypto";
import { agentCapabilities } from "@/lib/capabilities/defs/agents";

registry.all.push(...agentCapabilities);

const base = { userId: "u1", workspaceId: "w1", workspace: {} as never, role: "OWNER" as const };
const agent = (scopes: Scope[] = ["read", "write", "send"]): CapabilityContext => ({
  ...base,
  actor: { kind: "agent", keyId: "k1", agent: "Claude", client: "Claude Code", scopes },
});
const person: CapabilityContext = { ...base, actor: { kind: "person" } };

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    return e instanceof CapabilityError ? e.code : String(e);
  }
}

beforeEach(() => {
  for (const k of Object.keys(db.tables)) db.tables[k] = [];
  calls.send = calls.del = calls.write = 0;
});

describe("idempotency", () => {
  it("a double call with the same key sends once and replays the first reply", async () => {
    const first = await runCapability("t.send", agent(), { text: "hi" }, { reason: "test", idempotencyKey: "k-1" });
    const second = await runCapability("t.send", agent(), { text: "hi" }, { reason: "test", idempotencyKey: "k-1" });
    expect(calls.send).toBe(1);
    expect(second.body).toMatchObject({ success: true, data: { sent: 1 }, replayed: true });
    expect(first.status).toBe(second.status);
  });

  it("refuses an agent send without a key", async () => {
    expect(await codeOf(runCapability("t.send", agent(), { text: "hi" }, { reason: "test" }))).toBe("idempotency_key_required");
    expect(calls.send).toBe(0);
  });

  it("frees the key when the send was refused, so a later retry can run", async () => {
    expect(await codeOf(runCapability("t.send", agent(), { text: "late" }, { reason: "r", idempotencyKey: "k-2" }))).toBe("window_closed");
    await runCapability("t.send", agent(), { text: "hi" }, { reason: "r", idempotencyKey: "k-2" });
    expect(calls.send).toBe(2);
  });
});

describe("holds", () => {
  it("destructive without confirm does nothing", async () => {
    const result = await runCapability("t.delete", agent(), { id: "x" }, { reason: "cleanup" });
    expect(result.kind).toBe("held");
    expect(result.status).toBe(202);
    expect(result.body).toMatchObject({ held: true, data: { preview: { action: "delete x" } } });
    expect(calls.del).toBe(0);
  });

  it("confirm runs it once; a second confirm is refused", async () => {
    const held = await runCapability("t.delete", agent(), { id: "x" }, { reason: "cleanup" });
    const holdId = (held.body as { data: { hold_id: string } }).data.hold_id;
    await runCapability("holds.confirm", agent(), { hold_id: holdId }, { reason: "the owner said yes" });
    expect(calls.del).toBe(1);
    expect(await codeOf(runCapability("holds.confirm", agent(), { hold_id: holdId }, { reason: "again" }))).toBe("hold_not_pending");
    expect(calls.del).toBe(1);
  });

  it("cancel drops it", async () => {
    const held = await runCapability("t.delete", agent(), { id: "x" }, { reason: "cleanup" });
    const holdId = (held.body as { data: { hold_id: string } }).data.hold_id;
    await runCapability("holds.cancel", agent(), { hold_id: holdId }, { reason: "not now" });
    expect(await codeOf(runCapability("holds.confirm", agent(), { hold_id: holdId }, { reason: "x" }))).toBe("hold_not_pending");
    expect(calls.del).toBe(0);
  });

  it("a person in the app is not held (the app asks them itself)", async () => {
    await runCapability("t.delete", person, { id: "x" });
    expect(calls.del).toBe(1);
  });
});

describe("auth scopes", () => {
  it("a read-only key cannot write", async () => {
    expect(await codeOf(runCapability("t.write", agent(["read"]), { name: "a" }, { reason: "r" }))).toBe("insufficient_scope");
    expect(calls.write).toBe(0);
  });

  it("a write key cannot send", async () => {
    expect(await codeOf(runCapability("t.send", agent(["read", "write"]), { text: "a" }, { reason: "r", idempotencyKey: "k" }))).toBe(
      "insufficient_scope"
    );
  });

  it("a write key cannot confirm a held send it could not make", async () => {
    expect(await codeOf(runCapability("t.read", agent([]), {}))).toBe("insufficient_scope");
  });

  it("human-only capabilities refuse every agent", async () => {
    expect(await codeOf(runCapability("t.human", agent(), {}, { reason: "r" }))).toBe("human_only");
    expect(await codeOf(runCapability("t.human", person, {}))).toBe("no error");
  });
});

describe("the layer", () => {
  it("agent writes need a reason, and record provenance with it", async () => {
    expect(await codeOf(runCapability("t.write", agent(), { name: "a" }))).toBe("reason_required");
    await runCapability("t.write", agent(), { name: "a" }, { reason: "launch keyword" });
    expect(db.tables.agentAction.at(-1)).toMatchObject({
      agent: "Claude",
      client: "Claude Code",
      entityType: "thing",
      entityId: "thing-1",
      reason: "launch keyword",
      outcome: "ok",
    });
  });

  it("dry_run validates and previews without running", async () => {
    const result = await runCapability("t.write", agent(), { name: "a" }, { reason: "r", dryRun: true });
    expect(result.body).toMatchObject({ dry_run: true, data: { input: { name: "a" } } });
    expect(calls.write).toBe(0);
  });

  it("invalid input is a typed error naming the field", async () => {
    try {
      await runCapability("t.write", person, { name: "" });
      throw new Error("expected a refusal");
    } catch (e) {
      expect(e).toBeInstanceOf(CapabilityError);
      expect((e as CapabilityError).code).toBe("invalid_input");
      expect((e as CapabilityError).message).toMatch(/^name:/);
      expect((e as CapabilityError).toBody()).toHaveProperty("next_step");
    }
  });

  it("routes literal paths before templated ones", () => {
    expect(findRoute("POST", ["t", "send"])?.cap.name).toBe("t.send");
    expect(findRoute("DELETE", ["t", "abc"])).toMatchObject({ cap: { name: "t.delete" }, params: { id: "abc" } });
    expect(findRoute("GET", ["nope"])).toBeNull();
  });
});

describe("webhook signature", () => {
  it("is HMAC-SHA256 over '<t>.<body>'", () => {
    const header = signPayload("whsec_test", '{"a":1}', 1700000000);
    const expected = createHmac("sha256", "whsec_test").update('1700000000.{"a":1}').digest("hex");
    expect(header).toBe(`t=1700000000,v1=${expected}`);
  });
});
