import { NextRequest, NextResponse } from "next/server";
import { CapabilityError, type CapabilityContext } from "@/lib/capabilities/core";
import { agentContext, errorResponse } from "@/lib/capabilities/http";
import { clientFromSession, handleRpc } from "@/lib/capabilities/mcp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** MCP, Streamable HTTP (stateless JSON replies). The CLI's `slipnote mcp` bridges stdio to this. */
export async function POST(request: NextRequest) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const sessionClient = clientFromSession(request.headers.get("mcp-session-id"));
  let ctx: Promise<CapabilityContext> | null = null;
  const getCtx = () => (ctx ??= agentContext(request, sessionClient));
  const messages = (Array.isArray(payload) ? payload : [payload]) as Parameters<typeof handleRpc>[0][];
  try {
    const replies = [];
    let sessionId: string | undefined;
    for (const message of messages) {
      const out = await handleRpc(message, getCtx);
      if (out) {
        replies.push(out.reply);
        sessionId ??= out.sessionId;
      }
    }
    if (replies.length === 0) return new NextResponse(null, { status: 202 });
    return NextResponse.json(Array.isArray(payload) ? replies : replies[0], {
      headers: sessionId ? { "Mcp-Session-Id": sessionId } : {},
    });
  } catch (error) {
    // A missing or bad key is an HTTP 401, so MCP clients start their OAuth sign-in.
    if (error instanceof CapabilityError) return errorResponse(error);
    throw error;
  }
}

export async function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}

export async function DELETE() {
  return new NextResponse(null, { status: 200 });
}
