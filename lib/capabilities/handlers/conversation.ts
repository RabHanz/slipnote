import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import { getConversationMessages, MetaApiError } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import type { MessageContent } from "@/lib/messaging/content";
import { describeMessages } from "@/lib/messaging/recorded";
import { windowFromMessages, type WindowState } from "@/lib/messaging/window";
import { prisma } from "@/lib/db/client";
import { assignContact, setAutomationPaused } from "@/lib/contacts";

export interface ThreadMessage {
  id: string;
  text: string;
  /** What it holds besides words; always there when `text` is empty. */
  content?: MessageContent;
  /** An emoji somebody put on it. */
  reaction?: string;
  fromMe: boolean;
  fromUsername: string | null;
  createdTime: string | null;
}

export interface ThreadResponse {
  messages: ThreadMessage[];
  /** Whether a reply can be sent now (Instagram's 24-hour rule). */
  window: WindowState;
  /** Automations are paused for this person (the owner is replying by hand). */
  automationPaused: boolean;
  assignedToUserId: string | null;
}

interface ConversationUpdate {
  instagramAccountId?: string;
  contactId?: string;
  contactUsername?: string | null;
  paused?: boolean;
  assignedToUserId?: string | null;
}

const fail = (error: string, status: number) => json({ success: false, error }, { status });
const NOT_CONNECTED = "Instagram account not connected.";

/** The person's inbox settings; defaults when there is no contact (yet). */
async function contactSettings(instagramAccountId: string, igsid: string | null) {
  const contact = igsid
    ? await prisma.contact.findUnique({
        where: { instagramAccountId_igsid: { instagramAccountId, igsid } },
        select: { automationPaused: true, assignedToUserId: true },
      })
    : null;
  return {
    automationPaused: contact?.automationPaused ?? false,
    assignedToUserId: contact?.assignedToUserId ?? null,
  };
}

/** Message history for one conversation (the 20 most recent), oldest first. */
export async function GET(ctx: CapabilityContext, input: Input) {
  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, input.instagramAccountId ?? null);
  if (!account) return fail(NOT_CONNECTED, 400);

  try {
    const raw = await getConversationMessages(decryptToken(account.accessToken), input.id);
    // Meta answers newest first.
    const said = await describeMessages(account.instagramId, raw);
    const messages: ThreadMessage[] = raw
      .map((m, i) => ({
        id: m.id,
        ...said[i],
        fromMe: m.from?.id === account.instagramId,
        fromUsername: m.from?.username ?? null,
        createdTime: m.created_time ?? null,
      }))
      .reverse();

    const data: ThreadResponse = {
      messages,
      window: windowFromMessages(messages),
      ...(await contactSettings(account.id, input.contactId ?? null)),
    };
    return json({ success: true, data });
  } catch (err) {
    console.error("[Conversation Messages] Error:", err);
    return fail(err instanceof MetaApiError ? err.message : "Failed to load messages", 500);
  }
}

/** Pause or resume automations for the person, or assign the thread to a teammate. */
export async function PATCH(ctx: CapabilityContext, input: Input) {
  const body: ConversationUpdate = input;
  const assigning = body.assignedToUserId !== undefined;
  if (!body.contactId || (typeof body.paused !== "boolean" && !assigning)) {
    return fail("A person and an on/off choice are required.", 400);
  }

  const account = await getWorkspaceInstagramAccount(ctx.workspaceId, body.instagramAccountId ?? null);
  if (!account) return fail(NOT_CONNECTED, 400);

  // An assignment wins when both are sent.
  if (assigning) {
    const assigned = await assignContact(
      ctx.workspaceId,
      account.id,
      body.contactId,
      body.assignedToUserId ?? null,
      body.contactUsername
    );
    if (!assigned) return fail("That person is not in this workspace.", 400);
    return json({ success: true, data: assigned });
  }

  const result = await setAutomationPaused(account.id, body.contactId, body.paused as boolean, body.contactUsername);
  return json({ success: true, data: result });
}
