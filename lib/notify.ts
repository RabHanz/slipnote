import { createSign } from "node:crypto";
import webpush from "web-push";
import { prisma } from "@/lib/db/client";
import { getRedisConnection } from "@/lib/queue/client";

/**
 * "Needs you" notifications on the owner's devices: a browser's Web Push
 * subscription or the native app's FCM token. Sent to the workspace's owners
 * and admins who have that kind switched on. Never throws: a notification is a
 * side note to the real work.
 */
export const NOTIFICATION_KINDS = ["holds", "failures", "reconnect"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export type Notice = { title: string; body: string; url: string; tag?: string };

/**
 * Web Push endpoints we post to. The endpoint comes from the client, so an
 * allowlist of real push services stops it being used to reach anything else.
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/];
export function isPushServiceUrl(raw: string) {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

export function vapidPublicKey() {
  return process.env.VAPID_PUBLIC_KEY ?? null;
}

let vapidReady: boolean | null = null;
function vapid() {
  if (vapidReady !== null) return vapidReady;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
  vapidReady = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
  if (vapidReady) webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? "mailto:support@slipnote.app", VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
  return vapidReady;
}

/** FCM HTTP v1 with a service-account JWT; set FCM_SERVICE_ACCOUNT_JSON to enable native push. */
let fcmToken: { value: string; until: number } | null = null;
async function fcmAccessToken(sa: { client_email: string; private_key: string }) {
  if (fcmToken && fcmToken.until > Date.now() + 60_000) return fcmToken.value;
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const jwt = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url")}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const body = (await res.json()) as { access_token: string; expires_in: number };
  fcmToken = { value: body.access_token, until: Date.now() + body.expires_in * 1000 };
  return fcmToken.value;
}

type Sub = { id: string; kind: string; endpoint: string; p256dh: string | null; auth: string | null };

/** Send to one device. Returns "gone" when the device unsubscribed, so its row can go. */
async function sendTo(sub: Sub, notice: Notice): Promise<"sent" | "gone" | "skipped" | "failed"> {
  try {
    if (sub.kind === "web") {
      if (!vapid() || !sub.p256dh || !sub.auth || !isPushServiceUrl(sub.endpoint)) return "skipped";
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(notice), {
        TTL: 24 * 3600,
        topic: notice.tag?.slice(0, 32),
      });
      return "sent";
    }
    if (sub.kind === "fcm") {
      const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
      if (!raw) return "skipped";
      const sa = JSON.parse(raw) as { project_id: string; client_email: string; private_key: string };
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await fcmAccessToken(sa)}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token: sub.endpoint,
            notification: { title: notice.title, body: notice.body },
            data: { url: notice.url },
            android: { collapse_key: notice.tag },
          },
        }),
      });
      if (res.status === 404) return "gone";
      return res.ok ? "sent" : "failed";
    }
    return "skipped";
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone";
    console.log("[notify] push failed:", error instanceof Error ? error.message : error);
    return "failed";
  }
}

/** Push to a set of people's devices; drops subscriptions the push service says are gone. */
export async function pushToUsers(userIds: string[], notice: Notice) {
  const subs = await prisma.pushSubscription.findMany({
    where: { userId: { in: userIds } },
    select: { id: true, kind: true, endpoint: true, p256dh: true, auth: true },
  });
  const results = await Promise.all(subs.map(async (s) => ({ id: s.id, r: await sendTo(s, notice) })));
  const gone = results.filter((x) => x.r === "gone").map((x) => x.id);
  const sent = results.filter((x) => x.r === "sent").map((x) => x.id);
  if (gone.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } });
  if (sent.length) await prisma.pushSubscription.updateMany({ where: { id: { in: sent } }, data: { lastUsedAt: new Date() } });
  return { devices: subs.length, sent: sent.length, removed: gone.length };
}

/**
 * Tell the workspace's owners and admins, if they want this kind.
 * `throttleKey` sends at most one per key per 15 minutes (a burst of failed DMs is one notice).
 */
export async function notifyWorkspace(workspaceId: string, kind: NotificationKind, notice: Notice, throttleKey?: string) {
  try {
    if (throttleKey) {
      const first = await getRedisConnection().set(`notify:${workspaceId}:${throttleKey}`, "1", "EX", 900, "NX");
      if (first !== "OK") return null;
    }
    const managers = await prisma.workspaceMember.findMany({
      where: { workspaceId, role: { in: ["OWNER", "ADMIN"] } },
      select: { userId: true, user: { select: { notificationPreference: true } } },
    });
    const wanted = managers.filter((m) => m.user.notificationPreference?.[kind] ?? true).map((m) => m.userId);
    return wanted.length ? await pushToUsers(wanted, { ...notice, tag: notice.tag ?? kind }) : { devices: 0, sent: 0, removed: 0 };
  } catch (error) {
    console.log(`[notify] ${kind} not sent:`, error instanceof Error ? error.message : error);
    return null;
  }
}
