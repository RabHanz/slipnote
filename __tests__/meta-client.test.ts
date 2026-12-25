import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as meta from "../lib/meta/client";

// Every request the Graph client makes, reduced to what Meta sees: method,
// host, path, query (token included, so we know where it travels), headers
// and body. Pinned so the transport can change without the wire changing.
type Sent = { method: string; host: string; path: string; query: Record<string, string>; headers: Record<string, string>; body: unknown };

let sent: Sent[] = [];
let replies: Array<{ status: number; body: unknown; url?: string }> = [];

function reply(body: unknown, status = 200, url?: string) {
  replies.push({ status, body, url });
}

beforeEach(() => {
  sent = [];
  replies = [];
  vi.stubEnv("META_GRAPH_API_VERSION", "v99.0");
  vi.stubEnv("META_CONFIG_ID", "");
  vi.stubEnv("INSTAGRAM_APP_SECRET", "app-secret");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}));
      sent.push({
        method: init?.method ?? "GET",
        host: u.hostname,
        path: u.pathname,
        query: Object.fromEntries(u.searchParams),
        headers,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const next = replies.shift() ?? { status: 200, body: {} };
      const res = new Response(JSON.stringify(next.body), { status: next.status });
      if (next.url) Object.defineProperty(res, "url", { value: next.url });
      return res;
    })
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const SENT = { recipient_id: "r1", message_id: "m1" };

describe("message sends", () => {
  it("puts every send on the wire exactly as before", async () => {
    const results: unknown[] = [];
    const long = "x".repeat(700);
    reply(SENT);
    results.push(await meta.sendPrivateReply("tok", "acct", "c1", "hello"));
    results.push(await meta.sendPrivateReplyWithButton("tok", "acct", "c1", long, "A very long button title", "PAY"));
    results.push(await meta.sendDirectMessageWithButton("tok", "acct", "u1", "hi", "Tap", "PAY2"));
    const buttons: meta.LinkButton[] = [
      { title: "Open the guide right now", url: "https://x.test/a" },
      { title: "More", payload: "MORE" },
      { title: "Third", url: "https://x.test/c" },
      { title: "Fourth dropped", url: "https://x.test/d" },
    ];
    results.push(await meta.sendPrivateReplyWithLinkButton("tok", "acct", "c1", long, buttons));
    results.push(await meta.sendDirectMessage("tok", "acct", "u1", "plain"));
    results.push(await meta.sendDirectMessageWithLinkButton("tok", "acct", "u1", "links", buttons.slice(0, 1)));
    results.push(await meta.sendCommentReply("tok", "c1", "thanks"));
    results.push(await meta.sendAttachment("tok", "acct", "u1", { type: "file", url: "https://x.test/m/t/a.pdf" }));
    results.push(
      await meta.sendQuickReplies(
        "tok",
        "acct",
        "u1",
        "q".repeat(1200),
        Array.from({ length: 15 }, (_, i) => ({ title: `Option number ${i} is long`, payload: `P${i}` }))
      )
    );
    results.push(
      await meta.sendCards("tok", "acct", "u1", [
        { title: "t".repeat(90), subtitle: "s".repeat(90), imageUrl: "https://x.test/i.png", url: "https://x.test/p" },
        { title: "Bare" },
        { title: "Labelled", url: "https://x.test/q", buttonLabel: "Read the whole thing" },
        ...Array.from({ length: 9 }, (_, i) => ({ title: `Extra ${i}` })),
      ])
    );
    results.push(await meta.sendTypingOn("tok", "acct", "u1"));
    expect(results[0]).toEqual(SENT);
    expect(sent).toMatchSnapshot();
  });

  it("caps template text at 640 and titles at 20", async () => {
    await meta.sendPrivateReplyWithButton("tok", "acct", "c1", "y".repeat(641), "123456789012345678901", "P");
    const payload = (sent[0].body as { message: { attachment: { payload: { text: string; buttons: { title: string }[] } } } })
      .message.attachment.payload;
    expect(payload.text).toHaveLength(640);
    expect(payload.buttons[0].title).toBe("12345678901234567890");
    expect(sent[0].headers).toEqual({ "Content-Type": "application/json", Authorization: "Bearer tok" });
    expect(sent[0].query).toEqual({});
  });
});

describe("follow status", () => {
  it("returns the flag, or null when Meta can't say", async () => {
    reply({ is_user_follow_business: true });
    expect(await meta.getUserFollowStatus("tok", "u1")).toBe(true);
    reply({ is_user_follow_business: false });
    expect(await meta.getUserFollowStatus("tok", "u1")).toBe(false);
    reply({ id: "u1" });
    expect(await meta.getUserFollowStatus("tok", "u1")).toBeNull();
    reply({ error: { message: "nope", code: 100 } }, 400);
    expect(await meta.getUserFollowStatus("tok", "u1")).toBeNull();
    expect(sent[0]).toEqual({
      method: "GET",
      host: "graph.instagram.com",
      path: "/v99.0/u1",
      query: { fields: "is_user_follow_business" },
      headers: { Authorization: "Bearer tok" },
      body: undefined,
    });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await meta.getUserFollowStatus("tok", "u1")).toBeNull();
  });
});

describe("message fields", () => {
  it("asks for less when Instagram refuses a field, once per process, and lets an expired sign-in through", async () => {
    vi.resetModules();
    const fresh = await import("../lib/meta/client");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fields: string[] = [];
    const answers: unknown[] = [
      { error: { code: 100, message: "Tried accessing nonexisting field (shares)" } },
      { messages: { data: [{ id: "a" }] } },
      { messages: { data: [{ id: "b" }] } },
      { error: { code: 190, message: "expired" } },
    ];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      fields.push(new URL(url).searchParams.get("fields") ?? "");
      return { ok: true, url, status: 200, json: async () => answers.shift() };
    }) as unknown as typeof fetch;
    try {
      expect(await fresh.getConversationMessages("tok", "k")).toEqual([{ id: "a" }]);
      expect(await fresh.getConversationMessages("tok", "k")).toEqual([{ id: "b" }]);
      await expect(fresh.getConversationMessages("tok", "k")).rejects.toBeInstanceOf(fresh.TokenExpiredError);
    } finally {
      globalThis.fetch = real;
    }
    expect(fields.map((f) => f.includes("shares"))).toEqual([true, false, false, false]);
  });
});

describe("reads", () => {
  it("puts every read on the wire exactly as before", async () => {
    const out: Record<string, unknown> = {};
    reply({ caption: "cap", permalink: "https://ig/p/1", timestamp: "2026-01-01" });
    out.mediaInfo = await meta.getMediaInfo("tok", "m1");
    reply({});
    out.mediaInfoEmpty = await meta.getMediaInfo("tok", "m1");
    reply({ data: [{ id: "c1", text: "hi", timestamp: "t" }] });
    out.comments = await meta.getMediaComments("tok", "m1");
    reply({ data: [{ id: "k1" }] });
    out.conversations = await meta.getConversations("tok", "ig1");
    reply({});
    out.conversationsEmpty = await meta.getConversations("tok", "ig1");
    reply({ messages: { data: [{ id: "msg1", message: "yo" }] } });
    out.messages = await meta.getConversationMessages("tok", "k1");
    reply({});
    out.messagesEmpty = await meta.getConversationMessages("tok", "k1");
    reply({ id: "a", user_id: "b", username: "u" });
    out.userMe = await meta.getUserInfo("tok");
    reply({ id: "a", user_id: "b", username: "u" });
    out.userById = await meta.getUserInfo("tok", "ig1");
    reply({ data: [{ id: 1 }, { id: "2" }] });
    out.assigned = await meta.getAssignedInstagramAccounts("tok");
    reply({});
    out.assignedEmpty = await meta.getAssignedInstagramAccounts("tok");
    reply({ data: [{ id: "p1" }] });
    out.media = await meta.getUserMedia("tok");
    reply({ data: [{ id: "p2" }] });
    out.mediaById = await meta.getUserMedia("tok", 7, "ig1");
    reply({ data: [{ name: "views", values: [{ value: 5 }] }, { name: "reach", values: [] }, { name: "saved" }] });
    out.insights = await meta.getMediaInsights("tok", "m1", ["views", "reach", "saved"]);
    reply({ access_token: "long", expires_in: 100 });
    out.longLived = await meta.getLongLivedToken("short");
    reply({ access_token: "long2" });
    out.longLivedDefault = await meta.getLongLivedToken("short");
    reply({ access_token: "fresh", expires_in: 200 });
    out.refreshed = await meta.refreshLongLivedToken("long");
    reply({ access_token: "fresh2" });
    out.refreshedDefault = await meta.refreshLongLivedToken("long");
    reply({ data: { is_valid: true } });
    out.debug = await meta.debugToken("input", "app|token");
    expect(out).toMatchSnapshot();
    expect(sent).toMatchSnapshot();
  });

  it("reads Unified Login accounts by id and copies id into user_id", async () => {
    vi.stubEnv("META_CONFIG_ID", "cfg");
    reply({ id: "1784", username: "acct" });
    expect(await meta.getUserInfo("tok", "1784")).toEqual({ id: "1784", username: "acct", user_id: "1784" });
    expect(sent[0].host).toBe("graph.facebook.com");
    expect(sent[0].query.fields).toBe("id,username,name,profile_picture_url,followers_count");
  });
});

describe("comment threads", () => {
  it("gives the parent and the replies before this comment, oldest first", async () => {
    reply({
      id: "c0",
      text: "Is this real?",
      from: { id: "u1", username: "ana" },
      replies: {
        data: [
          { id: "c2", text: "this one", from: { id: "u1", username: "ana" }, timestamp: "2026-12-01T12:00:00+0000" },
          { id: "c1", text: "It is.", from: { id: "us", username: "brand" }, timestamp: "2026-12-01T11:00:00+0000" },
          { id: "c3", text: "later", from: { id: "u2" }, timestamp: "2026-12-01T13:00:00+0000" },
        ],
      },
    });
    expect((await meta.getCommentThread("tok", "c0", "c2")).map((l) => l.text)).toEqual(["Is this real?", "It is."]);
  });
});

describe("paged reads", () => {
  it("follows media pages until max, asking for at most 100 a page", async () => {
    reply({ data: [{ id: "1" }, { id: "2" }], paging: { next: "https://graph.instagram.com/v99.0/next?page=2" } });
    reply({ data: [{ id: "3" }, { id: "4" }], paging: { next: "https://graph.instagram.com/v99.0/next?page=3" } });
    reply({ data: [{ id: "5" }] });
    const all = await meta.getAllUserMedia("tok", 3, "ig1");
    expect(all.map((m) => m.id)).toEqual(["1", "2", "3"]);
    expect(sent).toHaveLength(2);
    expect(sent[0].path).toBe("/v99.0/ig1/media");
    expect(sent[0].query.limit).toBe("3");
    expect(sent[1].query).toEqual({ page: "2" });

    sent = [];
    reply({ data: [{ id: "a" }] });
    await meta.getAllUserMedia("tok");
    expect(sent[0].path).toBe("/v99.0/me/media");
    expect(sent[0].query.limit).toBe("100");
  });

  it("stops comment paging at the window and drops older comments", async () => {
    const since = Date.parse("2026-06-10T00:00:00Z");
    reply({
      data: [
        { id: "c1", text: "a", timestamp: "2026-06-12T00:00:00Z" },
        { id: "c2", text: "b", timestamp: "2026-06-11T00:00:00Z" },
      ],
      paging: { next: "https://graph.instagram.com/v99.0/m1/comments?after=X" },
    });
    reply({
      data: [
        { id: "c3", text: "c", timestamp: "2026-06-10T12:00:00Z" },
        { id: "c4", text: "d", timestamp: "2026-06-01T00:00:00Z" },
      ],
      paging: { next: "https://graph.instagram.com/v99.0/m1/comments?after=Y" },
    });
    const got = await meta.getRecentMediaComments("tok", "m1", since);
    expect(got.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    expect(sent).toHaveLength(2);
    expect(sent[0].query).toEqual({
      fields: "id,text,timestamp,from,replies.limit(50){id,text,timestamp,from}",
      order: "reverse_chronological",
      limit: "50",
      access_token: "tok",
    });
  });

  it("keeps undated comments, tolerates empty pages and honours max", async () => {
    reply({ data: [{ id: "c1", text: "a", timestamp: "" }, { id: "c2", text: "b", timestamp: "2026-06-12T00:00:00Z" }], paging: { next: "https://graph.instagram.com/n" } });
    reply({ paging: {} });
    expect((await meta.getRecentMediaComments("tok", "m1", 0)).map((c) => c.id)).toEqual(["c1", "c2"]);
    reply({ data: [{ id: "c1", text: "a", timestamp: "2026-06-12T00:00:00Z" }, { id: "c2", text: "b", timestamp: "2026-06-12T00:00:00Z" }], paging: { next: "https://graph.instagram.com/n" } });
    expect((await meta.getRecentMediaComments("tok", "m1", 0, 1)).map((c) => c.id)).toEqual(["c1"]);
  });
});

describe("follower series", () => {
  it("asks for a clamped daily window and maps deltas", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
    reply({ data: [{ name: "follower_count", values: [{ value: 3, end_time: "2026-06-14T07:00:00+0000" }, { value: undefined }] }] });
    const series = await meta.getFollowerCountSeries("tok", "ig1", 90);
    expect(series).toEqual([
      { date: "2026-06-14", delta: 3 },
      { date: "2026-06-15", delta: 0 },
    ]);
    const until = Math.floor(Date.parse("2026-06-15T12:00:00Z") / 1000);
    expect(sent[0].query).toEqual({
      metric: "follower_count",
      period: "day",
      since: String(until - 29 * 86_400),
      until: String(until),
      access_token: "tok",
    });
    reply({ data: [] });
    await meta.getFollowerCountSeries("tok", "ig1", 0);
    expect(sent[1].query.since).toBe(String(until));
  });

  it("returns null when the metric is missing or fails, but rethrows a permission error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    reply({ data: [{ name: "reach", values: [{ value: 1 }] }] });
    expect(await meta.getFollowerCountSeries("tok", "ig1")).toBeNull();
    reply({ data: [{ name: "follower_count", values: [] }] });
    expect(await meta.getFollowerCountSeries("tok", "ig1")).toBeNull();
    reply({ error: { message: "too small", code: 1 } }, 400);
    expect(await meta.getFollowerCountSeries("tok", "ig1")).toBeNull();
    expect(warn).toHaveBeenCalledWith("[Instagram] follower_count insights unavailable:", expect.stringContaining("too small"));
    reply({ error: { message: "no scope", code: 10 } }, 400);
    await expect(meta.getFollowerCountSeries("tok", "ig1")).rejects.toBeInstanceOf(meta.PermissionError);
    warn.mockRestore();
  });
});

describe("errors", () => {
  it("maps Meta codes to typed errors with a token-free path", async () => {
    const cases: Array<[number, unknown]> = [
      [190, meta.TokenExpiredError],
      [368, meta.RateLimitError],
      [4, meta.RateLimitError],
      [17, meta.RateLimitError],
      [10, meta.PermissionError],
      [100, meta.PermissionError],
      [200, meta.PermissionError],
      [2, meta.MetaApiError],
    ];
    for (const [code, type] of cases) {
      reply(
        { error: { message: "boom", type: "OAuthException", code, error_subcode: 33, fbtrace_id: "TR" } },
        400,
        "https://graph.instagram.com/v99.0/me?access_token=SECRET"
      );
      const err = await meta.getUserInfo("tok").catch((e) => e);
      expect(err).toBeInstanceOf(type);
      expect(err.message).toBe(`boom (/v99.0/me) [code=${code} sub=33 type=OAuthException trace=TR]`);
      expect(err.message).not.toContain("SECRET");
      expect(err.fbTraceId).toBe("TR");
    }
  });

  it("keeps the subcode only on the generic error, and the fixed codes on typed ones", async () => {
    reply({ error: { message: "x", type: "T", code: 2, error_subcode: 7 } }, 400);
    const generic = await meta.getUserInfo("tok").catch((e) => e);
    expect([generic.name, generic.code, generic.subcode]).toEqual(["MetaApiError", 2, 7]);
    reply({ error: { message: "x", type: "T", code: 4, error_subcode: 7 } }, 400);
    const rate = await meta.getUserInfo("tok").catch((e) => e);
    expect([rate.name, rate.code, rate.subcode]).toEqual(["RateLimitError", 368, undefined]);
    reply({ error: { message: "x", type: "T", code: 200 } }, 400);
    expect((await meta.getUserInfo("tok").catch((e) => e)).code).toBe(100);
    reply({ error: { message: "x", type: "T", code: 190 } }, 400);
    expect((await meta.getUserInfo("tok").catch((e) => e)).name).toBe("TokenExpiredError");
  });

  it("treats an error body on a 200 as an error, and falls back to the HTTP status", async () => {
    reply({ error: { message: "hidden", code: 2 } }, 200);
    expect(await meta.getUserInfo("tok").catch((e) => e)).toBeInstanceOf(meta.MetaApiError);
    reply({ nope: true }, 503);
    const err = await meta.getUserInfo("tok").catch((e) => e);
    expect(err.message).toBe("Unknown Meta API error [code=503 sub=- type=- trace=-]");
    expect(err.code).toBe(503);
  });

  it("turns errors into words an owner can act on", () => {
    expect(meta.plainMetaError(new Error("x"), "fallback")).toBe("fallback");
    expect(meta.plainMetaError("str", "fallback")).toBe("fallback");
    expect(meta.plainMetaError(new meta.MetaApiError(1, undefined, undefined, "Raw meta words"), "f")).toBe("Raw meta words");
    const off = meta.plainMetaError(
      new meta.PermissionError("The user has DISABLED access to Instagram Direct Messaging for this app"),
      "f"
    );
    expect(off).toBe(
      "Instagram is blocking messages for this account. In the Instagram app open Settings and activity, then Messages and story replies, Message controls, Connected tools, and turn on Allow access to messages."
    );
  });

  it("builds the typed errors with their fixed codes", () => {
    const t = new meta.TokenExpiredError("m", "tr");
    expect([t.name, t.code, t.subcode, t.fbTraceId, t.message, t instanceof meta.MetaApiError, t instanceof Error]).toEqual([
      "TokenExpiredError", 190, undefined, "tr", "m", true, true,
    ]);
    expect(new meta.RateLimitError("m").code).toBe(368);
    expect(new meta.PermissionError("m").code).toBe(100);
    const g = new meta.MetaApiError(5, 6, "tr", "msg");
    expect([g.name, g.code, g.subcode]).toEqual(["MetaApiError", 5, 6]);
  });
});

describe("webhook subscription", () => {
  it("lists the fields we subscribe to", () => {
    expect(meta.WEBHOOK_FIELDS).toEqual([
      "comments", "messages", "messaging_postbacks", "messaging_seen", "messaging_referral",
      "message_reactions", "message_edit", "mentions", "live_comments", "standby", "story_insights",
    ]);
  });

  it("subscribes to everything in one call when Meta allows it", async () => {
    reply({ success: true });
    const r = await meta.subscribeInstagramAccountToWebhooks("acct", "tok");
    expect(r).toEqual({ success: true, fields: [...meta.WEBHOOK_FIELDS], refused: [] });
    expect(sent).toEqual([
      {
        method: "POST",
        host: "graph.instagram.com",
        path: "/v99.0/acct/subscribed_apps",
        query: { subscribed_fields: meta.WEBHOOK_FIELDS.join(",") },
        headers: { Authorization: "Bearer tok" },
        body: undefined,
      },
    ]);
  });

  it("falls back to one field at a time and keeps what Meta accepts", async () => {
    reply({ error: { message: "bad field", code: 100 } }, 400);
    for (const f of meta.WEBHOOK_FIELDS) {
      reply(f === "live_comments" || f === "standby" ? { error: { message: "no", code: 100 } } : { success: true }, f === "live_comments" || f === "standby" ? 400 : 200);
    }
    const r = await meta.subscribeInstagramAccountToWebhooks("acct", "tok");
    expect(r.refused).toEqual(["live_comments", "standby"]);
    expect(r.fields).toEqual(meta.WEBHOOK_FIELDS.filter((f) => f !== "live_comments" && f !== "standby"));
    expect(r.success).toBe(true);
    expect(sent).toHaveLength(1 + meta.WEBHOOK_FIELDS.length);
    expect(sent[2].query.subscribed_fields).toBe("comments,messages");
    expect(sent[sent.length - 1].query.subscribed_fields).toBe(
      "comments,messages,messaging_postbacks,messaging_seen,messaging_referral,message_reactions,message_edit,mentions,story_insights"
    );
  });

  it("rethrows an expired token at once", async () => {
    reply({ error: { message: "expired", code: 190 } }, 400);
    await expect(meta.subscribeInstagramAccountToWebhooks("acct", "tok")).rejects.toBeInstanceOf(meta.TokenExpiredError);
    expect(sent).toHaveLength(1);
  });

  it("surfaces Meta's own error when comments or messages can't be had", async () => {
    reply({ error: { message: "bad", code: 100 } }, 400);
    for (const f of meta.WEBHOOK_FIELDS) reply(f === "messages" ? { error: { message: "no", code: 100 } } : { success: true }, f === "messages" ? 400 : 200);
    reply({ error: { message: "messages refused", code: 100 } }, 400);
    await expect(meta.subscribeInstagramAccountToWebhooks("acct", "tok")).rejects.toThrow(/messages refused/);
    expect(sent[sent.length - 1].query.subscribed_fields).toBe("comments,messages");
  });

  it("reads back the subscribed fields, deduplicated", async () => {
    reply({ data: [{ subscribed_fields: ["comments", "messages"] }, { subscribed_fields: ["messages", "mentions"] }, {}] });
    expect(await meta.getSubscribedFields("acct", "tok")).toEqual(["comments", "messages", "mentions"]);
    reply({});
    expect(await meta.getSubscribedFields("acct", "tok")).toEqual([]);
    expect(sent[0]).toEqual({
      method: "GET",
      host: "graph.instagram.com",
      path: "/v99.0/acct/subscribed_apps",
      query: {},
      headers: { Authorization: "Bearer tok" },
      body: undefined,
    });
  });
});

describe("messenger profile", () => {
  it("sets, reads and clears ice breakers and the menu", async () => {
    const out: unknown[] = [];
    const qs = Array.from({ length: 5 }, (_, i) => ({ question: `Q${i}`, payload: `P${i}` }));
    out.push(await meta.setIceBreakers("tok", "ig1", qs));
    reply({ data: [{ call_to_actions: [qs[0]] }] });
    out.push(await meta.getIceBreakers("tok", "ig1"));
    reply({ data: [{ ice_breakers: [{ call_to_actions: [qs[1]] }] }] });
    out.push(await meta.getIceBreakers("tok", "ig1"));
    reply({});
    out.push(await meta.getIceBreakers("tok", "ig1"));
    out.push(await meta.deleteIceBreakers("tok", "ig1"));
    const items: meta.MenuItem[] = [
      { type: "postback", title: "A postback title longer than thirty", payload: "PB" },
      { type: "web_url", title: "Site", url: "https://x.test" },
      ...Array.from({ length: 4 }, (_, i) => ({ type: "postback" as const, title: `M${i}`, payload: `M${i}` })),
    ];
    out.push(await meta.setPersistentMenu("tok", "ig1", items));
    out.push(await meta.deletePersistentMenu("tok", "ig1"));
    expect(out).toMatchSnapshot();
    expect(sent).toMatchSnapshot();
  });
});
