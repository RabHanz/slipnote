import { prisma } from "@/lib/db/client";
import { workspaceHas } from "@/lib/entitlements";
import { accountBrain } from "@/lib/knowledge/brain";
import { sendDirectMessage } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { emitEvent } from "@/lib/outgoing-webhook";
import { accountPrincipal, modelChain, PROMPT_VERSION } from "@/lib/person/actor";
import { assemble, loadRecord } from "@/lib/person/context";
import { writeMemory } from "@/lib/person/door";
import { openEscalation } from "@/lib/person/escalate";
import { contextOf } from "@/lib/posts/brief-store";
import { decideDm, type EscalationStyle } from "@/lib/smart/dm-answer";
import { recordUse } from "@/lib/smart/usage";
import { recordEvent } from "@/lib/spine/record";
import { formatError, LOG } from "./shared";

/*
 * The account's own answers to a DM that no campaign took: the smart answer
 * first, then the welcome (first contact) or the default reply (anyone else).
 */

const DAY_MS = 24 * 3600_000;
const ESCALATION_STYLES: readonly EscalationStyle[] = ["partial", "hold", "handoff"];
/** How many of our earlier messages the model sees, newest last. */
const RECENT_SENT = 10;
const PRODUCER = { provider: "slipnote", model: null, promptVersion: PROMPT_VERSION };

/** The welcome message, to someone writing for the first time, when the account has one switched on. */
export async function sendWelcome(instagramAccountId: string, userId: string): Promise<void> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { accessToken: true, welcomeMessageEnabled: true, welcomeMessage: true },
  });
  const text = account?.welcomeMessage?.trim();
  if (!account?.accessToken || !account.welcomeMessageEnabled || !text) return;
  try {
    await sendDirectMessage(decryptToken(account.accessToken), instagramAccountId, userId, text);
  } catch (error) {
    console.log(`${LOG} Welcome message not sent:`, formatError(error));
  }
}

/** The default reply, to someone who wrote before, at most once a day per person. */
export async function sendDefaultReply(instagramAccountId: string, userId: string): Promise<void> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: { id: true, accessToken: true, defaultReplyMessage: true },
  });
  const text = account?.defaultReplyMessage?.trim();
  if (!account?.accessToken || !text) return;
  const where = { instagramAccountId_igsid: { instagramAccountId: account.id, igsid: userId } };
  const contact = await prisma.contact.findUnique({ where, select: { lastDefaultReplyAt: true } });
  if (contact?.lastDefaultReplyAt && Date.now() - contact.lastDefaultReplyAt.getTime() < DAY_MS) return;
  try {
    await sendDirectMessage(decryptToken(account.accessToken), instagramAccountId, userId, text);
    await prisma.contact.update({ where, data: { lastDefaultReplyAt: new Date() } });
  } catch (error) {
    console.log(`${LOG} Default reply not sent:`, formatError(error));
  }
}

type Decision = NonNullable<Awaited<ReturnType<typeof decideDm>>>;

/**
 * The smart answer: lib/smart/dm-answer.ts sorts the message and writes the
 * reply from the account's own knowledge and the person's record. What the
 * person says about themselves is remembered (through the write door), anything
 * the owner must handle opens an escalation, and feedback goes out as a
 * dm_feedback webhook event.
 *
 * True when the message is handled: answered, held for the owner, or spam
 * (silence on purpose). False lets the welcome or default reply go instead.
 */
export async function sendSmartDmAnswer(
  instagramAccountId: string,
  userId: string,
  text: string,
  messageId?: string
): Promise<boolean> {
  const account = await prisma.instagramAccount.findUnique({
    where: { instagramId: instagramAccountId },
    select: {
      id: true,
      accessToken: true,
      name: true,
      username: true,
      brandVoice: true,
      escalationReply: true,
      smartDmAnswersEnabled: true,
      workspaceId: true,
      outgoingWebhookUrl: true,
    },
  });
  if (!account?.smartDmAnswersEnabled || !account.accessToken) return false;
  if (!(await workspaceHas(account.workspaceId, "smart_replies"))) return false;

  // This account's record of the person: the thread both ways, what we sent, what they did, what is remembered.
  const record = await loadRecord({ workspaceId: account.workspaceId, instagramAccountId: account.id, igsid: userId }).catch(
    (error: unknown) => {
      console.log(`${LOG} Person record not read:`, formatError(error));
      return null;
    }
  );
  const context = record ? assemble(record, text) : null;
  const recent = (record?.events ?? [])
    .filter((e) => e.type === "message.sent")
    .map((e) => String((e.data as { text?: string }).text ?? ""))
    .slice(-RECENT_SENT);
  const eventKey = messageId ? `msg:${messageId}` : null;
  const personId = record?.personId ?? null;
  const username = record?.username ?? null;

  // The post they last commented on: what a DM is often about. Without its brief the answer is as before.
  const lastComment = [...(record?.events ?? [])].reverse().find((e) => e.type === "comment.received" && e.mediaPermalink);
  const brief = lastComment
    ? await prisma.postBrief.findFirst({ where: { instagramAccountId: account.id, permalink: lastComment.mediaPermalink } }).catch(() => null)
    : null;

  // Knowledge, procedures and tools are this account's own; nothing crosses from another account.
  const brain = await accountBrain(account, text, { personId, igsid: userId, username, eventKey, dryRun: false });
  let decision: Decision | null = null;
  try {
    decision = await decideDm({
      text,
      brand: account.name?.trim() || `@${account.username}`,
      brandVoice: account.brandVoice,
      ...brain,
      recent,
      context,
      post: brief ? contextOf(brief) : null,
      onUsage: (usage) => void recordUse(account, "dm", eventKey ?? userId, usage),
      style: ESCALATION_STYLES.includes(account.escalationReply as EscalationStyle)
        ? (account.escalationReply as EscalationStyle)
        : "partial",
    });
  } catch (error) {
    console.log(`${LOG} DM decision failed:`, formatError(error));
  }

  // Every decision is logged, answered or not, with the record rows it read.
  await prisma.operationalEvent
    .create({
      data: {
        workspaceId: account.workspaceId,
        source: "WORKER",
        level: decision?.escalate ? "WARNING" : "INFO",
        message: `DM ${decision?.category ?? "undecided"}: ${decision?.reply ? "answered" : "no reply"}${decision?.escalate ? `, owner asked (${decision.escalate.reason})` : ""}`,
        payload: {
          instagramAccountId,
          userId,
          message: text.slice(0, 1000),
          decision,
          context: context ? { used: context.used, dropped: context.dropped } : null,
        },
      },
    })
    .catch(() => undefined);
  if (!decision) return false;
  if (decision.category === "spam") return true;

  if (personId && decision.facts?.length) await rememberFacts(account, personId, eventKey, text, decision);

  const sent = decision.reply ? await sendAnswer(account, instagramAccountId, userId, eventKey, personId, decision) : null;

  if (decision.escalate) {
    await openEscalation({
      workspaceId: account.workspaceId,
      account: { id: account.id, username: account.username, name: account.name, outgoingWebhookUrl: account.outgoingWebhookUrl },
      igsid: userId,
      username,
      personId,
      eventKey,
      message: text,
      reason: decision.escalate.reason,
      ownerQuestion: decision.escalate.ownerQuestion,
      draft: decision.escalate.draft,
      sentMeanwhile: sent,
      context: context?.used ?? { events: [], memory: [] },
      receivedAt: new Date(),
    }).catch((error: unknown) => console.log(`${LOG} Escalation not opened:`, formatError(error)));
    // Held for the owner: the default reply must not go out in its place.
    return true;
  }
  if (decision.category === "feedback") {
    await emitEvent(
      account.outgoingWebhookUrl,
      {
        event: "dm_feedback",
        account: account.username,
        campaignId: "",
        campaignName: "",
        contactId: userId,
        username,
        data: { message: text.slice(0, 2000), reply: decision.reply },
      },
      account.workspaceId
    );
  }
  return Boolean(sent);
}

type AnsweringAccount = { id: string; workspaceId: string; accessToken: string };

/**
 * What the person said about themselves, as notes on this person only. Their
 * message is the evidence; a tool's output counts as outside content, so notes
 * that leaned on a tool wait for the owner (the write door's fence).
 */
async function rememberFacts(
  account: AnsweringAccount,
  personId: string,
  eventKey: string | null,
  text: string,
  decision: Decision
): Promise<void> {
  const evidence = eventKey
    ? await prisma.journeyEvent.findUnique({
        where: { workspaceId_key: { workspaceId: account.workspaceId, key: eventKey } },
        select: { id: true },
      })
    : null;
  const toolReads = (decision.evidence?.tools ?? [])
    .filter((t) => t.status === "ok")
    .map((t) => ({ kind: "outside-web", ref: `tool:${t.tool}` }));
  for (const fact of decision.facts ?? []) {
    await writeMemory({
      workspaceId: account.workspaceId,
      instagramAccountId: account.id,
      personId,
      kind: fact.kind,
      statement: fact.statement,
      quote: fact.quote,
      sourceText: text,
      actorChain: modelChain(account.id),
      principal: { kind: "person", ref: personId },
      producer: PRODUCER,
      chainOfRead: [{ kind: "customer-message", ref: eventKey ?? "unknown" }, ...toolReads],
      evidenceRefs: evidence ? [evidence.id] : [],
    }).catch((error: unknown) => console.log(`${LOG} Memory not written:`, formatError(error)));
  }
}

/** Sends the model's reply and records it with its evidence. The reply's text when it went out, else null. */
async function sendAnswer(
  account: AnsweringAccount,
  instagramAccountId: string,
  userId: string,
  eventKey: string | null,
  personId: string | null,
  decision: Decision
): Promise<string | null> {
  const reply = decision.reply!;
  // Once the DM is out it counts as sent, even if recording it fails.
  let sent: string | null = null;
  try {
    await sendDirectMessage(decryptToken(account.accessToken), instagramAccountId, userId, reply);
    sent = reply;
    await recordEvent({
      workspaceId: account.workspaceId,
      type: "message.sent",
      key: `${eventKey ?? `dm:${userId}:${Date.now()}`}:answer`,
      occurredAt: new Date(),
      actor: "agent:slipnote-dm",
      origin: "worker",
      instagramAccountId: account.id,
      igsid: userId,
      personId,
      parentKey: eventKey,
      standalone: true,
      data: {
        text: reply,
        by: "model",
        category: decision.category,
        learned_from: decision.learnedFrom ?? null,
        // The action record's evidence: which source and version, which skills, which tools.
        evidence: decision.evidence ?? null,
        actor_chain: modelChain(account.id),
        principal: accountPrincipal(account.id),
        producer: PRODUCER,
      },
    });
  } catch (error) {
    console.log(`${LOG} DM answer not sent:`, formatError(error));
  }
  return sent;
}
