import { beforeEach, describe, expect, it, vi } from "vitest";

const { m, MetaApiError } = vi.hoisted(() => {
  class MetaApiError extends Error {}
  return {
    MetaApiError,
    m: {
      log: [] as unknown[][],
      account: null as unknown,
      messages: [] as unknown,
      contact: null as unknown,
      hooks: [] as unknown,
      assigned: null as unknown,
    },
  };
});
const answer = (v: unknown) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));

vi.mock("@/lib/instagram-accounts", () => ({
  getWorkspaceInstagramAccount: async (ws: string, id: string | null) => (m.log.push(["account", ws, id]), m.account),
}));
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: (t: string) => `plain(${t})` }));
vi.mock("@/lib/meta/client", () => ({
  MetaApiError,
  getConversationMessages: async (t: string, id: string) => (m.log.push(["messages", t, id]), answer(m.messages)),
}));
vi.mock("@/lib/messaging/window", () => ({
  windowFromMessages: (msgs: Array<{ id: string }>) => ({ seen: msgs.map((x) => x.id).join(",") }),
}));
vi.mock("@/lib/db/client", () => ({
  prisma: { $queryRaw: async () => m.hooks, contact: { findUnique: async (q: unknown) => (m.log.push(["contact", q]), answer(m.contact)) } },
}));
vi.mock("@/lib/contacts", () => ({
  assignContact: async (...a: unknown[]) => (m.log.push(["assign", ...a]), m.assigned),
  setAutomationPaused: async (...a: unknown[]) => (m.log.push(["pause", ...a]), { paused: a[2] }),
}));

import { GET, PATCH } from "../lib/capabilities/handlers/conversation";
import type { CapabilityContext } from "../lib/capabilities/core";

const ctx = { workspaceId: "ws1" } as unknown as CapabilityContext;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.log = [];
  m.hooks = [];
  m.account = { id: "acc1", instagramId: "ig_me", accessToken: "enc" };
  m.contact = { automationPaused: true, assignedToUserId: "u2" };
  m.assigned = { id: "c1", assignedToUserId: "u2" };
  m.messages = [
    { id: "m3", message: "hi back", from: { id: "ig_me", username: "me" }, created_time: "t3" },
    { id: "m2", from: { id: "ig_them" } },
    { id: "m1", message: "hello" },
  ];
});

describe("conversation GET", () => {
  it("returns the thread oldest first with the contact's settings", async () => {
    const r = await GET(ctx, { id: "conv1", instagramAccountId: "acc1", contactId: "ig_them" });
    expect(r).toEqual({
      kind: "json",
      status: 200,
      body: {
        success: true,
        data: {
          messages: [
            { id: "m1", text: "hello", fromMe: false, fromUsername: null, createdTime: null },
            { id: "m2", text: "", content: { kind: "unavailable" }, fromMe: false, fromUsername: null, createdTime: null },
            { id: "m3", text: "hi back", fromMe: true, fromUsername: "me", createdTime: "t3" },
          ],
          window: { seen: "m1,m2,m3" },
          automationPaused: true,
          assignedToUserId: "u2",
        },
      },
      headers: undefined,
    });
    expect(m.log).toEqual([
      ["account", "ws1", "acc1"],
      ["messages", "plain(enc)", "conv1"],
      ["contact", {
        where: { instagramAccountId_igsid: { instagramAccountId: "acc1", igsid: "ig_them" } },
        select: { automationPaused: true, assignedToUserId: true },
      }],
    ]);
  });

  it("says what a message without words holds", async () => {
    m.messages = [
      { id: "m2", from: { id: "ig_them" }, created_time: "2026-12-14T10:00:00Z" },
      { id: "m1", from: { id: "ig_them" }, attachments: { data: [{ image_data: { url: "https://cdn.example.test/p.jpg" } }] } },
    ];
    m.hooks = [{ mid: "m2", message: { mid: "m2", attachments: [{ type: "ig_reel", payload: { title: "Three fixes" } }] }, reaction: null }];
    const { body } = (await GET(ctx, { id: "conv1" })) as { body: { data: { messages: { content?: { kind: string } }[] } } };
    expect(body.data.messages.map((x) => x.content?.kind)).toEqual(["photo", "reel"]);
  });

  it("skips the contact lookup without a contactId, and defaults when none is stored", async () => {
    const r = await GET(ctx, { id: "conv1" });
    expect(r.body).toMatchObject({ data: { automationPaused: false, assignedToUserId: null } });
    expect(m.log.map((e) => e[0])).toEqual(["account", "messages"]);
    expect(m.log[0]).toEqual(["account", "ws1", null]);
    m.contact = null;
    const r2 = await GET(ctx, { id: "conv1", contactId: "x" });
    expect(r2.body).toMatchObject({ data: { automationPaused: false, assignedToUserId: null } });
  });

  it("refuses without an account", async () => {
    m.account = null;
    expect(await GET(ctx, { id: "conv1" })).toMatchObject({
      status: 400,
      body: { success: false, error: "Instagram account not connected." },
    });
  });

  it("passes Meta errors through and hides the rest", async () => {
    m.messages = new MetaApiError("Token expired");
    expect(await GET(ctx, { id: "c" })).toMatchObject({ status: 500, body: { success: false, error: "Token expired" } });
    m.messages = [];
    m.contact = new Error("db down");
    expect(await GET(ctx, { id: "c", contactId: "x" })).toMatchObject({
      status: 500,
      body: { success: false, error: "Failed to load messages" },
    });
  });
});

describe("conversation PATCH", () => {
  it("needs a person and a pause choice or an assignment", async () => {
    for (const input of [{}, { contactId: "c" }, { contactId: "c", paused: "yes" }, { paused: true }]) {
      expect(await PATCH(ctx, input)).toMatchObject({
        status: 400,
        body: { success: false, error: "A person and an on/off choice are required." },
      });
    }
    expect(m.log).toEqual([]);
  });

  it("refuses without an account", async () => {
    m.account = null;
    expect(await PATCH(ctx, { contactId: "c", paused: true })).toMatchObject({
      status: 400,
      body: { error: "Instagram account not connected." },
    });
  });

  it("pauses or resumes", async () => {
    const r = await PATCH(ctx, { instagramAccountId: "acc1", contactId: "c", paused: false, contactUsername: "them" });
    expect(r).toMatchObject({ status: 200, body: { success: true, data: { paused: false } } });
    expect(m.log).toEqual([["account", "ws1", "acc1"], ["pause", "acc1", "c", false, "them"]]);
  });

  it("assigns (also when paused is sent), null unassigns, refusal is 400", async () => {
    const r = await PATCH(ctx, { contactId: "c", paused: true, assignedToUserId: "u2" });
    expect(r).toMatchObject({ status: 200, body: { success: true, data: m.assigned } });
    expect(m.log[1]).toEqual(["assign", "ws1", "acc1", "c", "u2", undefined]);
    m.log = [];
    await PATCH(ctx, { contactId: "c", assignedToUserId: null, contactUsername: null });
    expect(m.log[1]).toEqual(["assign", "ws1", "acc1", "c", null, null]);
    m.assigned = null;
    expect(await PATCH(ctx, { contactId: "c", assignedToUserId: "stranger" })).toMatchObject({
      status: 400,
      body: { success: false, error: "That person is not in this workspace." },
    });
  });
});
