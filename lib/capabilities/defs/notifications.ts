import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { NOTIFICATION_KINDS, isPushServiceUrl, pushToUsers, vapidPublicKey } from "@/lib/notify";
import { CapabilityError, DESTRUCTIVE, READ, UPDATE, WRITE, defineCapability, entityById, json } from "../core";

/**
 * Notifications are per person: the signed-in person, or for an agent the
 * person who made its key. An agent can read and change the same settings the
 * Settings page shows.
 */
const DEFAULTS = { holds: true, failures: true, reconnect: true };

async function preferences(userId: string) {
  const row = await prisma.notificationPreference.findUnique({ where: { userId } });
  return row ? { holds: row.holds, failures: row.failures, reconnect: row.reconnect } : DEFAULTS;
}

const device = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("web"),
    endpoint: z.string().url().refine(isPushServiceUrl, "Not a browser push service URL"),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
    label: z.string().trim().max(80).optional(),
  }),
  z.object({
    kind: z.literal("fcm"),
    endpoint: z.string().min(20).max(4096).describe("The device's FCM registration token"),
    label: z.string().trim().max(80).optional(),
  }),
]);

export const notificationCapabilities = [
  defineCapability({
    name: "notifications.preferences",
    tool: "get_notification_preferences",
    area: "Notifications",
    title: "Notification settings",
    description:
      "Which notices reach your devices: holds (an agent is waiting on you to confirm), failures (a DM did not send) and reconnect (an Instagram account needs signing in again). Also the Web Push public key.",
    scope: "read",
    rest: { method: "GET", path: "/notifications/preferences" },
    input: z.object({}),
    annotations: READ,
    handler: async (ctx) => json({ success: true, data: { ...(await preferences(ctx.userId)), vapid_public_key: vapidPublicKey() } }),
  }),
  defineCapability({
    name: "notifications.set_preferences",
    tool: "set_notification_preferences",
    area: "Notifications",
    title: "Change notification settings",
    description: "Switch holds, failures or reconnect notices on or off for your devices. Fields you leave out keep their value.",
    scope: "write",
    rest: { method: "PATCH", path: "/notifications/preferences" },
    input: z.object(Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, z.boolean().optional()])) as Record<(typeof NOTIFICATION_KINDS)[number], z.ZodOptional<z.ZodBoolean>>),
    annotations: UPDATE,
    handler: async (ctx, input) => {
      const next = { ...(await preferences(ctx.userId)), ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
      await prisma.notificationPreference.upsert({ where: { userId: ctx.userId }, create: { userId: ctx.userId, ...next }, update: next });
      return json({ success: true, data: next });
    },
  }),
  defineCapability({
    name: "notifications.devices",
    tool: "list_notification_devices",
    area: "Notifications",
    title: "Devices that get notifications",
    description: "Browsers and phones signed up for your notifications, with when each last got one.",
    scope: "read",
    rest: { method: "GET", path: "/notifications/devices" },
    input: z.object({}),
    annotations: READ,
    handler: async (ctx) => {
      const rows = await prisma.pushSubscription.findMany({
        where: { userId: ctx.userId },
        select: { id: true, kind: true, label: true, createdAt: true, lastUsedAt: true },
        orderBy: { createdAt: "desc" },
      });
      return json({ success: true, data: rows });
    },
  }),
  defineCapability({
    name: "notifications.add_device",
    tool: "add_notification_device",
    area: "Notifications",
    title: "Sign a device up for notifications",
    description:
      "Register a browser's Web Push subscription (kind web, endpoint and keys from PushManager.subscribe) or the Slipnote app's FCM token (kind fcm). Registering the same endpoint again updates it.",
    scope: "write",
    rest: { method: "POST", path: "/notifications/devices" },
    input: device,
    annotations: { ...UPDATE },
    entity: entityById("push_subscription"),
    handler: async (ctx, input) => {
      const data = {
        userId: ctx.userId,
        kind: input.kind,
        label: input.label ?? null,
        p256dh: input.kind === "web" ? input.keys.p256dh : null,
        auth: input.kind === "web" ? input.keys.auth : null,
      };
      const row = await prisma.pushSubscription.upsert({
        where: { endpoint: input.endpoint },
        create: { ...data, endpoint: input.endpoint },
        update: data,
        select: { id: true, kind: true, label: true, createdAt: true },
      });
      return json({ success: true, data: row }, { status: 201 });
    },
  }),
  defineCapability({
    name: "notifications.remove_device",
    tool: "remove_notification_device",
    area: "Notifications",
    title: "Stop notifications on a device",
    description: "Remove one device from your notifications. Agents get a hold to confirm first, so a phone can't be silenced behind your back.",
    scope: "write",
    rest: { method: "DELETE", path: "/notifications/devices/{id}" },
    input: z.object({ id: z.string().min(1) }),
    annotations: DESTRUCTIVE,
    hold: true,
    entity: entityById("push_subscription"),
    preview: async (ctx, input) => {
      const row = await prisma.pushSubscription.findFirst({
        where: { id: input.id, userId: ctx.userId },
        select: { id: true, kind: true, label: true, lastUsedAt: true },
      });
      if (!row) throw new CapabilityError("not_found", "No device with that id");
      return { action: "Stop notifications on this device", device: row };
    },
    handler: async (ctx, input) => {
      const done = await prisma.pushSubscription.deleteMany({ where: { id: input.id, userId: ctx.userId } });
      if (done.count === 0) throw new CapabilityError("not_found", "No device with that id");
      return json({ success: true, data: { id: input.id, removed: true } });
    },
  }),
  defineCapability({
    name: "notifications.test",
    tool: "send_test_notification",
    area: "Notifications",
    title: "Send a test notification",
    description: "Send one test notice to every device you signed up, to check they arrive.",
    scope: "write",
    rest: { method: "POST", path: "/notifications/test" },
    input: z.object({}),
    annotations: WRITE,
    handler: async (ctx) => {
      const result = await pushToUsers([ctx.userId], {
        title: "Slipnote notifications are on",
        body: "This is what a notice from Slipnote looks like on this device.",
        url: "/settings/notifications",
        tag: "test",
      });
      return json({ success: true, data: result });
    },
  }),
];
