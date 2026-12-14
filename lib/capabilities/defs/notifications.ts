import * as z from "zod";
import { prisma } from "@/lib/db/client";
import { NOTIFICATION_KINDS, isPushServiceUrl, pushToUsers, vapidPublicKey } from "@/lib/notify";
import { CapabilityError, DESTRUCTIVE, READ, UPDATE, WRITE, defineCapability, entityById, json } from "../core";

/**
 * Notifications belong to a person: the one signed in or, for an agent, the
 * person who made its key. An agent reads and changes the same settings the
 * Settings page shows.
 */

type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
type Preferences = Record<NotificationKind, boolean>;

/** Everything on until the person changes it. */
const ALL_ON: Preferences = { holds: true, failures: true, reconnect: true };

async function preferencesOf(userId: string): Promise<Preferences> {
  const saved = await prisma.notificationPreference.findUnique({ where: { userId } });
  if (!saved) return ALL_ON;
  const { holds, failures, reconnect } = saved;
  return { holds, failures, reconnect };
}

/** Each kind of notice as an optional switch: one left out keeps its value. */
const preferenceChanges = z.object(
  Object.fromEntries(NOTIFICATION_KINDS.map((kind) => [kind, z.boolean().optional()])) as Record<NotificationKind, z.ZodOptional<z.ZodBoolean>>
);

const deviceLabel = z.string().trim().max(80).optional();

/** A browser's Web Push subscription, or the Slipnote app's FCM token. */
const device = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("web"),
    endpoint: z.string().url().refine(isPushServiceUrl, "Not a browser push service URL"),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
    label: deviceLabel,
  }),
  z.object({
    kind: z.literal("fcm"),
    endpoint: z.string().min(20).max(4096).describe("The device's FCM registration token"),
    label: deviceLabel,
  }),
]);

const noDevice = () => new CapabilityError("not_found", "No device with that id");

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
    handler: async (ctx) => json({ success: true, data: { ...(await preferencesOf(ctx.userId)), vapid_public_key: vapidPublicKey() } }),
  }),
  defineCapability({
    name: "notifications.set_preferences",
    tool: "set_notification_preferences",
    area: "Notifications",
    title: "Change notification settings",
    description: "Switch holds, failures or reconnect notices on or off for your devices. Fields you leave out keep their value.",
    scope: "write",
    rest: { method: "PATCH", path: "/notifications/preferences" },
    input: preferenceChanges,
    annotations: UPDATE,
    handler: async (ctx, changes) => {
      const sent = Object.entries(changes).filter(([, on]) => on !== undefined);
      const preferences = { ...(await preferencesOf(ctx.userId)), ...Object.fromEntries(sent) };
      await prisma.notificationPreference.upsert({
        where: { userId: ctx.userId },
        create: { userId: ctx.userId, ...preferences },
        update: preferences,
      });
      return json({ success: true, data: preferences });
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
      const devices = await prisma.pushSubscription.findMany({
        where: { userId: ctx.userId },
        select: { id: true, kind: true, label: true, createdAt: true, lastUsedAt: true },
        orderBy: { createdAt: "desc" },
      });
      return json({ success: true, data: devices });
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
      const web = input.kind === "web" ? input.keys : null;
      const fields = { userId: ctx.userId, kind: input.kind, label: input.label ?? null, p256dh: web?.p256dh ?? null, auth: web?.auth ?? null };
      const saved = await prisma.pushSubscription.upsert({
        where: { endpoint: input.endpoint },
        create: { ...fields, endpoint: input.endpoint },
        update: fields,
        select: { id: true, kind: true, label: true, createdAt: true },
      });
      return json({ success: true, data: saved }, { status: 201 });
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
    preview: async (ctx, { id }) => {
      const found = await prisma.pushSubscription.findFirst({
        where: { id, userId: ctx.userId },
        select: { id: true, kind: true, label: true, lastUsedAt: true },
      });
      if (!found) throw noDevice();
      return { action: "Stop notifications on this device", device: found };
    },
    handler: async (ctx, { id }) => {
      const removed = await prisma.pushSubscription.deleteMany({ where: { id, userId: ctx.userId } });
      if (removed.count === 0) throw noDevice();
      return json({ success: true, data: { id, removed: true } });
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
      const delivery = await pushToUsers([ctx.userId], {
        title: "Slipnote notifications are on",
        body: "This is what a notice from Slipnote looks like on this device.",
        url: "/settings/notifications",
        tag: "test",
      });
      return json({ success: true, data: delivery });
    },
  }),
];
