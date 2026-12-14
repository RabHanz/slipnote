import type * as z from "zod";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { workspaceHas } from "@/lib/entitlements";
import { notifyWorkspace } from "@/lib/notify";
import {
  CapabilityError,
  dataOf,
  errorFromBody,
  type Capability,
  type CapabilityContext,
  type HandlerResult,
} from "./core";
import { getCapability } from "./registry";

export type RunOptions = {
  /** Why the agent is doing this. Required on every agent write; shown beside the row. */
  reason?: string | null;
  /** Validate and preview, change nothing. */
  dryRun?: boolean;
  /** One per intended side effect, so a retry never sends twice. */
  idempotencyKey?: string | null;
  /** Set only by confirm_hold: run the held action for real. */
  fromHold?: string;
};

export type RunResult =
  | HandlerResult
  | { kind: "held"; status: 202; body: unknown }
  | { kind: "dry_run"; status: 200; body: unknown };

/** How long a held action waits for its confirm. */
export const HOLD_TTL_MS = 24 * 60 * 60 * 1000;
const REASON_MAX = 280;

type Agent = Extract<CapabilityContext["actor"], { kind: "agent" }>;
type Outcome = "ok" | "held" | "dry_run" | "refused";
type Entity = { type: string; id: string } | null;

/** One call in progress: who makes it, to what, with which validated input and reason. */
type Call = { cap: Capability; ctx: CapabilityContext; agent: Agent | null; input: unknown; reason: string | null };

/** The input checked against the capability's schema; the first problem names its field, and every problem is listed. */
export function validate<S extends z.ZodType>(cap: Capability<S>, input: unknown): z.infer<S> {
  const parsed = cap.input.safeParse(input ?? {});
  if (parsed.success) return parsed.data;
  const { issues } = parsed.error;
  const field = issues[0]?.path?.join(".");
  throw new CapabilityError("invalid_input", `${field ? `${field}: ` : ""}${issues[0]?.message ?? "Invalid request"}`, {
    issues: issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  });
}

/** The thing a call touched, for the agent log; on dry runs, holds and refusals only the input can say. */
function entityOf(cap: Capability, input: unknown, replyData: unknown): Entity {
  return cap.entity ? cap.entity(input as never, replyData) : null;
}

/** An agent's call goes in the workspace's agent log (Settings → Agents). People's calls don't. */
async function logAgentCall({ cap, ctx, agent, reason }: Call, outcome: Outcome, entity: Entity): Promise<void> {
  if (!agent) return;
  await prisma.agentAction.create({
    data: {
      workspaceId: ctx.workspaceId,
      apiKeyId: agent.keyId,
      agent: agent.agent,
      client: agent.client,
      capability: cap.name,
      entityType: entity?.type ?? null,
      entityId: entity?.id ?? null,
      reason,
      outcome,
    },
  });
}

/** Refuse what this caller may not do at all: a human-only capability or a missing scope for a key, a feature outside the plan for anyone. */
async function checkAllowed(cap: Capability, ctx: CapabilityContext, agent: Agent | null): Promise<void> {
  if (agent) {
    if (cap.humanOnly) throw new CapabilityError("human_only", cap.humanOnly);
    if (!agent.scopes.includes(cap.scope)) {
      const has = agent.scopes.join(", ") || "none";
      throw new CapabilityError("insufficient_scope", `This needs the '${cap.scope}' scope; this key has ${has}.`, {
        required_scope: cap.scope,
      });
    }
  }
  if (cap.feature && !(await workspaceHas(ctx.workspaceId, cap.feature))) {
    throw new CapabilityError("plan_required", "Your plan does not include this feature.", { feature: cap.feature });
  }
}

async function previewOf({ cap, ctx, input }: Call): Promise<unknown> {
  return cap.preview ? cap.preview(ctx, input as never) : input;
}

/** Validate and preview a write without running it. */
async function dryRun(call: Call): Promise<RunResult> {
  const { cap, agent, input } = call;
  const preview = await previewOf(call);
  await logAgentCall(call, "dry_run", entityOf(cap, input, null));
  return {
    kind: "dry_run",
    status: 200,
    body: { success: true, dry_run: true, data: { capability: cap.tool, input, preview, would_hold: Boolean(agent && cap.hold) } },
  };
}

/** Park an agent's action until a person confirms it: stored for a day, the workspace told, nothing run. */
async function hold(call: Call, agent: Agent): Promise<RunResult> {
  const { cap, ctx, input, reason } = call;
  const preview = await previewOf(call);
  const held = await prisma.heldAction.create({
    data: {
      workspaceId: ctx.workspaceId,
      apiKeyId: agent.keyId,
      agent: agent.agent,
      client: agent.client,
      capability: cap.name,
      input: input as Prisma.InputJsonValue,
      preview: (preview ?? null) as Prisma.InputJsonValue,
      reason,
      expiresAt: new Date(Date.now() + HOLD_TTL_MS),
    },
  });
  await logAgentCall(call, "held", entityOf(cap, input, null));
  // Not awaited: a slow or failed push mustn't hold up the agent's reply.
  void notifyWorkspace(ctx.workspaceId, "holds", {
    title: `${agent.agent} needs you`,
    body: `${cap.title}${reason ? `: ${reason}` : ""}. Nothing happens until you confirm.`,
    url: `/settings/agents?hold=${held.id}`,
    tag: `hold-${held.id}`,
  });
  return {
    kind: "held",
    status: 202,
    body: {
      success: true,
      held: true,
      data: {
        hold_id: held.id,
        capability: cap.tool,
        preview,
        expires_at: held.expiresAt.toISOString(),
        next_step: `Nothing has happened yet. Show the preview, then call confirm_hold with hold_id "${held.id}" to run it, or cancel_hold to drop it.`,
      },
    },
  };
}

const isDuplicateKey = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/**
 * Claim an idempotency key for this write. Returns the claim's id, or the first
 * call's stored reply when the key was already used for this same capability.
 */
async function claimKey({ cap, ctx }: Call, key: string): Promise<{ claimId: string } | { replay: RunResult }> {
  try {
    const claim = await prisma.idempotencyRecord.create({ data: { workspaceId: ctx.workspaceId, key, capability: cap.name } });
    return { claimId: claim.id };
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
  const first = await prisma.idempotencyRecord.findUnique({ where: { workspaceId_key: { workspaceId: ctx.workspaceId, key } } });
  if (first?.capability !== cap.name) {
    throw new CapabilityError("conflict", "This idempotency_key was already used for a different action.");
  }
  if (first.status !== "done") throw new CapabilityError("in_progress", "The first call with this key is still running.");
  return { replay: { kind: "json", status: first.httpStatus ?? 200, body: { ...(first.response as object), replayed: true } } };
}

/**
 * The single entry point. Every adapter (the app's routes, /api/v1, /mcp, and
 * the CLI through /mcp) calls this, so scopes, plans, holds, dry runs,
 * idempotency and the agent log work the same for every caller.
 */
export async function runCapability(name: string, ctx: CapabilityContext, rawInput: unknown, opts: RunOptions = {}): Promise<RunResult> {
  const cap = getCapability(name);
  if (!cap) throw new CapabilityError("not_found", `No capability named ${name}`);
  const agent = ctx.actor.kind === "agent" ? ctx.actor : null;
  await checkAllowed(cap, ctx, agent);

  const writes = cap.scope !== "read";
  const call: Call = { cap, ctx, agent, input: validate(cap, rawInput), reason: opts.reason?.trim().slice(0, REASON_MAX) || null };
  if (agent && writes && !call.reason) throw new CapabilityError("reason_required", "Every write needs a short 'reason'.");

  if (writes && opts.dryRun) return dryRun(call);
  if (agent && cap.hold && !opts.fromHold) return hold(call, agent);

  // Agents must key every side effect; people may (the UI's double click), and a confirmed hold already ran its checks.
  const key = opts.idempotencyKey?.trim() || null;
  if (agent && cap.sideEffect && !key && !opts.fromHold) {
    throw new CapabilityError("idempotency_key_required", "This sends something; pass an idempotency_key.");
  }
  let claimId: string | null = null;
  if (key && writes) {
    const claimed = await claimKey(call, key);
    if ("replay" in claimed) return claimed.replay;
    claimId = claimed.claimId;
  }

  let result: HandlerResult;
  try {
    result = await cap.handler(ctx, call.input as never);
    if (result.kind === "json" && result.status >= 400) throw errorFromBody(result.status, result.body);
  } catch (error) {
    // Nothing was done, so free the key: a retry with it must be allowed to run.
    if (claimId) await prisma.idempotencyRecord.delete({ where: { id: claimId } }).catch(() => {});
    if (error instanceof CapabilityError && agent && writes) {
      await logAgentCall(call, "refused", entityOf(cap, call.input, null)).catch(() => {});
    }
    throw error;
  }

  if (claimId) {
    await prisma.idempotencyRecord.update({
      where: { id: claimId },
      data: { status: "done", httpStatus: result.status, response: (result.kind === "json" ? result.body : { raw: true }) as Prisma.InputJsonValue },
    });
  }
  if (agent && writes) await logAgentCall(call, "ok", entityOf(cap, call.input, result.kind === "json" ? dataOf(result.body) : null));
  return result;
}
