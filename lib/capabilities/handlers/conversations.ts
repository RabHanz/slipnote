/**
 * The inbox's DM threads: list them, and reply in one. Both run behind the
 * capability layer, so the app, /api/v1 and /mcp share them; input is
 * already validated by the capability's schema.
 */
import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { reserveDMSlot } from "@/lib/utils/rate-limiter";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { ownerChain } from "@/lib/person/actor";
import { recordEvent } from "@/lib/spine/record";
import { getConversationMessages, getConversations, plainMetaError, sendDirectMessage } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { previewLine } from "@/lib/messaging/content";
import { describeMessages, type DescribedMessage } from "@/lib/messaging/recorded";
import { windowFromMessages } from "@/lib/messaging/window";

export interface ConversationListItem {
  id: string;
  /** The other person in the thread ("" and null when Meta names nobody). */
  contact: { id: string; username: string | null };
  updatedTime: string | null;
  /** `text` is never empty: without words it says what was sent. */
  lastMessage: { text: string; fromMe: boolean; createdTime: string | null } | null;
}

export interface ConversationsResponse {
  conversations: ConversationListItem[];
  account: { id: string; username: string; instagramId: string };
}

type MetaConversation = Awaited<ReturnType<typeof getConversations>>[number];

const notConnected = () => json({ success: false, error: "Instagram account not connected." }, { status: 400 });

const WINDOW_CLOSED =
  "The reply window is closed. Instagram lets you reply only within 24 hours of their last message. You can reply as soon as they write again.";
const RATE_LIMIT_RETRY_SECONDS = 1800;

function toListItem(thread: MetaConversation, ownId: string, said?: DescribedMessage): ConversationListItem {
  const people = thread.participants?.data ?? [];
  // A thread lists both sides; with only one, it is shown as is.
  const contact = people.find((p) => p.id !== ownId) ?? people[0];
  const last = thread.messages?.data?.[0];
  return {
    id: thread.id,
    contact: { id: contact?.id ?? "", username: contact?.username ?? null },
    updatedTime: thread.updated_time ?? null,
    lastMessage: last
      ? { text: previewLine(said?.text ?? "", said?.content), fromMe: last.from?.id === ownId, createdTime: last.created_time ?? null }
      : null,
  };
}

/** conversations.list: the account's threads, newest first as Meta returns them. */
export async function GET(ctx: CapabilityContext, input: Input) {
  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, input["instagramAccountId"] ?? null);
  if (!account) return notConnected();

  try {
    const threads = await getConversations(decryptToken(account.accessToken), account.instagramId);
    // One look into the stored webhooks for all previews together.
    const latest = threads.flatMap((t) => t.messages?.data?.[0] ?? []);
    const described = await describeMessages(account.instagramId, latest);
    const said = new Map(latest.map((m, i) => [m, described[i]]));
    const data: ConversationsResponse = {
      conversations: threads.map((t) => toListItem(t, account.instagramId, said.get(t.messages?.data?.[0] as (typeof latest)[number]))),
      account: { id: account.id, username: account.username, instagramId: account.instagramId },
    };
    return json({ success: true, data });
  } catch (err) {
    console.error("[Conversations] Error:", err);
    return json({ success: false, error: plainMetaError(err, "Failed to load conversations") }, { status: 500 });
  }
}

interface ReplyInput {
  instagramAccountId?: string;
  conversationId?: string;
  recipientId?: string;
  text?: string;
}

/**
 * conversations.reply: sends a DM in a thread, by hand or from an agent.
 * Refused, without calling Meta's send, when the 24-hour window is closed,
 * when the recipient isn't in that thread (a stale or forged id can't reach
 * anyone else), or when the account is at Meta's hourly cap.
 */
export async function POST(ctx: CapabilityContext, input: Input) {
  const { instagramAccountId, conversationId, recipientId } = input as ReplyInput;
  const text = (input as ReplyInput).text?.trim();
  if (!recipientId || !conversationId || !text) {
    return json({ success: false, error: "A conversation and message are required." }, { status: 400 });
  }

  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, instagramAccountId ?? null);
  if (!account) return notConnected();

  try {
    const token = decryptToken(account.accessToken);
    const thread = (await getConversationMessages(token, conversationId)).map((message) => ({
      fromId: message.from?.id ?? null,
      fromMe: message.from?.id === account.instagramId,
      createdTime: message.created_time ?? null,
    }));

    // Judged from the thread itself so a closed window gets a plain reason, not Meta's error text.
    const replyWindow = windowFromMessages(thread);
    if (!replyWindow.open) {
      return json({ success: false, code: "window_closed", error: WINDOW_CLOSED, data: { window: replyWindow } }, { status: 409 });
    }
    if (!thread.some((m) => m.fromId === recipientId)) {
      return json({ success: false, error: "That person is not in this conversation." }, { status: 400 });
    }

    // The campaigns' own counter, so replies by hand can't push them over Meta's cap.
    const slot = await reserveDMSlot(account.instagramId);
    if (!slot.allowed) {
      return json(
        {
          success: false,
          code: "rate_limited",
          error: "This account reached Instagram's hourly message limit.",
          retry_after: RATE_LIMIT_RETRY_SECONDS,
        },
        { status: 429 }
      );
    }

    const sent = await sendDirectMessage(token, account.instagramId, recipientId, text);
    const byPerson = ctx.actor.kind === "person";
    await recordEvent({
      workspaceId: ctx.workspaceId,
      type: "message.sent",
      key: `msg:${sent.message_id}`,
      occurredAt: new Date(),
      actor: byPerson ? "owner" : `agent:${ctx.actor.kind === "agent" ? ctx.actor.agent : "unknown"}`,
      origin: "api",
      instagramAccountId: account.id,
      igsid: recipientId,
      standalone: true,
      data: { text, by: byPerson ? "owner" : "agent", message_id: sent.message_id, actor_chain: ownerChain(ctx.actor, ctx.userId) },
    });
    return json({ success: true, data: sent });
  } catch (err) {
    console.error("[Conversations] Send error:", err);
    return json({ success: false, error: plainMetaError(err, "Failed to send message") }, { status: 502 });
  }
}
