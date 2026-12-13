import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { reserveDMSlot } from "@/lib/utils/rate-limiter";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import {
  getConversationMessages,
  getConversations,
  plainMetaError,
  sendDirectMessage,
} from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { windowFromMessages } from "@/lib/messaging/window";

export interface ConversationListItem {
  id: string;
  contact: { id: string; username: string | null };
  updatedTime: string | null;
  lastMessage: {
    text: string;
    fromMe: boolean;
    createdTime: string | null;
  } | null;
}

export interface ConversationsResponse {
  conversations: ConversationListItem[];
  account: { id: string; username: string; instagramId: string };
}

// List the account's DM conversations for the inbox.
export async function GET(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;

  const account = await getWorkspaceInstagramAccount(
    workspaceId,
    (input["instagramAccountId"] ?? null)
  );
  if (!account) {
    return json(
      { success: false, error: "Instagram account not connected." },
      { status: 400 }
    );
  }

  try {
    const accessToken = decryptToken(account.accessToken);
    const raw = await getConversations(accessToken, account.instagramId);

    const conversations: ConversationListItem[] = raw.map((c) => {
      const participants = c.participants?.data ?? [];
      const contact =
        participants.find((p) => p.id !== account.instagramId) ??
        participants[0] ??
        null;
      const last = c.messages?.data?.[0] ?? null;

      return {
        id: c.id,
        contact: {
          id: contact?.id ?? "",
          username: contact?.username ?? null,
        },
        updatedTime: c.updated_time ?? null,
        lastMessage: last
          ? {
              text: last.message ?? "",
              fromMe: last.from?.id === account.instagramId,
              createdTime: last.created_time ?? null,
            }
          : null,
      };
    });

    const data: ConversationsResponse = {
      conversations,
      account: {
        id: account.id,
        username: account.username,
        instagramId: account.instagramId,
      },
    };
    return json({ success: true, data });
  } catch (err) {
    console.error("[Conversations] Error:", err);
    const message = plainMetaError(err, "Failed to load conversations");
    return json({ success: false, error: message }, { status: 500 });
  }
}

// Send a direct message reply.
export async function POST(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;

  let body: {
    instagramAccountId?: string;
    conversationId?: string;
    recipientId?: string;
    text?: string;
  };
  try {
    body = input;
  } catch {
    return json(
      { success: false, error: "Invalid request body" },
      { status: 400 }
    );
  }

  const text = body.text?.trim();
  if (!body.recipientId || !body.conversationId || !text) {
    return json(
      { success: false, error: "A conversation and message are required." },
      { status: 400 }
    );
  }

  const account = await getWorkspaceInstagramAccount(
    workspaceId,
    body.instagramAccountId ?? null
  );
  if (!account) {
    return json(
      { success: false, error: "Instagram account not connected." },
      { status: 400 }
    );
  }

  try {
    const accessToken = decryptToken(account.accessToken);

    // Check the 24-hour window ourselves, from the thread itself, so a closed
    // window is refused with a plain reason instead of Meta's error text. The
    // recipient must also be in this conversation, so a stale or forged id
    // cannot reach someone else.
    const thread = (
      await getConversationMessages(accessToken, body.conversationId)
    ).map((m) => ({
      fromId: m.from?.id ?? null,
      fromMe: m.from?.id === account.instagramId,
      createdTime: m.created_time ?? null,
    }));
    const replyWindow = windowFromMessages(thread);
    if (!replyWindow.open) {
      return json(
        {
          success: false,
          code: "window_closed",
          error:
            "The reply window is closed. Instagram lets you reply only within 24 hours of their last message. You can reply as soon as they write again.",
          data: { window: replyWindow },
        },
        { status: 409 }
      );
    }

    if (!thread.some((m) => m.fromId === body.recipientId)) {
      return json(
        { success: false, error: "That person is not in this conversation." },
        { status: 400 }
      );
    }

    // Meta caps private replies per account per hour; share the worker's counter so a person or an agent replying by hand cannot push the campaigns over it.
    const slot = await reserveDMSlot(account.instagramId);
    if (!slot.allowed) {
      return json(
        { success: false, code: "rate_limited", error: "This account reached Instagram's hourly message limit.", retry_after: 1800 },
        { status: 429 }
      );
    }

    const result = await sendDirectMessage(
      accessToken,
      account.instagramId,
      body.recipientId,
      text
    );
    return json({ success: true, data: result });
  } catch (err) {
    console.error("[Conversations] Send error:", err);
    // Surface Meta's own message — the common case is the 24-hour messaging
    // window having closed, which the user needs to see explicitly.
    const message = plainMetaError(err, "Failed to send message");
    return json({ success: false, error: message }, { status: 502 });
  }
}
