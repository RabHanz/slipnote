import { beforeEach, describe, expect, it, vi } from "vitest";

const { m } = vi.hoisted(() => ({
  m: {
    log: [] as unknown[][],
    account: null as unknown,
    conversations: [] as unknown,
    messages: [] as unknown,
    send: undefined as unknown,
    slot: { allowed: true } as unknown,
  },
}));
const answer = (v: unknown) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));

vi.mock("@/lib/utils/rate-limiter", () => ({ reserveDMSlot: async (id: string) => (m.log.push(["slot", id]), m.slot) }));
vi.mock("@/lib/instagram-accounts", () => ({
  getWorkspaceInstagramAccount: async (ws: string, id: string | null) => (m.log.push(["account", ws, id]), m.account),
  accountToActAs: async (ws: string, id: string | null = null) => (
    m.log.push(["account", ws, id]), m.account ? { account: m.account } : { account: null, error: "Instagram account not connected." }
  ),
}));
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: (t: string) => `plain(${t})` }));
vi.mock("@/lib/meta/client", () => ({
  getConversations: async (t: string, id: string) => (m.log.push(["list", t, id]), answer(m.conversations)),
  getConversationMessages: async (t: string, id: string) => (m.log.push(["messages", t, id]), answer(m.messages)),
  sendDirectMessage: async (...args: unknown[]) => (m.log.push(["send", ...args]), answer(m.send)),
  plainMetaError: (e: unknown, fallback: string) => `${fallback} (${(e as Error).message})`,
}));

vi.mock("@/lib/spine/record", () => ({ recordEvent: async (e: Record<string, unknown>) => (m.log.push(["record", e.key, e.actor, (e.data as { text: string }).text]), null) }));

import { GET, POST } from "../lib/capabilities/handlers/conversations";
import type { CapabilityContext } from "../lib/capabilities/core";

const ctx = { workspaceId: "ws1", userId: "usr1", actor: { kind: "person" } } as unknown as CapabilityContext;
const NOW = new Date("2026-12-14T10:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.log = [];
  m.account = { id: "acc1", instagramId: "ig_me", username: "me", accessToken: "enc", extra: "not returned" };
  m.slot = { allowed: true };
  m.send = { recipient_id: "ig_them", message_id: "mid" };
  m.messages = [
    { from: { id: "ig_them" }, created_time: hoursAgo(2) },
    { from: { id: "ig_me" }, created_time: hoursAgo(1) },
  ];
});

describe("conversations.list", () => {
  it("maps each thread to its other person and latest message", async () => {
    m.conversations = [
      {
        id: "c1",
        updated_time: "2026-12-14T09:00:00+0000",
        participants: { data: [{ id: "ig_me", username: "me" }, { id: "ig_them", username: "them" }] },
        messages: { data: [{ message: "hello", from: { id: "ig_me" }, created_time: "2026-12-14T09:00:00+0000" }, { message: "older" }] },
      },
      { id: "c2", participants: { data: [{ id: "ig_me" }] }, messages: { data: [{ from: { id: "x" } }] } },
      { id: "c3" },
    ];
    expect(await GET(ctx, { instagramAccountId: "acc1" })).toEqual({
      kind: "json",
      status: 200,
      headers: undefined,
      body: {
        success: true,
        data: {
          conversations: [
            {
              id: "c1",
              contact: { id: "ig_them", username: "them" },
              updatedTime: "2026-12-14T09:00:00+0000",
              lastMessage: { text: "hello", fromMe: true, createdTime: "2026-12-14T09:00:00+0000" },
            },
            {
              id: "c2",
              contact: { id: "ig_me", username: null },
              updatedTime: null,
              lastMessage: { text: "", fromMe: false, createdTime: null },
            },
            { id: "c3", contact: { id: "", username: null }, updatedTime: null, lastMessage: null },
          ],
          account: { id: "acc1", username: "me", instagramId: "ig_me" },
        },
      },
    });
    expect(m.log).toEqual([["account", "ws1", "acc1"], ["list", "plain(enc)", "ig_me"]]);
  });

  it("uses the default account without an id", async () => {
    m.conversations = [];
    await GET(ctx, {});
    expect(m.log[0]).toEqual(["account", "ws1", null]);
  });

  it("refuses without a connected account", async () => {
    m.account = null;
    expect(await GET(ctx, {})).toMatchObject({ status: 400, body: { success: false, error: "Instagram account not connected." } });
  });

  it("turns a Meta failure into a plain 500", async () => {
    m.conversations = new Error("boom");
    expect(await GET(ctx, {})).toMatchObject({ status: 500, body: { success: false, error: "Failed to load conversations (boom)" } });
  });
});

describe("conversations.reply", () => {
  const body = { instagramAccountId: "acc1", conversationId: "c1", recipientId: "ig_them", text: "  hi  " };

  it("sends the trimmed text after checking the window, the recipient and the hourly cap", async () => {
    expect(await POST(ctx, body)).toEqual({
      kind: "json", status: 200, headers: undefined, body: { success: true, data: { recipient_id: "ig_them", message_id: "mid" } },
    });
    expect(m.log).toEqual([
      ["account", "ws1", "acc1"],
      ["messages", "plain(enc)", "c1"],
      ["slot", "ig_me"],
      ["send", "plain(enc)", "ig_me", "ig_them", "hi"],
      ["record", "msg:mid", "owner", "hi"],
    ]);
  });

  it("needs a conversation, a recipient and some text", async () => {
    for (const missing of ["conversationId", "recipientId", "text"]) {
      expect(await POST(ctx, { ...body, [missing]: "" })).toMatchObject({
        status: 400, body: { success: false, error: "A conversation and message are required." },
      });
    }
    expect(await POST(ctx, { ...body, text: "   " })).toMatchObject({ status: 400 });
    expect(m.log).toEqual([]);
  });

  it("refuses without a connected account", async () => {
    m.account = null;
    expect(await POST(ctx, body)).toMatchObject({ status: 400, body: { error: "Instagram account not connected." } });
  });

  it("refuses a closed window with its state, before anything else", async () => {
    m.messages = [{ from: { id: "ig_them" }, created_time: hoursAgo(30) }];
    const res = await POST(ctx, { ...body, recipientId: "stranger" });
    expect(res).toMatchSnapshot();
    expect(m.log.some(([k]) => k === "slot" || k === "send")).toBe(false);
  });

  it("refuses a recipient who isn't in the thread", async () => {
    expect(await POST(ctx, { ...body, recipientId: "stranger" })).toMatchObject({
      status: 400, body: { success: false, error: "That person is not in this conversation." },
    });
    expect(m.log.some(([k]) => k === "slot")).toBe(false);
  });

  it("refuses at the hourly cap", async () => {
    m.slot = { allowed: false };
    expect(await POST(ctx, body)).toEqual({
      kind: "json",
      status: 429,
      headers: undefined,
      body: { success: false, code: "rate_limited", error: "This account reached Instagram's hourly message limit.", retry_after: 1800 },
    });
    expect(m.log.some(([k]) => k === "send")).toBe(false);
  });

  it("turns a send failure into a plain 502", async () => {
    m.send = new Error("window");
    expect(await POST(ctx, body)).toMatchObject({ status: 502, body: { success: false, error: "Failed to send message (window)" } });
  });

  it("turns a thread read failure into a plain 502", async () => {
    m.messages = new Error("gone");
    expect(await POST(ctx, body)).toMatchObject({ status: 502, body: { success: false, error: "Failed to send message (gone)" } });
  });
});
