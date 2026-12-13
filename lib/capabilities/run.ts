import { z } from "zod";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { workspaceHas } from "@/lib/entitlements";
import {
  CapabilityError,
  dataOf,
  errorFromBody,
  type Capability,
  type CapabilityContext,
  type HandlerResult,
} from "./core";
import { getCapability } from "./registry";
import { notifyWorkspace } from "@/lib/notify";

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

export const HOLD_TTL_MS = 24 * 60 * 60 * 1000;
const REASON_MAX = 280;

function agentOf(ctx: CapabilityContext) {
  return ctx.actor.kind === "agent" ? ctx.actor : null;
}

/** Turn zod's first issue into a typed invalid_input error. */
export function validate<S extends z.ZodType>(cap: Capability<S>, input: unknown): z.infer<S> {
  const parsed = cap.input.safeParse(input ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path?.join(".");
    throw new CapabilityError("invalid_input", `${field ? `${field}: ` : ""}${issue?.message ?? "Invalid request"}`, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return parsed.data;
}

async function recordAction(
  ctx: CapabilityContext,
  cap: Capability,
  outcome: "ok" | "held" | "dry_run" | "refused",
  reason: string | null,
  entity: { type: string; id: string } | null
) {
  const agent = agentOf(ctx);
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

function entityFor(cap: Capability, input: unknown, data: unknown) {
  if (cap.entity) return cap.entity(input as never, data);
  return null;
}

/**
 * The single entry point. Every adapter (UI routes, /api/v1, /mcp, the CLI
 * through /mcp) calls this, so scopes, plans, holds, dry runs, idempotency and
 * provenance behave the same for everyone.
 */
export async function runCapability(
  name: string,
  ctx: CapabilityContext,
  rawInput: unknown,
  opts: RunOptions = {}
): Promise<RunResult> {
  const cap = getCapability(name);
  if (!cap) throw new CapabilityError("not_found", `No capability named ${name}`);
  const agent = agentOf(ctx);
  const writes = cap.scope !== "read";

  if (agent) {
    if (cap.humanOnly) throw new CapabilityError("human_only", cap.humanOnly);
    if (!agent.scopes.includes(cap.scope)) {
      throw new CapabilityError("insufficient_scope", `This needs the '${cap.scope}' scope; this key has ${agent.scopes.join(", ") || "none"}.`, {
        required_scope: cap.scope,
      });
    }
  }
  if (cap.feature && !(await workspaceHas(ctx.workspaceId, cap.feature))) {
    throw new CapabilityError("plan_required", "Your plan does not include this feature.", { feature: cap.feature });
  }

  const input = validate(cap, rawInput);
  const reason = opts.reason?.trim().slice(0, REASON_MAX) || null;
  if (agent && writes && !reason) {
    throw new CapabilityError("reason_required", "Every write needs a short 'reason'.");
  }

  if (writes && opts.dryRun) {
    const preview = cap.preview ? await cap.preview(ctx, input) : input;
    await recordAction(ctx, cap, "dry_run", reason, entityFor(cap, input, null));
    return {
      kind: "dry_run",
      status: 200,
      body: { success: true, dry_run: true, data: { capability: cap.tool, input, preview, would_hold: Boolean(agent && cap.hold) } },
    };
  }

  if (agent && cap.hold && !opts.fromHold) {
    const preview = cap.preview ? await cap.preview(ctx, input) : input;
    const hold = await prisma.heldAction.create({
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
    await recordAction(ctx, cap, "held", reason, entityFor(cap, input, null));
    void notifyWorkspace(ctx.workspaceId, "holds", {
      title: `${agent.agent} needs you`,
      body: `${cap.title}${reason ? `: ${reason}` : ""}. Nothing happens until you confirm.`,
      url: `/settings/agents?hold=${hold.id}`,
      tag: `hold-${hold.id}`,
    });
    return {
      kind: "held",
      status: 202,
      body: {
        success: true,
        held: true,
        data: {
          hold_id: hold.id,
          capability: cap.tool,
          preview,
          expires_at: hold.expiresAt.toISOString(),
          next_step: `Nothing has happened yet. Show the preview, then call confirm_hold with hold_id "${hold.id}" to run it, or cancel_hold to drop it.`,
        },
      },
    };
  }

  // Idempotency: agents must key every side effect; people may (the UI's double click).
  const key = opts.idempotencyKey?.trim() || null;
  if (agent && cap.sideEffect && !key && !opts.fromHold) {
    throw new CapabilityError("idempotency_key_required", "This sends something; pass an idempotency_key.");
  }
  let recordId: string | null = null;
  if (key && writes) {
    try {
      recordId = (
        await prisma.idempotencyRecord.create({
          data: { workspaceId: ctx.workspaceId, key, capability: cap.name },
        })
      ).id;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      const prior = await prisma.idempotencyRecord.findUnique({
        where: { workspaceId_key: { workspaceId: ctx.workspaceId, key } },
      });
      if (prior?.capability !== cap.name) {
        throw new CapabilityError("conflict", "This idempotency_key was already used for a different action.");
      }
      if (prior.status !== "done") throw new CapabilityError("in_progress", "The first call with this key is still running.");
      return { kind: "json", status: prior.httpStatus ?? 200, body: { ...(prior.response as object), replayed: true } };
    }
  }

  let result: HandlerResult;
  try {
    result = await cap.handler(ctx, input);
    if (result.kind === "json" && result.status >= 400) throw errorFromBody(result.status, result.body);
  } catch (error) {
    // Free the key: nothing was sent, so a retry with the same key must be allowed to run.
    if (recordId) await prisma.idempotencyRecord.delete({ where: { id: recordId } }).catch(() => {});
    if (error instanceof CapabilityError && agent && writes) {
      await recordAction(ctx, cap, "refused", reason, entityFor(cap, input, null)).catch(() => {});
    }
    throw error;
  }

  if (recordId) {
    await prisma.idempotencyRecord.update({
      where: { id: recordId },
      data: {
        status: "done",
        httpStatus: result.status,
        response: (result.kind === "json" ? result.body : { raw: true }) as Prisma.InputJsonValue,
      },
    });
  }
  if (agent && writes) {
    const data = result.kind === "json" ? dataOf(result.body) : null;
    await recordAction(ctx, cap, "ok", reason, entityFor(cap, input, data));
  }
  return result;
}

