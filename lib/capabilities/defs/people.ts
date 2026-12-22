import { z } from "zod";
import { publishEvent } from "@/lib/webhooks";
import { prisma } from "@/lib/db/client";
import { answerEscalation, dismissEscalation, EscalationError } from "@/lib/person/escalate";
import { findPersonId, personView } from "@/lib/person/record";
import { splitPerson } from "@/lib/spine/person";
import { CapabilityError, DESTRUCTIVE, READ, SEND, UPDATE, defineCapability, json, q } from "../core";

/**
 * The person record: the 360 view, the owner's escalations, and memory with
 * the owner's controls (SDTS V5 9.1, 31.17). One layer for the app, the API,
 * MCP and the CLI.
 */
const toCapError = (error: unknown): never => {
  if (error instanceof EscalationError) {
    throw new CapabilityError(error.code === "not_found" ? "not_found" : "invalid_input", error.message);
  }
  throw error;
};

export const peopleCapabilities = [
  defineCapability({
    name: "people.get",
    tool: "get_person",
    area: "People",
    title: "A person's whole record",
    description:
      "One person across every account and channel: identities, every touch (comments, DMs both ways, taps, clicks, leads, sales), the conversation in order with who typed each of our lines and why it says what it says, what is remembered about them with its source and tier, escalations, and insights: a summary, their stage and intent with the events behind each, and a next best action as a plan. Insights are written rules, labelled hypotheses. Find them by person_id, username, email, or contact_id with instagramAccountId; instagramAccountId alone narrows it to that account's view.",
    scope: "read",
    rest: { method: "GET", path: "/people/{id}" },
    input: z.object({ id: z.string().min(1).describe("person_id, or 'find' to look up by the other fields"), username: q(), email: q(), contact_id: q(), instagramAccountId: q() }),
    annotations: READ,
    handler: async (ctx, input) => {
      const personId = await findPersonId(ctx.workspaceId, { ...input, person_id: input.id === "find" ? undefined : input.id });
      if (!personId) throw new CapabilityError("not_found", "Nobody by that id or name has commented, written or converted yet.");
      if (input.instagramAccountId) {
        const own = await prisma.instagramAccount.findFirst({ where: { id: input.instagramAccountId, workspaceId: ctx.workspaceId }, select: { id: true } });
        if (!own) throw new CapabilityError("not_found", "No such account in this workspace.");
      }
      return json({ success: true, data: await personView(ctx.workspaceId, personId, input.instagramAccountId ?? null) });
    },
  }),
  defineCapability({
    name: "people.split",
    tool: "split_person",
    area: "People",
    title: "Undo a merge of two people",
    description:
      "Separate a person who was matched to someone else by a shared username, email or phone: their identities, events, memory and escalations go back exactly as the merge moved them, and the pair is never matched again by rule. Give the absorbed person's id (identity_trail on get_person).",
    scope: "write",
    rest: { method: "POST", path: "/people/{id}/split" },
    input: z.object({ id: z.string().min(1).describe("The absorbed person's id") }),
    annotations: UPDATE,
    hold: true,
    entity: (input) => ({ type: "person", id: input.id }),
    handler: async (ctx, input) => {
      const by = ctx.actor.kind === "person" ? "owner" : (`agent:${ctx.actor.agent}` as const);
      const out = await splitPerson(ctx.workspaceId, input.id, by).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) }));
      if (!out.ok) throw new CapabilityError("invalid_input", out.reason);
      return json({ success: true, data: { person_id: input.id, split_from: out.from } });
    },
  }),
  defineCapability({
    name: "escalations.list",
    tool: "list_escalations",
    area: "People",
    title: "People waiting on you",
    description:
      "DMs where the owner's input is needed (sensitive, unknown answer, deal, complaint, stuck after the guide), newest first, with their words, why, what is needed from you, the drafted reply, what was already sent and, while open, a read of the person (summary, stage, intent, next best action; rules, labelled hypotheses). Default status: open.",
    scope: "read",
    rest: { method: "GET", path: "/escalations" },
    input: z.object({ status: z.enum(["open", "answered", "dismissed", "all"]).optional(), instagramAccountId: q() }),
    annotations: READ,
    handler: async (ctx, input) => {
      const status = input.status ?? "open";
      const rows = await prisma.escalation.findMany({
        where: { workspaceId: ctx.workspaceId, ...(status === "all" ? {} : { status }), ...(input.instagramAccountId ? { instagramAccountId: input.instagramAccountId } : {}) },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      const now = Date.now();
      // An open one carries a read of the person from their record, so the owner answers knowing who it is.
      const data = await Promise.all(
        rows.map(async (r) => ({
          ...r,
          window_open: r.expiresAt.getTime() > now,
          person: r.status === "open" && r.personId ? (await personView(ctx.workspaceId, r.personId, r.instagramAccountId)).insights : null,
        }))
      );
      return json({ success: true, data });
    },
  }),
  defineCapability({
    name: "escalations.answer",
    tool: "answer_escalation",
    area: "People",
    title: "Answer a person who is waiting on you",
    description:
      "Send your answer in their DM thread (inside Instagram's 24 hours) and decide what is remembered: remember 'account' (default) makes it knowledge the account answers from next time anyone asks the same, 'person' keeps it as a note on this person only, 'none' keeps nothing.",
    scope: "send",
    rest: { method: "POST", path: "/escalations/{id}" },
    input: z.object({ id: z.string().min(1), text: z.string().trim().min(1).max(1000), remember: z.enum(["account", "person", "none"]).default("account") }),
    annotations: SEND,
    sideEffect: true,
    entity: (input) => ({ type: "escalation", id: input.id }),
    handler: async (ctx, input) => {
      const out = await answerEscalation({ workspaceId: ctx.workspaceId, id: input.id, text: input.text, remember: input.remember, actor: ctx.actor, userId: ctx.userId }).catch(toCapError);
      return json({ success: true, data: out });
    },
  }),
  defineCapability({
    name: "escalations.dismiss",
    tool: "dismiss_escalation",
    area: "People",
    title: "Set an escalation aside",
    description: "Close an escalation without sending anything (you answered in Instagram yourself, or nothing is needed).",
    scope: "write",
    rest: { method: "POST", path: "/escalations/{id}/dismiss" },
    input: z.object({ id: z.string().min(1) }),
    annotations: UPDATE,
    entity: (input) => ({ type: "escalation", id: input.id }),
    handler: async (ctx, input) => json({ success: true, data: await dismissEscalation({ workspaceId: ctx.workspaceId, id: input.id, actor: ctx.actor, userId: ctx.userId }).catch(toCapError) }),
  }),
  defineCapability({
    name: "memory.list",
    tool: "list_memory",
    area: "People",
    title: "What is remembered",
    description:
      "Every memory row, live or closed, with who said it, its tier (B the owner, D the person's own words, E a reading), its evidence and its hold. person_id for one person; without it, the account's knowledge (the owner's answers and rulings).",
    scope: "read",
    rest: { method: "GET", path: "/memory" },
    input: z.object({ person_id: q(), instagramAccountId: q(), include_closed: z.enum(["true", "false"]).optional() }),
    annotations: READ,
    handler: async (ctx, input) => {
      const rows = await prisma.memoryRow.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          personId: input.person_id ?? null,
          ...(input.instagramAccountId ? { instagramAccountId: input.instagramAccountId } : {}),
          ...(input.include_closed === "true" ? {} : { validTo: null }),
        },
        orderBy: { recordedAt: "desc" },
        take: 300,
      });
      return json({ success: true, data: rows });
    },
  }),
  defineCapability({
    name: "memory.update",
    tool: "update_memory",
    area: "People",
    title: "Forget, withhold or release a memory row",
    description:
      "The owner's controls: 'forget' closes the row for good (kept as a tombstone so nothing brings it back), 'withhold' leaves it out until released, 'release' uses it again (also how a held row the door set aside is accepted).",
    scope: "write",
    rest: { method: "PATCH", path: "/memory/{id}" },
    input: z.object({ id: z.string().min(1), action: z.enum(["forget", "withhold", "release"]) }),
    annotations: DESTRUCTIVE,
    humanOnly: "Only the owner, signed in, can forget or withhold memory (SDTS V5 31.17: the same words from anyone else close nothing).",
    entity: (input) => ({ type: "memory", id: input.id }),
    handler: async (ctx, input) => {
      const row = await prisma.memoryRow.findFirst({ where: { id: input.id, workspaceId: ctx.workspaceId }, select: { id: true, validTo: true } });
      if (!row) throw new CapabilityError("not_found", "No memory row with that id.");
      if (row.validTo) throw new CapabilityError("invalid_input", "This row is already closed.");
      const by = `user:${ctx.userId}`;
      const data =
        input.action === "forget"
          ? { validTo: new Date(), closedBy: `forgotten by ${by}`, statement: "(forgotten)", question: null, quoteRef: null }
          : input.action === "withhold"
            ? { hold: "withheld", holdBy: by, holdAt: new Date() }
            : { hold: "none", holdBy: by, holdAt: new Date() };
      await prisma.memoryRow.updateMany({ where: { id: row.id, workspaceId: ctx.workspaceId }, data });
      // A downstream copy (Keptsight) must forget and withhold too: the feed carries the owner's act, never the forgotten words.
      await publishEvent(ctx.workspaceId, "memory.updated", {
        memory_id: row.id,
        contract: "sdts.v5.memory_row",
        action: input.action,
        actor_chain: [{ kind: "operator", ref: by, via: "slipnote", verified: "token" }],
        at: new Date().toISOString(),
      });
      return json({ success: true, data: { id: row.id, action: input.action } });
    },
  }),
];
