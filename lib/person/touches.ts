import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { wasOurSend } from "@/lib/meta/our-sends";
import type { WebhookTouchEvent } from "@/lib/meta/webhook";
import { recordEvent } from "@/lib/spine/record";
import type { EventOrigin } from "@/lib/spine/types";
import type { ActorChain } from "./actor";

/**
 * What was said by hand, or with no words, onto the person's timeline: the
 * owner's own replies and DMs typed in Instagram, shared reels and photos, and
 * messages they took back. Without this the account forgets half of every
 * conversation the owner joined. Nothing is ever sent from here.
 */
type Account = { id: string; workspaceId: string; username: string };

/** Our own send and Instagram's echo of it are minutes apart at most. */
const SAME_SEND_MS = 15 * 60_000;
const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
type Data = Record<string, unknown>;

/** The account typed this inside Instagram: Meta vouches for the account, not for which person held the phone. */
const byHand = (account: Account): ActorChain => [
  { kind: "operator", ref: `account:${account.id}`, displayName: `@${account.username}`, via: "instagram", verified: "platform" },
];

export async function recordTouch(touch: WebhookTouchEvent, origin: EventOrigin = "meta.webhook"): Promise<{ id: string; created: boolean } | null> {
  const account = await prisma.instagramAccount.findUnique({ where: { instagramId: touch.instagramAccountId }, select: { id: true, workspaceId: true, username: true } });
  if (!account) return null;
  if (touch.kind === "unsent") return takeBack(account, touch.id);
  if (touch.kind === "reply") return recordReply(account, touch, origin);

  const common = {
    workspaceId: account.workspaceId,
    key: `msg:${touch.id}`,
    occurredAt: new Date(touch.at),
    origin,
    instagramAccountId: account.id,
    igsid: touch.personIgsid,
    standalone: true,
  };
  const words = { message_id: touch.id, ...(touch.text ? { text: touch.text.slice(0, 2000) } : {}), ...(touch.attachment ? { attachment: touch.attachment } : {}) };
  if (touch.kind === "received") {
    return recordEvent({ ...common, type: "message.received", actor: "person", data: { kind: touch.attachment ? "attachment" : "dm", ...words } });
  }
  const known = await sameSend(account, touch);
  if (known) return known;
  // Nobody can type a card with buttons in Instagram: a tool sent it, us or another one.
  const fromUs = touch.attachment === "template" || (await wasOurSend(touch.id));
  return recordEvent({
    ...common,
    type: "message.sent",
    actor: fromUs ? "system" : "owner",
    data: { ...words, by: fromUs ? "system" : "owner", ...(fromUs ? {} : { actor_chain: byHand(account) }) },
  });
}

/** The event this echo is of, when we recorded the send ourselves: it gets the words that really went out. */
async function sameSend(account: Account, touch: WebhookTouchEvent) {
  const person = await prisma.personIdentity.findUnique({
    where: { workspaceId_kind_value: { workspaceId: account.workspaceId, kind: "igsid", value: `${account.id}:${touch.personIgsid}` } },
    select: { personId: true },
  });
  if (!person) return null;
  const near = await prisma.journeyEvent.findMany({
    where: {
      workspaceId: account.workspaceId,
      instagramAccountId: account.id,
      personId: person.personId,
      type: { in: ["dm.sent", "message.sent"] },
      occurredAt: { gte: new Date(touch.at - SAME_SEND_MS), lte: new Date(touch.at + SAME_SEND_MS) },
    },
    orderBy: { occurredAt: "asc" },
    select: { id: true, type: true, key: true, data: true },
  });
  const dataOf = (e: (typeof near)[number]) => (e.data ?? {}) as Data;
  const already = near.find((e) => dataOf(e).message_id === touch.id);
  if (already) return { id: already.id, created: false };
  const open = near.filter((e) => !dataOf(e).message_id);
  const said = squash(touch.text);
  const match =
    open.find((e) => typeof dataOf(e).text === "string" && squash(dataOf(e).text as string) === said) ??
    // A campaign's DM is recorded without its words (lib/spine/project.ts).
    (touch.attachment === undefined || touch.attachment === "template" ? open.find((e) => e.type === "dm.sent" && !dataOf(e).text) : undefined);
  if (!match) return null;
  await addTo(match.id, dataOf(match), { message_id: touch.id, ...(touch.text ? { text: touch.text.slice(0, 2000) } : {}) });
  return { id: match.id, created: false };
}

const addTo = (id: string, data: Data, more: Data) =>
  prisma.journeyEvent.update({ where: { id }, data: { data: { ...data, ...more } as Prisma.InputJsonValue } });

/** The account's reply under a comment. It belongs to the person it names, else to the one who wrote the comment above it. */
async function recordReply(account: Account, touch: WebhookTouchEvent, origin: EventOrigin) {
  const parentKey = `comment:${touch.parentId}`;
  const parent = await prisma.journeyEvent.findUnique({
    where: { workspaceId_key: { workspaceId: account.workspaceId, key: parentKey } },
    select: { personId: true, data: true },
  });
  const named = touch.text.match(/^@([a-z0-9._]{1,30})/i)?.[1].toLowerCase();
  const above = String((parent?.data as Data | undefined)?.username ?? "").toLowerCase();
  const toParent = parent?.personId && (!named || named === above);
  if (!toParent && !named) return null;

  const near = await prisma.journeyEvent.findMany({
    where: {
      workspaceId: account.workspaceId,
      instagramAccountId: account.id,
      type: "reply.sent",
      occurredAt: { gte: new Date(touch.at - SAME_SEND_MS), lte: new Date(touch.at + SAME_SEND_MS) },
    },
    select: { id: true, data: true },
  });
  const posted = near.find((e) => squash(String((e.data as Data)?.text ?? "")) === squash(touch.text));
  if (posted) {
    if (!(posted.data as Data).comment_id) await addTo(posted.id, posted.data as Data, { comment_id: touch.id });
    return { id: posted.id, created: false };
  }
  return recordEvent({
    workspaceId: account.workspaceId,
    type: "reply.sent",
    key: `reply:ig:${touch.id}`,
    occurredAt: new Date(touch.at),
    actor: "owner",
    origin,
    instagramAccountId: account.id,
    ...(toParent ? { personId: parent!.personId, parentKey } : { username: named }),
    mediaId: touch.mediaId ?? null,
    standalone: true,
    data: { text: touch.text.slice(0, 2000), by: "owner", comment_id: touch.id, actor_chain: byHand(account) },
  });
}

/** They took the message back: its words go, and so does whatever was remembered from it. */
async function takeBack(account: Account, messageId: string) {
  const event = await prisma.journeyEvent.findUnique({ where: { workspaceId_key: { workspaceId: account.workspaceId, key: `msg:${messageId}` } }, select: { id: true, data: true } });
  if (!event) return null;
  const { text: _text, ...rest } = (event.data ?? {}) as Data;
  await prisma.journeyEvent.update({ where: { id: event.id }, data: { data: { ...rest, unsent: true } as Prisma.InputJsonValue } });
  await prisma.memoryRow.updateMany({
    where: { workspaceId: account.workspaceId, evidenceRefs: { has: event.id }, validTo: null },
    data: { validTo: new Date(), closedBy: "unsent by the person", statement: "(forgotten)", quoteRef: null },
  });
  return { id: event.id, created: false };
}
