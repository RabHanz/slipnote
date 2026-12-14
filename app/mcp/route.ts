import { CapabilityError, type CapabilityContext } from "@/lib/capabilities/core";
import { agentContext, errorResponse } from "@/lib/capabilities/http";
import { clientFromSession, handleRpc } from "@/lib/capabilities/mcp";

export const dynamic = "force-dynamic";

type RpcMessage = Parameters<typeof handleRpc>[0];

const PARSE_ERROR = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };

/**
 * MCP over Streamable HTTP, stateless: every POST carries one JSON-RPC message
 * or a batch, and gets plain JSON back. The CLI's `slipnote mcp` bridges stdio
 * to this. The API key is checked at most once per request, and only when a
 * message needs it, so a lone notification never needs a key.
 */
export async function POST(request: Request): Promise<Response> {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json(PARSE_ERROR, { status: 400 });
  }
  const batch = Array.isArray(payload);
  const messages = (batch ? payload : [payload]) as RpcMessage[];

  const client = clientFromSession(request.headers.get("mcp-session-id"));
  let ctx: Promise<CapabilityContext> | undefined;
  const contextOnce = () => (ctx ??= agentContext(request, client));

  const replies: unknown[] = [];
  let sessionId: string | undefined;
  try {
    for (const message of messages) {
      const answered = await handleRpc(message, contextOnce);
      if (!answered) continue; // a notification: nothing to reply
      replies.push(answered.reply);
      sessionId ??= answered.sessionId;
    }
  } catch (error) {
    // A missing or bad key is an HTTP 401, which is what makes an MCP client start its OAuth sign-in.
    if (error instanceof CapabilityError) return errorResponse(error);
    throw error;
  }

  if (replies.length === 0) return new Response(null, { status: 202 });
  return Response.json(batch ? replies : replies[0], { headers: sessionId ? { "Mcp-Session-Id": sessionId } : {} });
}

/** No server-sent event stream: this server only answers POSTs. */
export function GET(): Response {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

/** Ending a session: there is nothing stored to drop, so it always succeeds. */
export function DELETE(): Response {
  return new Response(null, { status: 200 });
}
