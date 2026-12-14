import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => ({
  prefFind: vi.fn(),
  prefUpsert: vi.fn(),
  subFindMany: vi.fn(),
  subFindFirst: vi.fn(),
  subUpsert: vi.fn(),
  subDeleteMany: vi.fn(),
  pushToUsers: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    notificationPreference: { findUnique: m.prefFind, upsert: m.prefUpsert },
    pushSubscription: { findMany: m.subFindMany, findFirst: m.subFindFirst, upsert: m.subUpsert, deleteMany: m.subDeleteMany },
  },
}));
vi.mock("@/lib/notify", async (real) => ({ ...(await real<object>()), pushToUsers: m.pushToUsers, vapidPublicKey: () => "BPUBKEY" }));

import type { CapabilityContext } from "@/lib/capabilities/core";
import { notificationCapabilities } from "@/lib/capabilities/defs/notifications";

const ctx = { userId: "u1", workspaceId: "w1" } as CapabilityContext;
const cap = (name: string) => notificationCapabilities.find((c) => c.name === name)!;
const call = async (name: string, input: unknown) => cap(name).handler(ctx, cap(name).input.parse(input) as never);
const FCM = "f".repeat(40);
const WEB = { kind: "web", endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "p", auth: "a" } };

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
});

describe("notification capabilities", () => {
  it("keep every name, tool, description, scope, route, flag and input schema", () => {
    expect(
      notificationCapabilities.map((c) => ({
        name: c.name,
        tool: c.tool,
        area: c.area,
        title: c.title,
        description: c.description,
        scope: c.scope,
        rest: c.rest,
        annotations: c.annotations,
        hold: c.hold,
        entity: Boolean(c.entity),
        preview: Boolean(c.preview),
        input: z.toJSONSchema(c.input, { io: "input", unrepresentable: "any" }),
      }))
    ).toMatchSnapshot();
  });

  it("reads the person's settings, or all on by default, with the push key", async () => {
    m.prefFind.mockResolvedValue(null);
    expect((await call("notifications.preferences", {})).body).toEqual({ success: true, data: { holds: true, failures: true, reconnect: true, vapid_public_key: "BPUBKEY" } });
    expect(m.prefFind).toHaveBeenCalledWith({ where: { userId: "u1" } });
    m.prefFind.mockResolvedValue({ id: "p", userId: "u1", holds: false, failures: true, reconnect: false });
    expect((await call("notifications.preferences", {})).body).toEqual({ success: true, data: { holds: false, failures: true, reconnect: false, vapid_public_key: "BPUBKEY" } });
  });

  it("changes only the settings sent", async () => {
    m.prefFind.mockResolvedValue({ holds: true, failures: false, reconnect: true });
    const res = await call("notifications.set_preferences", { reconnect: false, bogus: true });
    const next = { holds: true, failures: false, reconnect: false };
    expect(m.prefUpsert).toHaveBeenCalledWith({ where: { userId: "u1" }, create: { userId: "u1", ...next }, update: next });
    expect(res.body).toEqual({ success: true, data: next });
    m.prefFind.mockResolvedValue(null);
    expect((await call("notifications.set_preferences", {})).body).toEqual({ success: true, data: { holds: true, failures: true, reconnect: true } });
  });

  it("lists the person's devices", async () => {
    m.subFindMany.mockResolvedValue([{ id: "d1" }]);
    expect((await call("notifications.devices", {})).body).toEqual({ success: true, data: [{ id: "d1" }] });
    expect(m.subFindMany).toHaveBeenCalledWith({
      where: { userId: "u1" },
      select: { id: true, kind: true, label: true, createdAt: true, lastUsedAt: true },
      orderBy: { createdAt: "desc" },
    });
  });

  it("signs up a browser or the app, updating a known endpoint", async () => {
    m.subUpsert.mockResolvedValue({ id: "d1", kind: "web" });
    expect(await call("notifications.add_device", { ...WEB, label: " Laptop " })).toMatchObject({ status: 201, body: { success: true, data: { id: "d1", kind: "web" } } });
    const web = { userId: "u1", kind: "web", label: "Laptop", p256dh: "p", auth: "a" };
    expect(m.subUpsert).toHaveBeenCalledWith({ where: { endpoint: WEB.endpoint }, create: { ...web, endpoint: WEB.endpoint }, update: web, select: { id: true, kind: true, label: true, createdAt: true } });
    await call("notifications.add_device", { kind: "fcm", endpoint: FCM });
    const fcm = { userId: "u1", kind: "fcm", label: null, p256dh: null, auth: null };
    expect(m.subUpsert).toHaveBeenLastCalledWith({ where: { endpoint: FCM }, create: { ...fcm, endpoint: FCM }, update: fcm, select: { id: true, kind: true, label: true, createdAt: true } });
  });

  it("only accepts a real push service and a long enough app token", () => {
    const ok = (input: unknown) => cap("notifications.add_device").input.safeParse(input).success;
    expect(ok(WEB)).toBe(true);
    expect(ok({ ...WEB, endpoint: "https://evil.example.com/push" })).toBe(false);
    expect(ok({ kind: "fcm", endpoint: "short" })).toBe(false);
    expect(ok({ kind: "sms", endpoint: FCM })).toBe(false);
  });

  it("previews and removes only the person's own device", async () => {
    const remove = cap("notifications.remove_device");
    m.subFindFirst.mockResolvedValue({ id: "d1", kind: "fcm", label: null, lastUsedAt: null });
    expect(await remove.preview!(ctx, { id: "d1" } as never)).toEqual({ action: "Stop notifications on this device", device: { id: "d1", kind: "fcm", label: null, lastUsedAt: null } });
    expect(m.subFindFirst).toHaveBeenCalledWith({ where: { id: "d1", userId: "u1" }, select: { id: true, kind: true, label: true, lastUsedAt: true } });
    m.subFindFirst.mockResolvedValue(null);
    await expect(remove.preview!(ctx, { id: "d1" } as never)).rejects.toMatchObject({ code: "not_found", message: "No device with that id" });

    m.subDeleteMany.mockResolvedValue({ count: 1 });
    expect((await call("notifications.remove_device", { id: "d1" })).body).toEqual({ success: true, data: { id: "d1", removed: true } });
    expect(m.subDeleteMany).toHaveBeenCalledWith({ where: { id: "d1", userId: "u1" } });
    m.subDeleteMany.mockResolvedValue({ count: 0 });
    await expect(call("notifications.remove_device", { id: "d1" })).rejects.toMatchObject({ code: "not_found", message: "No device with that id" });
  });

  it("sends a test notice to the person's devices", async () => {
    m.pushToUsers.mockResolvedValue({ sent: 2 });
    expect((await call("notifications.test", {})).body).toEqual({ success: true, data: { sent: 2 } });
    expect(m.pushToUsers).toHaveBeenCalledWith(["u1"], {
      title: "Slipnote notifications are on",
      body: "This is what a notice from Slipnote looks like on this device.",
      url: "/settings/notifications",
      tag: "test",
    });
  });
});
