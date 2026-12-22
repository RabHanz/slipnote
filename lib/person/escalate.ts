import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { escapeHtml, sendMail } from "@/lib/email/lead-resource";
import { getBaseUrl } from "@/lib/env";
import { sendDirectMessage } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { windowFromLastInbound, MESSAGING_WINDOW_MS } from "@/lib/messaging/window";
import { notifyWorkspace } from "@/lib/notify";
import { emitEvent } from "@/lib/outgoing-webhook";
import { recordEvent } from "@/lib/spine/record";
import type { EscalationReason } from "@/lib/smart/dm-answer";
import { modelChain, ownerChain, PROMPT_VERSION, type ActorChain } from "./actor";
import { writeMemory } from "./door";

/**
 * When the owner's input is needed for a person. Opening one holds the drafted
 * reply, puts an event on the person's journey, and tells the owner on every
 * channel the instance has: push to their devices, email to their sign-in
 * address, and the account's outgoing webhook. The owner answers in Slipnote
 * (or through answer_escalation); the answer goes out in the thread and, when
 * the owner says so, becomes knowledge the account answers from next time.
 */
const REASON_WORDS: Record<EscalationReason, string> = {
  sensitive: "a request only you can decide (money, their account, legal, a job, press or a partnership)",
  unknown_answer: "a question your knowledge does not answer",
  deal: "a possible sale, deal or paid work",
  commitment: "an invitation, a meeting or a favour only you can say yes to",
  complaint: "a complaint",
  stuck: "stuck after the guide you sent",
};

export type Notice = { subject: string; push: string; text: string; html: string; url: string };

/** Pure: what the owner is told. No times in it, so it reads right in any zone. */
export function escalationNotice(e: {
  id: string;
  username: string | null;
  accountUsername: string;
  message: string;
  reason: EscalationReason;
  ownerQuestion: string | null;
  draft: string | null;
  sentMeanwhile: string | null;
  channel?: "dm" | "comment";
  baseUrl: string;
}): Notice {
  const who = e.username ? `@${e.username}` : "Someone";
  const url = `${e.baseUrl.replace(/\/$/, "")}/inbox?escalation=${e.id}`;
  const lines = [
    `${who} ${e.channel === "comment" ? "commented on" : "wrote to"} @${e.accountUsername}: "${e.message}"`,
    `Why you: ${REASON_WORDS[e.reason]}.`,
    e.ownerQuestion ? `What is needed from you: ${e.ownerQuestion}` : null,
    e.sentMeanwhile ? `Already sent to them: "${e.sentMeanwhile}"` : "Nothing has been sent to them yet.",
    e.draft ? `Drafted reply, yours to edit: "${e.draft}"` : null,
    e.channel === "comment"
      ? `It was a public comment, so answer under the post. A DM only goes if they wrote to you in the last 24 hours: ${url}`
      : `Answer it here (Instagram lets a reply go for 24 hours after their message): ${url}`,
  ].filter((l): l is string => Boolean(l));
  return {
    subject: `${who} needs you on @${e.accountUsername}`,
    push: `${e.message.slice(0, 120)}${e.message.length > 120 ? "…" : ""}`,
    text: lines.join("\n\n"),
    html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:560px">${lines
      .map((l) => `<p>${escapeHtml(l).replace(escapeHtml(url), `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`)}</p>`)
      .join("")}</div>`,
    url,
  };
}

/** Email the workspace's owners and admins who keep this kind of notice on (on unless they switched it off). Returns how many it went to. */
export async function emailOwners(
  workspaceId: string,
  notice: Pick<Notice, "subject" | "html" | "text">,
  fromName: string,
  kind: "holds" | "failures" = "holds"
): Promise<{ sent: number; route?: string; error?: string }> {
  const managers = await prisma.workspaceMember.findMany({
    where: { workspaceId, role: { in: ["OWNER", "ADMIN"] } },
    select: { user: { select: { email: true, notificationPreference: { select: { holds: true, failures: true } } } } },
  });
  const to = managers.filter((m) => m.user.email && (m.user.notificationPreference?.[kind] ?? true)).map((m) => m.user.email as string);
  let sent = 0;
  let route: string | undefined;
  try {
    for (const address of to) {
      route = await sendMail({ fromName, to: address, subject: notice.subject, html: notice.html, text: notice.text });
      sent++;
    }
    return { sent, route };
  } catch (error) {
    return { sent, route, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function openEscalation(input: {
  workspaceId: string;
  account: { id: string; username: string; name: string | null; outgoingWebhookUrl: string | null };
  igsid: string;
  username: string | null;
  personId: string | null;
  eventKey: string | null;
  message: string;
  reason: EscalationReason;
  ownerQuestion: string | null;
  draft: string | null;
  sentMeanwhile: string | null;
  context: { events: string[]; memory: string[] };
  receivedAt: Date;
  /** Where they said it: a DM unless told otherwise. */
  channel?: "dm" | "comment";
}): Promise<{ id: string; notified: Record<string, unknown> }> {
  const event = input.eventKey
    ? await prisma.journeyEvent.findUnique({ where: { workspaceId_key: { workspaceId: input.workspaceId, key: input.eventKey } }, select: { id: true } })
    : null;
  // One open escalation per person and account: a second message adds to it rather than paging the owner twice.
  const open = await prisma.escalation.findFirst({
    where: { workspaceId: input.workspaceId, instagramAccountId: input.account.id, igsid: input.igsid, status: "open" },
    select: { id: true, message: true, notified: true },
  });
  if (open) {
    await prisma.escalation.update({
      where: { id: open.id },
      data: {
        message: `${open.message}\n${input.message}`.slice(-2000),
        // A comment never replaces the question and the draft a DM is waiting on.
        ...(input.channel === "comment" ? {} : {
        reason: input.reason,
        ownerQuestion: input.ownerQuestion,
        draft: input.draft,
        sentMeanwhile: input.sentMeanwhile,
        expiresAt: new Date(input.receivedAt.getTime() + MESSAGING_WINDOW_MS),
        }),
      },
    });
    return { id: open.id, notified: open.notified as Record<string, unknown> };
  }
  const chain: ActorChain = modelChain(input.account.id);
  const row = await prisma.escalation.create({
    data: {
      workspaceId: input.workspaceId,
      instagramAccountId: input.account.id,
      personId: input.personId,
      channel: input.channel ?? "dm",
      igsid: input.igsid,
      username: input.username,
      eventId: event?.id ?? null,
      message: input.message.slice(0, 2000),
      reason: input.reason,
      ownerQuestion: input.ownerQuestion,
      draft: input.draft,
      sentMeanwhile: input.sentMeanwhile,
      actorChain: chain as unknown as Prisma.InputJsonValue,
      producer: { provider: "slipnote", model: null, promptVersion: PROMPT_VERSION },
      context: input.context,
      expiresAt: new Date(input.receivedAt.getTime() + MESSAGING_WINDOW_MS),
    },
    select: { id: true },
  });
  await recordEvent({
    workspaceId: input.workspaceId,
    type: "escalation.opened",
    key: `esc:${row.id}:opened`,
    occurredAt: new Date(),
    actor: "agent:slipnote-dm",
    origin: "worker",
    instagramAccountId: input.account.id,
    igsid: input.igsid,
    personId: input.personId,
    parentKey: input.eventKey,
    standalone: true,
    data: {
      escalation_id: row.id,
      channel: input.channel ?? "dm",
      reason: input.reason,
      owner_question: input.ownerQuestion,
      draft: input.draft,
      sent_meanwhile: input.sentMeanwhile,
      actor_chain: chain,
    },
  });

  const notice = escalationNotice({ ...input, id: row.id, accountUsername: input.account.username, baseUrl: getBaseUrl() });
  const [push, email] = await Promise.all([
    notifyWorkspace(input.workspaceId, "holds", { title: notice.subject, body: notice.push, url: `/inbox?escalation=${row.id}`, tag: `esc-${row.id}` }),
    emailOwners(input.workspaceId, notice, input.account.name?.split("|")[0].trim() || "Slipnote"),
  ]);
  await emitEvent(
    input.account.outgoingWebhookUrl,
    {
      event: "dm_escalation",
      account: input.account.username,
      campaignId: "",
      campaignName: "",
      contactId: input.igsid,
      username: input.username,
      data: { escalation_id: row.id, channel: input.channel ?? "dm", message: input.message.slice(0, 2000), reason: input.reason, owner_question: input.ownerQuestion, draft: input.draft, url: notice.url },
    },
    input.workspaceId
  );
  const notified = { push, email, webhook: Boolean(input.account.outgoingWebhookUrl) };
  await prisma.escalation.update({ where: { id: row.id }, data: { notified: notified as Prisma.InputJsonValue } });
  return { id: row.id, notified };
}

export class EscalationError extends Error {
  constructor(
    public code: "not_found" | "not_open" | "window_closed" | "send_failed",
    message: string
  ) {
    super(message);
  }
}

/**
 * The owner's answer: sent in the thread, written on the person's journey,
 * and remembered as the owner said (the account's knowledge, a note on this
 * person only, or not at all).
 */
export async function answerEscalation(input: {
  workspaceId: string;
  id: string;
  text: string;
  remember: "account" | "person" | "none";
  actor: Parameters<typeof ownerChain>[0];
  userId: string;
  send?: (token: string, igUserId: string, igsid: string, text: string) => Promise<unknown>;
}): Promise<{ id: string; memory: { id: string; hold: string } | { refused: string } | null }> {
  const e = await prisma.escalation.findFirst({ where: { id: input.id, workspaceId: input.workspaceId } });
  if (!e) throw new EscalationError("not_found", "No escalation with that id");
  if (e.status !== "open") throw new EscalationError("not_open", `This was already ${e.status}.`);
  const account = await prisma.instagramAccount.findFirst({
    where: { id: e.instagramAccountId, workspaceId: input.workspaceId },
    select: { id: true, instagramId: true, accessToken: true },
  });
  if (!account) throw new EscalationError("not_found", "The account is no longer connected");
  const contact = await prisma.contact.findUnique({
    where: { instagramAccountId_igsid: { instagramAccountId: account.id, igsid: e.igsid } },
    select: { lastInboundAt: true },
  });
  if (!windowFromLastInbound(contact?.lastInboundAt).open) {
    throw new EscalationError("window_closed", "Instagram's 24 hours since their last message have passed, so a reply can't go now.");
  }
  const claimed = await prisma.escalation.updateMany({ where: { id: e.id, status: "open" }, data: { status: "answered" } });
  if (claimed.count === 0) throw new EscalationError("not_open", "This was answered a moment ago.");
  const text = input.text.trim();
  try {
    await (input.send ?? sendDirectMessage)(decryptToken(account.accessToken), account.instagramId, e.igsid, text);
  } catch (error) {
    await prisma.escalation.update({ where: { id: e.id }, data: { status: "open" } });
    throw new EscalationError("send_failed", error instanceof Error ? error.message : String(error));
  }
  const chain = ownerChain(input.actor, input.userId);
  const sentKey = `esc:${e.id}:sent`;
  await recordEvent({
    workspaceId: input.workspaceId,
    type: "message.sent",
    key: sentKey,
    occurredAt: new Date(),
    actor: input.actor.kind === "person" ? "owner" : `agent:${input.actor.agent}`,
    origin: "api",
    instagramAccountId: account.id,
    igsid: e.igsid,
    personId: e.personId,
    standalone: true,
    data: { text, by: "owner", escalation_id: e.id, actor_chain: chain },
  });

  let memory: Awaited<ReturnType<typeof writeMemory>> | null = null;
  if (input.remember !== "none") {
    const sentEvent = await prisma.journeyEvent.findUnique({ where: { workspaceId_key: { workspaceId: input.workspaceId, key: sentKey } }, select: { id: true } });
    memory = await writeMemory({
      workspaceId: input.workspaceId,
      instagramAccountId: account.id,
      personId: input.remember === "person" ? e.personId : null,
      kind: input.remember === "person" ? "fact" : "owner_answer",
      statement: text,
      question: e.message.split("\n").pop() ?? e.message,
      actorChain: chain,
      principal: input.remember === "person" && e.personId ? { kind: "person", ref: e.personId } : { kind: "organisation", ref: `account:${account.id}` },
      // The owner typed it in Slipnote; nothing outside this account was read.
      chainOfRead: [],
      evidenceRefs: [e.id, ...(e.eventId ? [e.eventId] : []), ...(sentEvent ? [sentEvent.id] : [])],
    });
  }
  await prisma.escalation.update({
    where: { id: e.id },
    data: {
      answer: text,
      rememberAs: input.remember,
      memoryRowId: memory && "id" in memory ? memory.id : null,
      answeredAt: new Date(),
      answeredBy: `user:${input.userId}`,
    },
  });
  await recordEvent({
    workspaceId: input.workspaceId,
    type: "escalation.answered",
    key: `esc:${e.id}:answered`,
    occurredAt: new Date(),
    actor: input.actor.kind === "person" ? "owner" : `agent:${input.actor.agent}`,
    origin: "api",
    instagramAccountId: account.id,
    igsid: e.igsid,
    personId: e.personId,
    parentKey: `esc:${e.id}:opened`,
    standalone: true,
    data: { escalation_id: e.id, status: "answered", answer: text, remember: input.remember, memory_id: memory && "id" in memory ? memory.id : null, actor_chain: chain },
  });
  return { id: e.id, memory };
}

export async function dismissEscalation(input: { workspaceId: string; id: string; actor: Parameters<typeof ownerChain>[0]; userId: string }) {
  const done = await prisma.escalation.updateMany({
    where: { id: input.id, workspaceId: input.workspaceId, status: "open" },
    data: { status: "dismissed", answeredAt: new Date(), answeredBy: `user:${input.userId}` },
  });
  if (done.count === 0) throw new EscalationError("not_open", "This is not open.");
  const e = await prisma.escalation.findUniqueOrThrow({ where: { id: input.id } });
  await recordEvent({
    workspaceId: input.workspaceId,
    type: "escalation.answered",
    key: `esc:${e.id}:answered`,
    occurredAt: new Date(),
    actor: input.actor.kind === "person" ? "owner" : `agent:${input.actor.agent}`,
    origin: "api",
    instagramAccountId: e.instagramAccountId,
    igsid: e.igsid,
    personId: e.personId,
    parentKey: `esc:${e.id}:opened`,
    standalone: true,
    data: { escalation_id: e.id, status: "dismissed", actor_chain: ownerChain(input.actor, input.userId) },
  });
  return { id: e.id };
}
