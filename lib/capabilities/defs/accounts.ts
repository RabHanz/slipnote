import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { canManageWorkspace } from "@/lib/workspace-access";
import { CapabilityError, DESTRUCTIVE, READ, SEND, UPDATE, defineCapability, entityById, json, q } from "../core";
import * as accounts from "../handlers/accounts";
import * as account from "../handlers/account";
import * as resubscribe from "../handlers/account-resubscribe";
import * as disconnect from "../handlers/account-disconnect";
import * as overview from "../handlers/overview";
import * as posts from "../handlers/posts";
import * as profile from "../handlers/profile";
import * as conversations from "../handlers/conversations";
import * as conversation from "../handlers/conversation";
import * as smartReplies from "../handlers/smart-replies";
import * as smartReply from "../handlers/smart-reply";
import * as newFollowers from "../handlers/new-followers";

const accountId = q().describe("Instagram account id from list_accounts; the first account when left out");

export const accountCapabilities = [
  defineCapability({
    name: "accounts.list",
    tool: "list_accounts",
    area: "Accounts",
    title: "List Instagram accounts",
    description: "The Instagram accounts connected to this workspace, with their health (token expiry, comment webhook).",
    scope: "read",
    rest: { method: "GET", path: "/accounts" },
    input: z.object({}),
    annotations: READ,
    handler: accounts.GET,
  }),
  defineCapability({
    name: "accounts.get",
    tool: "get_account",
    area: "Accounts",
    title: "Read account settings",
    description: "One account's settings: welcome message, ice breakers, menu, default reply, smart DM answers, voice.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/{id}" },
    input: z.object({ id: z.string().min(1) }),
    annotations: READ,
    handler: account.GET,
  }),
  defineCapability({
    name: "accounts.update",
    tool: "update_account",
    area: "Accounts",
    title: "Change account settings",
    description: "Change an account's welcome message, ice breakers, menu, default reply, smart DM answers or knowledge link.",
    scope: "write",
    rest: { method: "PATCH", path: "/accounts/{id}" },
    input: account.patchSchema.extend({ id: z.string().min(1) }),
    annotations: UPDATE,
    entity: entityById("account"),
    handler: account.PATCH,
  }),
  defineCapability({
    name: "accounts.resubscribe",
    tool: "resubscribe_account",
    area: "Accounts",
    title: "Reconnect comment delivery",
    description: "Ask Instagram again to send this account's comments and messages to Slipnote. Safe to repeat.",
    scope: "write",
    rest: { method: "POST", path: "/accounts/{id}/resubscribe" },
    input: z.object({ id: z.string().min(1) }),
    annotations: { ...UPDATE, openWorldHint: true },
    entity: entityById("account"),
    handler: resubscribe.POST,
  }),
  defineCapability({
    name: "accounts.connect",
    tool: "get_connect_link",
    area: "Accounts",
    title: "Link to connect an account",
    description: "A link the person opens to connect an Instagram account. Signing in to Instagram is theirs to do; give them the link.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/connect-link" },
    input: z.object({}),
    annotations: READ,
    handler: async (ctx) => {
      if (!canManageWorkspace(ctx.role)) {
        return json({ success: false, error: "Only owners and admins can connect accounts" }, { status: 403 });
      }
      return json({ success: true, data: { url: `${getBaseUrl()}/api/instagram/connect` } });
    },
  }),
  defineCapability({
    name: "accounts.disconnect",
    tool: "disconnect_account",
    area: "Accounts",
    title: "Disconnect an account",
    description:
      "Remove an Instagram account and everything Slipnote holds for it (campaigns, contacts, logs). Leaving out id disconnects every account. Agents get a hold to confirm first.",
    scope: "write",
    rest: { method: "POST", path: "/accounts/disconnect" },
    input: z.object({ instagramAccountId: z.string().min(1).optional() }),
    annotations: DESTRUCTIVE,
    hold: true,
    entity: (input) => (input.instagramAccountId ? { type: "account", id: input.instagramAccountId } : null),
    preview: async (ctx, input) => {
      const rows = await prisma.instagramAccount.findMany({
        where: { workspaceId: ctx.workspaceId, ...(input.instagramAccountId ? { id: input.instagramAccountId } : {}) },
        select: { id: true, username: true, _count: { select: { automations: true, contacts: true } } },
      });
      if (rows.length === 0) throw new CapabilityError("not_found", "No such account in this workspace");
      return {
        action: "Disconnect and delete everything held for these accounts. This cannot be undone.",
        accounts: rows.map((r) => ({ id: r.id, username: r.username, campaigns: r._count.automations, contacts: r._count.contacts })),
      };
    },
    handler: disconnect.POST,
  }),
  defineCapability({
    name: "accounts.profile",
    tool: "get_profile",
    area: "Accounts",
    title: "Instagram profile",
    description: "The account's live Instagram profile: name, picture, followers, posts.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/profile" },
    input: z.object({ instagramAccountId: accountId }),
    annotations: { ...READ, openWorldHint: true },
    handler: profile.GET,
  }),
  defineCapability({
    name: "accounts.overview",
    tool: "get_overview",
    area: "Insights",
    title: "Post performance overview",
    description: "Reach, likes, comments and saves across recent posts, from Instagram. count is a number or 'all'.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/overview" },
    input: z.object({ instagramAccountId: accountId, count: q() }),
    annotations: { ...READ, openWorldHint: true },
    handler: overview.GET,
  }),
  defineCapability({
    name: "posts.list",
    tool: "list_posts",
    area: "Accounts",
    title: "List posts",
    description: "The account's posts and reels, newest first, to pick one for a campaign.",
    scope: "read",
    rest: { method: "GET", path: "/posts" },
    input: z.object({ instagramAccountId: accountId, limit: q(), all: z.enum(["true", "false"]).optional() }),
    annotations: { ...READ, openWorldHint: true },
    handler: posts.GET,
  }),
  defineCapability({
    name: "conversations.list",
    tool: "list_conversations",
    area: "Inbox",
    title: "List conversations",
    description: "The account's DM threads, newest first, with who they are, tags, paused state and the reply window. q filters by username.",
    scope: "read",
    rest: { method: "GET", path: "/conversations" },
    input: z.object({ instagramAccountId: accountId, q: q().describe("Text to find in the username") }),
    annotations: { ...READ, openWorldHint: true },
    handler: async (ctx, input) => {
      const result = await conversations.GET(ctx, input);
      const needle = input.q?.trim().toLowerCase();
      if (!needle || result.kind !== "json" || result.status !== 200) return result;
      const body = result.body as { data: { conversations?: Array<Record<string, unknown>> } };
      const list = body.data.conversations ?? [];
      return json({
        ...body,
        data: {
          ...body.data,
          conversations: list.filter((c) => JSON.stringify(c.participant ?? c).toLowerCase().includes(needle)),
        },
      });
    },
  }),
  defineCapability({
    name: "conversations.get",
    tool: "get_conversation",
    area: "Inbox",
    title: "Read a conversation",
    description: "The messages in one DM thread, and whether the 24-hour reply window is open.",
    scope: "read",
    rest: { method: "GET", path: "/conversations/{id}" },
    input: z.object({ id: z.string().min(1), instagramAccountId: accountId, contactId: q() }),
    annotations: { ...READ, openWorldHint: true },
    handler: conversation.GET,
  }),
  defineCapability({
    name: "conversations.update",
    tool: "update_conversation",
    area: "Inbox",
    title: "Pause automation or assign a person",
    description: "Pause or resume the automation for one person (paused: true/false), or assign the thread to a team member.",
    scope: "write",
    rest: { method: "PATCH", path: "/conversations/{id}" },
    input: z.object({
      id: z.string().min(1),
      instagramAccountId: z.string().optional(),
      contactId: z.string().min(1),
      contactUsername: z.string().nullable().optional(),
      paused: z.boolean().optional(),
      assignedToUserId: z.string().nullable().optional(),
    }),
    annotations: UPDATE,
    entity: (input) => ({ type: "contact", id: input.contactId }),
    handler: conversation.PATCH,
  }),
  defineCapability({
    name: "conversations.reply",
    tool: "send_dm",
    area: "Inbox",
    title: "Send a DM reply",
    description:
      "Reply in a DM thread. Instagram allows it only within 24 hours of their last message (refused with code window_closed). Agents must pass an idempotency_key.",
    scope: "send",
    rest: { method: "POST", path: "/conversations/{conversationId}/messages" },
    input: z.object({
      instagramAccountId: z.string().optional(),
      conversationId: z.string().min(1),
      recipientId: z.string().min(1).describe("The person's Instagram-scoped id from get_conversation"),
      text: z.string().trim().min(1).max(1000),
    }),
    annotations: SEND,
    sideEffect: true,
    entity: (input) => ({ type: "conversation", id: input.conversationId }),
    handler: conversations.POST,
  }),
  defineCapability({
    name: "smart_replies.list",
    tool: "list_smart_replies",
    area: "Inbox",
    title: "Replies waiting for an OK",
    description: "Model-written replies waiting for approval, and recent ones that went out.",
    scope: "read",
    rest: { method: "GET", path: "/smart-replies" },
    input: z.object({ instagramAccountId: accountId }),
    annotations: READ,
    handler: smartReplies.GET,
  }),
  defineCapability({
    name: "smart_replies.review",
    tool: "review_smart_reply",
    area: "Inbox",
    title: "Approve or reject a reply",
    description: "Approve (optionally with edited words) or reject one waiting reply. Approving sends it: the public reply, then the DM.",
    scope: "send",
    rest: { method: "POST", path: "/smart-replies/{id}" },
    input: smartReply.bodySchema.extend({ id: z.string().min(1) }),
    annotations: { ...SEND, idempotentHint: true },
    entity: entityById("smart_reply"),
    handler: smartReply.POST,
  }),
  defineCapability({
    name: "followers.queue.list",
    tool: "list_new_followers",
    area: "Accounts",
    title: "New followers to welcome by hand",
    description: "New followers an outside collector reported, waiting for a welcome the owner sends by hand. Empty unless the owner switched on the unofficial follower feed.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/{id}/new-followers" },
    input: z.object({ id: z.string().min(1) }),
    annotations: READ,
    handler: newFollowers.GET,
  }),
  defineCapability({
    name: "followers.queue.add",
    tool: "add_new_followers",
    area: "Accounts",
    title: "Report new followers",
    description: "Hand Slipnote usernames of new followers seen by an outside collector, for a welcome sent by hand. Refused unless the owner switched on the unofficial follower feed. Slipnote never messages them itself.",
    scope: "write",
    rest: { method: "POST", path: "/accounts/{id}/new-followers" },
    input: newFollowers.addSchema,
    annotations: { ...UPDATE, idempotentHint: true },
    entity: entityById("account"),
    handler: newFollowers.POST,
  }),
  defineCapability({
    name: "followers.queue.mark",
    tool: "mark_new_follower",
    area: "Accounts",
    title: "Mark a new follower welcomed",
    description: "Mark one queued new follower as welcomed by hand (SENT), skipped, or back in the queue.",
    scope: "write",
    rest: { method: "PATCH", path: "/accounts/{id}/new-followers" },
    input: newFollowers.markSchema,
    annotations: UPDATE,
    entity: entityById("account"),
    handler: newFollowers.PATCH,
  }),
];
