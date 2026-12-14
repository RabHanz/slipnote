import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => {
  const model = () => ({ findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() });
  return {
    prisma: { heldAction: model(), agentAction: model(), apiKey: model(), webhookEndpoint: model(), webhookDelivery: model() },
    isHosted: vi.fn(),
    mintKey: vi.fn(),
    assertPublicUrl: vi.fn(),
    deliver: vi.fn(),
    runCapability: vi.fn(),
  };
});
vi.mock("@/lib/db/client", () => ({ prisma: m.prisma }));
vi.mock("@/lib/workspace-access", () => ({ canManageWorkspace: (role: string) => role === "OWNER" || role === "ADMIN" }));
vi.mock("@/lib/entitlements", () => ({ isHosted: m.isHosted }));
vi.mock("@/lib/capabilities/keys", () => ({ mintKey: m.mintKey }));
vi.mock("@/lib/net/public-url", () => ({ assertPublicUrl: m.assertPublicUrl }));
vi.mock("@/lib/capabilities/run", () => ({ runCapability: m.runCapability }));
vi.mock("@/lib/capabilities/registry", () => ({ getCapability: (name: string) => (name === "known.cap" ? { title: "Known title" } : undefined) }));
vi.mock("@/lib/webhooks", async (real) => ({
  ...(await real<object>()),
  deliver: m.deliver,
  newWebhookSecret: () => "whsec_plain",
  encryptSecret: (s: string) => `enc(${s})`,
}));

import { CapabilityError, type CapabilityContext } from "@/lib/capabilities/core";
import { agentCapabilities } from "@/lib/capabilities/defs/agents";

const NOW = new Date("2026-12-14T08:00:00Z");
const owner = { userId: "u1", workspaceId: "w1", workspace: {} as never, role: "OWNER", actor: { kind: "person" } } as CapabilityContext;
const member = { ...owner, role: "MEMBER" } as CapabilityContext;

function capability(name: string) {
  const cap = agentCapabilities.find((c) => c.name === name);
  if (!cap) throw new Error(`no ${name}`);
  return cap;
}
/** Validate like the layer does, then run the handler. */
async function call(name: string, input: unknown, ctx = owner) {
  const cap = capability(name);
  return cap.handler(ctx, cap.input.parse(input) as never);
}
async function refusal(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof CapabilityError) return [e.code, e.message];
    throw e;
  }
  throw new Error("expected a refusal");
}

beforeEach(() => {
  for (const model of Object.values(m.prisma)) for (const fn of Object.values(model)) fn.mockReset();
  for (const fn of [m.isHosted, m.mintKey, m.assertPublicUrl, m.deliver, m.runCapability]) fn.mockReset();
  m.isHosted.mockReturnValue(true);
  m.assertPublicUrl.mockResolvedValue(undefined);
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("agent capability definitions", () => {
  it("keep every name, tool, description, scope, route, flag and input schema", () => {
    const shape = agentCapabilities.map((c) => ({
      name: c.name,
      tool: c.tool,
      area: c.area,
      title: c.title,
      description: c.description,
      scope: c.scope,
      rest: c.rest,
      annotations: c.annotations,
      humanOnly: c.humanOnly,
      feature: c.feature,
      hold: c.hold,
      entity: Boolean(c.entity),
      preview: Boolean(c.preview),
      sideEffect: c.sideEffect,
      input: z.toJSONSchema(c.input, { io: "input", unrepresentable: "any" }),
    }));
    expect(shape).toMatchSnapshot();
  });

  it("accept an https webhook URL anywhere, and plain http only to this machine when self-hosted", () => {
    const anEvent = (capability("webhooks.create").input as z.ZodObject).shape.events.element.options[0];
    const ok = (u: string) => capability("webhooks.create").input.safeParse({ url: u, events: [anEvent] }).success;
    expect(ok("https://hooks.example.com/x")).toBe(true);
    expect(ok("http://localhost:3000/x")).toBe(false);
    m.isHosted.mockReturnValue(false);
    expect(ok("http://localhost:3000/x")).toBe(true);
    expect(ok("http://127.0.0.1/x")).toBe(true);
    expect(ok("http://example.com/x")).toBe(false);
    expect(ok("ftp://localhost/x")).toBe(false);
    const bad = capability("webhooks.create").input.safeParse({ url: "http://example.com", events: [anEvent] });
    expect(bad.success ? null : bad.error.issues[0].message).toBe("Use an https:// URL");
  });
});

describe("holds", () => {
  it("lists after expiring stale ones, with each capability's title", async () => {
    m.prisma.heldAction.findMany.mockResolvedValue([{ id: "h1", capability: "known.cap" }, { id: "h2", capability: "gone.cap" }]);
    const res = await call("holds.list", { status: "pending" });
    expect(m.prisma.heldAction.updateMany).toHaveBeenCalledWith({
      where: { workspaceId: "w1", status: "pending", expiresAt: { lte: NOW } },
      data: { status: "expired" },
    });
    expect(m.prisma.heldAction.findMany).toHaveBeenCalledWith({ where: { workspaceId: "w1", status: "pending" }, orderBy: { createdAt: "desc" }, take: 50 });
    expect(res.body).toEqual({ success: true, data: [{ id: "h1", capability: "known.cap", title: "Known title" }, { id: "h2", capability: "gone.cap", title: "gone.cap" }] });
    await call("holds.list", {});
    expect(m.prisma.heldAction.findMany.mock.calls[1][0].where).toEqual({ workspaceId: "w1" });
  });

  it("confirms a pending hold once, running it as held and storing the result", async () => {
    m.prisma.heldAction.updateMany.mockResolvedValue({ count: 1 });
    m.prisma.heldAction.findFirst.mockResolvedValue({ id: "h1", capability: "x.do", input: { a: 1 }, reason: null, status: "confirmed" });
    m.runCapability.mockResolvedValue({ kind: "json", status: 200, body: { success: true, data: 7 } });
    const res = await call("holds.confirm", { hold_id: "h1" });
    expect(m.prisma.heldAction.updateMany).toHaveBeenCalledWith({
      where: { id: "h1", workspaceId: "w1", status: "pending", expiresAt: { gt: NOW } },
      data: { status: "confirmed", decidedAt: NOW },
    });
    expect(m.prisma.heldAction.findFirst).toHaveBeenCalledWith({ where: { id: "h1", workspaceId: "w1" } });
    expect(m.runCapability).toHaveBeenCalledWith("x.do", owner, { a: 1 }, { reason: "confirmed hold", fromHold: "h1", idempotencyKey: "hold:h1" });
    expect(m.prisma.heldAction.update).toHaveBeenCalledWith({ where: { id: "h1" }, data: { result: { success: true, data: 7 } } });
    expect(res).toEqual({ kind: "json", status: 200, body: { success: true, data: { hold_id: "h1", status: "confirmed", result: { success: true, data: 7 } } }, headers: undefined });

    m.prisma.heldAction.findFirst.mockResolvedValue({ id: "h1", capability: "x.do", input: {}, reason: "why", status: "confirmed" });
    m.runCapability.mockResolvedValue({ kind: "raw", status: 200, body: "csv", contentType: "text/csv" });
    expect((await call("holds.confirm", { hold_id: "h1" })).body).toMatchObject({ data: { result: { raw: true } } });
    expect(m.runCapability.mock.calls[1][3].reason).toBe("why");
  });

  it("refuses a missing, expired or already decided hold", async () => {
    m.prisma.heldAction.updateMany.mockResolvedValue({ count: 0 });
    m.prisma.heldAction.findFirst.mockResolvedValue(null);
    expect(await refusal(call("holds.confirm", { hold_id: "h1" }))).toEqual(["not_found", "No hold with that id"]);
    m.prisma.heldAction.findFirst.mockResolvedValue({ id: "h1", status: "pending" });
    expect(await refusal(call("holds.confirm", { hold_id: "h1" }))).toEqual(["hold_not_pending", "This hold is expired."]);
    m.prisma.heldAction.findFirst.mockResolvedValue({ id: "h1", status: "cancelled" });
    expect(await refusal(call("holds.confirm", { hold_id: "h1" }))).toEqual(["hold_not_pending", "This hold is cancelled."]);
    expect(m.runCapability).not.toHaveBeenCalled();
  });

  it("marks the hold failed with the message when the run throws", async () => {
    m.prisma.heldAction.updateMany.mockResolvedValue({ count: 1 });
    m.prisma.heldAction.findFirst.mockResolvedValue({ id: "h1", capability: "x.do", input: {}, reason: null, status: "confirmed" });
    m.runCapability.mockRejectedValue(new CapabilityError("window_closed", "closed"));
    expect(await refusal(call("holds.confirm", { hold_id: "h1" }))).toEqual(["window_closed", "closed"]);
    expect(m.prisma.heldAction.update).toHaveBeenCalledWith({ where: { id: "h1" }, data: { status: "failed", result: { error: "closed" } } });
    m.runCapability.mockRejectedValue("text");
    await expect(call("holds.confirm", { hold_id: "h1" })).rejects.toBe("text");
    expect(m.prisma.heldAction.update.mock.calls[1][0].data.result).toEqual({ error: "text" });
  });

  it("cancels only a pending hold", async () => {
    m.prisma.heldAction.updateMany.mockResolvedValue({ count: 1 });
    expect((await call("holds.cancel", { hold_id: "h1" })).body).toEqual({ success: true, data: { hold_id: "h1", status: "cancelled" } });
    expect(m.prisma.heldAction.updateMany).toHaveBeenCalledWith({ where: { id: "h1", workspaceId: "w1", status: "pending" }, data: { status: "cancelled", decidedAt: NOW } });
    m.prisma.heldAction.updateMany.mockResolvedValue({ count: 0 });
    expect(await refusal(call("holds.cancel", { hold_id: "h1" }))).toEqual(["hold_not_pending", "This hold is not pending."]);
  });
});

describe("activity", () => {
  it("lists agent actions with their label, filtered and capped", async () => {
    const row = { agent: "Claude", client: "Claude Code", reason: "tidy", capability: "t.x", createdAt: NOW, outcome: "ok" };
    m.prisma.agentAction.findMany.mockResolvedValue([row]);
    const res = await call("activity.list", { entityType: "thing", entityId: 5, limit: "3" });
    expect(m.prisma.agentAction.findMany).toHaveBeenCalledWith({ where: { workspaceId: "w1", entityType: "thing", entityId: "5" }, orderBy: { createdAt: "desc" }, take: 3 });
    expect(res.body).toEqual({ success: true, data: [{ ...row, label: expect.any(String) }] });
    await call("activity.list", {});
    expect(m.prisma.agentAction.findMany.mock.calls[1][0]).toMatchObject({ where: { workspaceId: "w1" }, take: 50 });
  });
});

describe("keys", () => {
  it("lists keys without secrets", async () => {
    m.prisma.apiKey.findMany.mockResolvedValue([{ id: "k1" }]);
    expect((await call("keys.list", {})).body).toEqual({ success: true, data: [{ id: "k1" }] });
    expect(m.prisma.apiKey.findMany).toHaveBeenCalledWith({
      where: { workspaceId: "w1" },
      select: { id: true, name: true, kind: true, client: true, prefix: true, scopes: true, lastUsedAt: true, expiresAt: true, revokedAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
  });

  it("mints a key for managers only, showing the secret once", async () => {
    m.mintKey.mockResolvedValue({ secret: "sk_live", key: { id: "k1", name: "Bot", scopes: ["read"], hash: "h" } });
    const res = await call("keys.create", { name: "  Bot ", scopes: ["read"] });
    expect(m.mintKey).toHaveBeenCalledWith({ workspaceId: "w1", userId: "u1", name: "Bot", scopes: ["read"] });
    expect(res).toMatchObject({ status: 201, body: { success: true, data: { id: "k1", name: "Bot", scopes: ["read"], secret: "sk_live" } } });
    expect(await refusal(call("keys.create", { name: "Bot", scopes: ["read"] }, member))).toEqual(["forbidden", "Only owners and admins can do this."]);
  });

  it("revokes an active key, for managers only", async () => {
    m.prisma.apiKey.updateMany.mockResolvedValue({ count: 1 });
    expect((await call("keys.revoke", { id: "k1" })).body).toEqual({ success: true, data: { id: "k1", revoked: true } });
    expect(m.prisma.apiKey.updateMany).toHaveBeenCalledWith({ where: { id: "k1", workspaceId: "w1", revokedAt: null }, data: { revokedAt: NOW } });
    m.prisma.apiKey.updateMany.mockResolvedValue({ count: 0 });
    expect(await refusal(call("keys.revoke", { id: "k1" }))).toEqual(["not_found", "No active key with that id"]);
    expect(await refusal(call("keys.revoke", { id: "k1" }, member))).toEqual(["forbidden", "Only owners and admins can do this."]);
  });
});

describe("webhooks", () => {
  const event = () => ((capability("webhooks.create").input as z.ZodObject).shape.events as z.ZodArray<z.ZodEnum>).element.options[0];

  it("lists endpoints without secrets", async () => {
    m.prisma.webhookEndpoint.findMany.mockResolvedValue([]);
    await call("webhooks.list", {});
    expect(m.prisma.webhookEndpoint.findMany).toHaveBeenCalledWith({
      where: { workspaceId: "w1" },
      select: { id: true, url: true, events: true, description: true, active: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
  });

  it("adds an endpoint at a public address, storing the secret encrypted and showing it once", async () => {
    m.prisma.webhookEndpoint.create.mockResolvedValue({ id: "wh1", url: "https://h.test/x" });
    const res = await call("webhooks.create", { url: "https://h.test/x", events: [event()], description: " Zap " });
    expect(m.assertPublicUrl).toHaveBeenCalledWith("https://h.test/x");
    expect(m.prisma.webhookEndpoint.create).toHaveBeenCalledWith({
      data: { workspaceId: "w1", url: "https://h.test/x", events: [event()], description: "Zap", secret: "enc(whsec_plain)" },
      select: { id: true, url: true, events: true, description: true, active: true },
    });
    expect(res).toMatchObject({ status: 201, body: { success: true, data: { id: "wh1", url: "https://h.test/x", secret: "whsec_plain" } } });

    m.assertPublicUrl.mockRejectedValue(new Error("That address is private"));
    expect(await refusal(call("webhooks.create", { url: "https://h.test/x", events: [event()] }))).toEqual(["invalid_input", "That address is private"]);
    expect(await refusal(call("webhooks.create", { url: "https://h.test/x", events: [event()] }, member))).toEqual(["forbidden", "Only owners and admins can do this."]);
  });

  it("changes an endpoint, for managers only", async () => {
    m.prisma.webhookEndpoint.updateMany.mockResolvedValue({ count: 1 });
    expect((await call("webhooks.update", { id: "wh1", active: false })).body).toEqual({ success: true, data: { id: "wh1", active: false } });
    expect(m.prisma.webhookEndpoint.updateMany).toHaveBeenCalledWith({ where: { id: "wh1", workspaceId: "w1" }, data: { active: false } });
    m.prisma.webhookEndpoint.updateMany.mockResolvedValue({ count: 0 });
    expect(await refusal(call("webhooks.update", { id: "wh1" }))).toEqual(["not_found", "No webhook with that id"]);
    expect(await refusal(call("webhooks.update", { id: "wh1" }, member))).toEqual(["forbidden", "Only owners and admins can do this."]);
  });

  it("previews and removes an endpoint", async () => {
    const del = capability("webhooks.delete");
    m.prisma.webhookEndpoint.findFirst.mockResolvedValue({ id: "wh1", url: "https://h.test", events: [] });
    expect(await del.preview!(owner, { id: "wh1" } as never)).toEqual({ action: "Remove this webhook endpoint and its delivery log", webhook: { id: "wh1", url: "https://h.test", events: [] } });
    expect(m.prisma.webhookEndpoint.findFirst).toHaveBeenCalledWith({ where: { id: "wh1", workspaceId: "w1" }, select: { id: true, url: true, events: true } });
    m.prisma.webhookEndpoint.findFirst.mockResolvedValue(null);
    expect(await refusal(del.preview!(owner, { id: "wh1" } as never))).toEqual(["not_found", "No webhook with that id"]);

    m.prisma.webhookEndpoint.deleteMany.mockResolvedValue({ count: 1 });
    expect((await call("webhooks.delete", { id: "wh1" })).body).toEqual({ success: true, data: { id: "wh1", deleted: true } });
    expect(m.prisma.webhookEndpoint.deleteMany).toHaveBeenCalledWith({ where: { id: "wh1", workspaceId: "w1" } });
    m.prisma.webhookEndpoint.deleteMany.mockResolvedValue({ count: 0 });
    expect(await refusal(call("webhooks.delete", { id: "wh1" }))).toEqual(["not_found", "No webhook with that id"]);
    expect(await refusal(call("webhooks.delete", { id: "wh1" }, member))).toEqual(["forbidden", "Only owners and admins can do this."]);
  });

  it("lists recent deliveries for one endpoint", async () => {
    m.prisma.webhookDelivery.findMany.mockResolvedValue([]);
    await call("webhooks.deliveries", { id: "wh1", status: "failed" });
    expect(m.prisma.webhookDelivery.findMany).toHaveBeenCalledWith({ where: { endpointId: "wh1", workspaceId: "w1", status: "failed" }, orderBy: { createdAt: "desc" }, take: 50 });
    await call("webhooks.deliveries", { id: "wh1" });
    expect(m.prisma.webhookDelivery.findMany.mock.calls[1][0].where).toEqual({ endpointId: "wh1", workspaceId: "w1" });
  });

  it("sends a one-try test event and reports the delivery, for any member", async () => {
    m.prisma.webhookEndpoint.findFirst.mockResolvedValue({ id: "wh1" });
    m.prisma.webhookDelivery.create.mockResolvedValue({ id: "d1" });
    m.prisma.webhookDelivery.findUnique.mockResolvedValue({ id: "d1", status: "delivered" });
    expect((await call("webhooks.test", { id: "wh1" }, member)).body).toEqual({ success: true, data: { id: "d1", status: "delivered" } });
    expect(m.prisma.webhookEndpoint.findFirst).toHaveBeenCalledWith({ where: { id: "wh1", workspaceId: "w1" } });
    expect(m.prisma.webhookDelivery.create).toHaveBeenCalledWith({ data: { endpointId: "wh1", workspaceId: "w1", event: "test", payload: { test: true }, attempts: 5 } });
    expect(m.deliver).toHaveBeenCalledWith("d1");
    expect(m.prisma.webhookDelivery.findUnique).toHaveBeenCalledWith({ where: { id: "d1" } });
    m.prisma.webhookEndpoint.findFirst.mockResolvedValue(null);
    expect(await refusal(call("webhooks.test", { id: "wh1" }))).toEqual(["not_found", "No webhook with that id"]);
  });
});
