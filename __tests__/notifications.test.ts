import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  members: [] as { userId: string; user: { notificationPreference: Record<string, boolean> | null } }[],
  subs: [] as { id: string; userId: string; kind: string; endpoint: string; p256dh: string | null; auth: string | null }[],
  prefs: new Map<string, Record<string, boolean>>(),
  deleted: [] as string[],
}));
const send = vi.hoisted(() => vi.fn());
const redisSet = vi.hoisted(() => vi.fn());

vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification: send } }));
vi.mock("@/lib/queue/client", () => ({ getRedisConnection: () => ({ set: redisSet }) }));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    workspaceMember: { findMany: async () => db.members },
    pushSubscription: {
      findMany: async ({ where }: { where: { userId: { in: string[] } | string } }) =>
        db.subs.filter((s) => (typeof where.userId === "string" ? s.userId === where.userId : where.userId.in.includes(s.userId))),
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        db.deleted.push(...where.id.in);
        return { count: where.id.in.length };
      },
      updateMany: async () => ({ count: 1 }),
    },
    notificationPreference: {
      findUnique: async ({ where }: { where: { userId: string } }) => db.prefs.get(where.userId) ?? null,
      upsert: async ({ where, create }: { where: { userId: string }; create: Record<string, boolean> }) => {
        db.prefs.set(where.userId, create);
        return create;
      },
    },
  },
}));

import { isPushServiceUrl, notifyWorkspace } from "@/lib/notify";
import { notificationCapabilities } from "@/lib/capabilities/defs/notifications";
import type { Capability } from "@/lib/capabilities/core";

const web = (id: string, userId: string) => ({
  id,
  userId,
  kind: "web",
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  p256dh: "k",
  auth: "a",
});

beforeEach(() => {
  process.env.VAPID_PUBLIC_KEY = "pub";
  process.env.VAPID_PRIVATE_KEY = "priv";
  db.members = [];
  db.subs = [];
  db.prefs.clear();
  db.deleted = [];
  send.mockReset().mockResolvedValue({});
  redisSet.mockReset().mockResolvedValue("OK");
});

describe("notifyWorkspace", () => {
  it("pushes to managers who want this kind, and drops devices the push service says are gone", async () => {
    db.members = [
      { userId: "owner", user: { notificationPreference: null } },
      { userId: "admin", user: { notificationPreference: { holds: false, failures: true, reconnect: true } } },
    ];
    db.subs = [web("s1", "owner"), web("s2", "owner"), web("s3", "admin")];
    send.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith("s2")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      return {};
    });
    await notifyWorkspace("w1", "holds", { title: "Claude needs you", body: "b", url: "/settings/agents?hold=h1" });
    expect(send).toHaveBeenCalledTimes(2); // the admin switched holds off
    expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({ title: "Claude needs you", url: "/settings/agents?hold=h1", tag: "holds" });
    expect(db.deleted).toEqual(["s2"]);
  });

  it("sends one notice per throttle window", async () => {
    db.members = [{ userId: "owner", user: { notificationPreference: null } }];
    db.subs = [web("s1", "owner")];
    redisSet.mockResolvedValueOnce("OK").mockResolvedValueOnce(null);
    await notifyWorkspace("w1", "failures", { title: "t", body: "b", url: "/logs" }, "failures");
    await notifyWorkspace("w1", "failures", { title: "t", body: "b", url: "/logs" }, "failures");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("only posts to real browser push services", () => {
    expect(isPushServiceUrl("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushServiceUrl("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(isPushServiceUrl("https://web.push.apple.com/x")).toBe(true);
    expect(isPushServiceUrl("https://169.254.169.254/latest")).toBe(false);
    expect(isPushServiceUrl("http://fcm.googleapis.com/x")).toBe(false);
    expect(isPushServiceUrl("https://evil.com/fcm.googleapis.com")).toBe(false);
  });
});

describe("notification capabilities (the same settings for a person and an agent)", () => {
  const cap = (name: string) => notificationCapabilities.find((c) => c.name === name) as unknown as Capability;
  const ctx = { userId: "owner", workspaceId: "w1", role: "OWNER", actor: { kind: "person" } } as never;

  it("set_preferences changes only the fields given, and preferences reads them back", async () => {
    await cap("notifications.set_preferences").handler(ctx, { failures: false });
    const res = await cap("notifications.preferences").handler(ctx, {});
    expect((res as { body: { data: unknown } }).body.data).toEqual({ holds: true, failures: false, reconnect: true, vapid_public_key: "pub" });
  });

  it("add_device refuses a web endpoint that is not a push service", () => {
    const parsed = cap("notifications.add_device").input.safeParse({
      kind: "web",
      endpoint: "https://10.0.0.1/x",
      keys: { p256dh: "k", auth: "a" },
    });
    expect(parsed.success).toBe(false);
  });
});
