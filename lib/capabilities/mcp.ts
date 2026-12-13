import { randomBytes } from "node:crypto";
import { z } from "zod";
import { CapabilityError, type Capability, type CapabilityContext } from "./core";
import { agentCapabilitiesList, getCapabilityByTool } from "./registry";
import { runCapability } from "./run";

/**
 * MCP over Streamable HTTP, stateless: every POST carries one JSON-RPC message
 * (or a batch) and gets a JSON reply. Tools are generated from the capability
 * registry, so there is no tool an agent has that the app lacks, or the reverse.
 */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SERVER_VERSION = "1.0.0";

export const INSTRUCTIONS = `Slipnote: Instagram comment-to-DM campaigns. A person comments a keyword on a post, Slipnote replies and sends them a DM (a "note") with the link or file they asked for.

How to work here well:
- Start with get_summary (what happened this week and what needs the owner), list_keywords and get_funnel (comments, notes sent, link opens, emails per keyword).
- To make a campaign, draft_automation turns one sentence into fields; then call create_automation with dry_run: true to check it, and again without dry_run.
- Every write takes a short 'reason'. The app shows it beside the row: "Added by <agent> through <client>: <reason>".
- Deletes, broadcasts, disconnecting an account and team changes are held: the call returns a hold_id and an exact preview, and nothing happens until confirm_hold. Show the person the preview before confirming. cancel_hold drops it.
- Anything that sends (send_dm, send_broadcast) needs an idempotency_key: reuse the same key when you retry, and it will never send twice.
- Instagram lets you DM a person only within 24 hours of their last message. Outside it you get code window_closed; do not retry until they write again.
- Deleted campaigns stay in list_deleted_automations for 30 days; restore_automation brings one back.
- Errors carry a code and a next_step. Follow the next_step.`;

const META = {
  reason: { type: "string", maxLength: 280, description: "Why you are doing this, in a few words. Required on writes; shown to the person." },
  dry_run: { type: "boolean", description: "Validate and preview only. Changes nothing." },
  idempotency_key: { type: "string", maxLength: 200, description: "Unique per intended send. Reuse it on retry." },
};

export function toolSchema(cap: Capability): Record<string, unknown> {
  const schema = z.toJSONSchema(cap.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete schema.$schema;
  const properties = { ...((schema.properties as Record<string, unknown>) ?? {}) };
  if (cap.scope !== "read") {
    properties.reason = META.reason;
    properties.dry_run = META.dry_run;
    if (cap.sideEffect) properties.idempotency_key = META.idempotency_key;
  }
  const required = [...((schema.required as string[]) ?? [])];
  if (cap.scope !== "read") required.push("reason");
  if (cap.sideEffect) required.push("idempotency_key");
  return { ...schema, type: "object", properties, required };
}

export function toolList() {
  return agentCapabilitiesList().map((cap) => ({
    name: cap.tool,
    title: cap.title,
    description: `${cap.description}${cap.hold ? " (Held: returns a preview and a hold_id; runs only on confirm_hold.)" : ""} Scope: ${cap.scope}.`,
    inputSchema: toolSchema(cap),
    annotations: { title: cap.title, ...cap.annotations },
  }));
}

type RpcMessage = { jsonrpc: "2.0"; id?: string | number | null; method?: string; params?: Record<string, unknown> };

function rpcError(id: RpcMessage["id"], code: number, message: string) {
  return { jsonrpc: "2.0" as const, id: id ?? null, error: { code, message } };
}

export function sessionIdFor(clientName: string) {
  return `${randomBytes(12).toString("base64url")}.${Buffer.from(clientName.slice(0, 60)).toString("base64url")}`;
}

/** The client's name rides in the session id (a label, not a credential: the bearer key is the credential). */
export function clientFromSession(sessionId: string | null): string | null {
  const label = sessionId?.split(".")[1];
  if (!label) return null;
  try {
    return Buffer.from(label, "base64url").toString("utf8") || null;
  } catch {
    return null;
  }
}

async function callTool(ctx: CapabilityContext, params: Record<string, unknown>) {
  const cap = typeof params.name === "string" ? getCapabilityByTool(params.name) : undefined;
  if (!cap || cap.humanOnly) {
    const error = new CapabilityError("not_found", `No tool named ${String(params.name)}. Call tools/list.`);
    return { content: [{ type: "text", text: JSON.stringify(error.toBody()) }], structuredContent: error.toBody(), isError: true };
  }
  const { reason, dry_run, idempotency_key, ...input } = (params.arguments as Record<string, unknown>) ?? {};
  try {
    const result = await runCapability(cap.name, ctx, input, {
      reason: typeof reason === "string" ? reason : null,
      dryRun: dry_run === true,
      idempotencyKey: typeof idempotency_key === "string" ? idempotency_key : null,
    });
    if (result.kind === "raw") {
      return { content: [{ type: "text", text: result.body }], isError: false };
    }
    const body = result.body as Record<string, unknown>;
    return { content: [{ type: "text", text: JSON.stringify(body) }], structuredContent: body, isError: false };
  } catch (error) {
    const typed = error instanceof CapabilityError ? error : new CapabilityError("internal", "Something failed on our side.");
    if (!(error instanceof CapabilityError)) console.error("[mcp] tool error:", error);
    return { content: [{ type: "text", text: JSON.stringify(typed.toBody()) }], structuredContent: typed.toBody(), isError: true };
  }
}

/** One JSON-RPC message → its reply, or null for a notification. */
export async function handleRpc(
  message: RpcMessage,
  ctx: () => Promise<CapabilityContext>
): Promise<{ reply: unknown; sessionId?: string } | null> {
  const isNotification = message.id === undefined;
  switch (message.method) {
    case "initialize": {
      const asked = String(message.params?.protocolVersion ?? "");
      const info = (message.params?.clientInfo ?? {}) as { name?: string; title?: string };
      await ctx(); // refuse initialize without a valid key, so clients start their sign-in at once
      return {
        sessionId: sessionIdFor(info.title || info.name || "an MCP client"),
        reply: {
          jsonrpc: "2.0",
          id: message.id,
          result: {
            protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "slipnote", title: "Slipnote", version: SERVER_VERSION },
            instructions: INSTRUCTIONS,
          },
        },
      };
    }
    case "ping":
      return { reply: { jsonrpc: "2.0", id: message.id, result: {} } };
    case "tools/list":
      await ctx();
      return { reply: { jsonrpc: "2.0", id: message.id, result: { tools: toolList() } } };
    case "tools/call":
      return { reply: { jsonrpc: "2.0", id: message.id, result: await callTool(await ctx(), message.params ?? {}) } };
    default:
      if (isNotification) return null;
      return { reply: rpcError(message.id, -32601, `Method not found: ${message.method}`) };
  }
}
