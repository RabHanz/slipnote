import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

process.env.TZ = "UTC";

const { m, stub } = vi.hoisted(() => ({
  // Children stay black boxes: a tag with their props.
  stub: (tag: string) => (props: Record<string, unknown>) => ({
    type: tag,
    props: Object.fromEntries(
      Object.entries(props).map(([k, v]) => [k, typeof v === "object" && v !== null ? JSON.stringify(v) : v])
    ),
  }),
  m: {
    search: new URLSearchParams(),
    calls: [] as Array<[string, string, unknown?]>,
    // A route whose name is in here waits until the test calls release(name).
    held: new Map<string, Array<() => void>>(),
    holding: new Set<string>(),
    answers: {} as Record<string, unknown>,
  },
}));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  ...(await import("./support/hooks")).hooks,
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => m.search }));
vi.mock("next/link", () => ({ default: (p: Record<string, unknown>) => ({ type: "a", props: p }) }));
vi.mock("@/components/account-select", () => ({ default: stub("account-select") }));
vi.mock("@/components/smart-replies-panel", () => ({ default: stub("smart-replies") }));
vi.mock("@/components/needs-you-panel", () => ({ default: stub("needs-you") }));

import { createElement } from "react";
import { mount, text } from "./support/hooks";
import InboxPage from "../app/(dashboard)/inbox/page";

// ---- a browser without a DOM: session storage, intervals, fetch ----

const storage = new Map<string, string>();
const timers = new Map<number, { run: () => void; ms: number }>();
let timerId = 0;
vi.stubGlobal("window", {
  sessionStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
  },
  setInterval: (run: () => void, ms: number) => (timers.set(++timerId, { run, ms }), timerId),
  clearInterval: (id: number) => void timers.delete(id),
});
const intervals = (ms: number) => [...timers.values()].filter((t) => t.ms === ms);

function route(method: string, url: string): string {
  const path = url.split("?")[0];
  if (path === "/api/workspace/members") return "members";
  if (path === "/api/instagram/accounts") return "accounts";
  if (path === "/api/instagram/conversations") return method === "POST" ? "send" : "list";
  if (path.startsWith("/api/instagram/conversations/")) return method === "PATCH" ? "patch" : "thread";
  throw new Error(`unexpected fetch ${method} ${url}`);
}

vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(init.body) : undefined;
  m.calls.push(body === undefined ? [method, url] : [method, url, body]);
  const name = route(method, url);
  if (m.holding.has(name)) await new Promise<void>((go) => m.held.set(name, [...(m.held.get(name) ?? []), go]));
  const answer = m.answers[name];
  const value = typeof answer === "function" ? answer(url, body) : answer;
  if (value instanceof Error) throw value;
  return { json: async () => value };
});

// ---- data ----

const conversations = [
  { id: "c1", contact: { id: "p1", username: "maya" }, updatedTime: "2026-12-14T11:30:00Z", lastMessage: { text: "is it in stock?", fromMe: false, createdTime: "2026-12-14T11:30:00Z" } },
  { id: "c2", contact: { id: "p2", username: null }, updatedTime: "2026-12-13T08:00:00Z", lastMessage: { text: "Sent!", fromMe: true, createdTime: "2026-12-13T08:00:00Z" } },
  { id: "c3", contact: { id: "p3", username: "sam" }, updatedTime: "2026-12-01T09:00:00Z", lastMessage: null },
  { id: "c4", contact: { id: "p4", username: "lee" }, updatedTime: "2026-12-01T07:00:00Z", lastMessage: { text: "Sent a photo", fromMe: false, createdTime: null } },
];
const openThread = {
  messages: [
    { id: "x1", text: "is it in stock?", fromMe: false, fromUsername: "maya", createdTime: "2026-12-14T10:00:00Z" },
    { id: "x2", text: "Yes!\nSize M too", fromMe: true, fromUsername: null, createdTime: "2026-12-14T10:05:00Z" },
  ],
  automationPaused: false,
  assignedToUserId: "u2",
};
const closedThread = {
  messages: [{ id: "y1", text: "thanks", fromMe: false, fromUsername: null, createdTime: "2026-12-12T09:00:00Z" }],
  automationPaused: true,
  assignedToUserId: null,
};

const ok = (data: unknown) => ({ success: true, data });

function release(name: string) {
  m.holding.delete(name);
  for (const go of m.held.get(name) ?? []) go();
  m.held.delete(name);
}

const render = () => mount(() => createElement(InboxPage));
type Page = Awaited<ReturnType<typeof render>>;
const conversationButton = (page: Page, handle: string) =>
  page.one((n) => n.tag === "button" && text(n).startsWith(`@${handle}`), `conversation @${handle}`);
const composer = (page: Page) => page.one((n) => n.tag === "textarea", "composer");
const calls = (name: string) => m.calls.filter(([method, url]) => route(method, url) === name);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
  m.search = new URLSearchParams();
  m.calls = [];
  m.held.clear();
  m.holding.clear();
  storage.clear();
  timers.clear();
  m.answers = {
    members: ok({ members: [
      { user: { id: "u1", name: "Owner", email: "o@x.test" } },
      { user: { id: "u2", name: null, email: "b@x.test" } },
    ] }),
    accounts: ok({
      instagramAccounts: [
        { id: "a1", username: "brand", instagramId: "ig1" },
        { id: "a2", username: "other", instagramId: "ig2" },
      ],
      selectedInstagramAccountId: "a1",
    }),
    list: (url: string) => ok({ conversations: url.includes("a2") ? [] : conversations }),
    thread: (url: string) => ok(url.includes("/c2?") ? closedThread : openThread),
    send: ok({}),
    patch: (_url: string, body: { paused?: boolean }) => ok({ automationPaused: body.paused ?? false }),
  };
});

afterEach(() => vi.useRealTimers());

describe("inbox: the conversation list", () => {
  it("picks the account the server marks, remembers it, and lists conversations by day", async () => {
    const page = await render();
    expect(m.calls).toEqual([
      ["GET", "/api/workspace/members"],
      ["GET", "/api/instagram/accounts"],
      ["GET", "/api/instagram/conversations?instagramAccountId=a1"],
    ]);
    expect(storage.get("inbox:selectedAccount")).toBe("a1");
    expect(JSON.parse(storage.get("inbox:convs:a1")!).data).toEqual(conversations);
    expect(page.html).toMatchSnapshot();
  });

  it("keeps a remembered account that is still connected", async () => {
    storage.set("inbox:selectedAccount", "a2");
    const page = await render();
    expect(calls("list").map(([, url]) => url)).toEqual(["/api/instagram/conversations?instagramAccountId=a2"]);
    expect(page.html).toContain("No conversations yet.");
    expect(page.one((n) => n.tag === "account-select", "account picker").props.value).toBe("a2");
  });

  it("drops a remembered account that is gone, after asking for it once", async () => {
    storage.set("inbox:selectedAccount", "gone");
    await render();
    expect(calls("list").map(([, url]) => url)).toEqual([
      "/api/instagram/conversations?instagramAccountId=gone",
      "/api/instagram/conversations?instagramAccountId=a1",
    ]);
    expect(storage.get("inbox:selectedAccount")).toBe("a1");
  });

  it("falls back to the first account, and hides the picker for one account", async () => {
    m.answers.accounts = ok({ instagramAccounts: [{ id: "a9", username: "solo", instagramId: "ig9" }], selectedInstagramAccountId: null });
    const page = await render();
    expect(storage.get("inbox:selectedAccount")).toBe("a9");
    expect(page.find((n) => n.tag === "account-select")).toEqual([]);
  });

  it("shows Loading until the first list arrives, or a recent cached list at once", async () => {
    m.holding.add("list");
    const cold = await render();
    expect(cold.html).toContain("Loading…");
    release("list");
    await cold.act(() => {});
    expect(cold.html).toContain("@maya");

    storage.clear();
    storage.set("inbox:selectedAccount", "a1");
    storage.set("inbox:convs:a1", JSON.stringify({ data: conversations.slice(0, 1), ts: Date.now() }));
    m.holding.add("list");
    const warm = await render();
    expect(warm.html).not.toContain("Loading…");
    expect(warm.html).toContain("@maya");
    release("list");
  });

  it("says why the list failed, in red", async () => {
    m.answers.list = { success: false, error: "Instagram is down" };
    expect((await render()).html).toContain('<p class="px-4 py-6 text-sm text-error">Instagram is down</p>');
    m.answers.list = { success: false };
    expect((await render()).html).toContain(">Failed to load conversations<");
    m.answers.list = new Error("offline");
    expect((await render()).html).toContain(">Failed to load conversations<");
  });

  it("refreshes the list every 12 seconds without showing Loading, keeping it when a refresh fails", async () => {
    const page = await render();
    expect(intervals(12_000)).toHaveLength(1);
    m.answers.list = { success: false, error: "blip" };
    await page.act(() => intervals(12_000)[0].run());
    expect(calls("list")).toHaveLength(2);
    expect(page.html).toContain("@maya");
    expect(page.html).not.toContain("blip");
  });

  it("switching account closes the thread and loads that account's list", async () => {
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    const picker = page.one((n) => n.tag === "account-select", "account picker");
    await page.act(() => (picker.props.onChange as (id: string) => void)("a2"));
    expect(page.html).toContain("Pick someone on the left to read and reply.");
    expect(page.html).toContain("No conversations yet.");
    expect(storage.get("inbox:selectedAccount")).toBe("a2");
  });
});

describe("inbox: a thread", () => {
  it("opens with its messages, who answers, the pause switch and the time left to reply", async () => {
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    expect(calls("thread").map(([, url]) => url)).toEqual([
      "/api/instagram/conversations/c1?instagramAccountId=a1&contactId=p1",
    ]);
    expect(page.html).toMatchSnapshot();
    expect(page.html).toContain("You can reply for 22 h more.");
    expect(page.one((n) => n.tag === "select", "assignee").props.value).toBe("u2");
    expect(JSON.parse(storage.get("inbox:msgs:c1")!).data).toEqual(openThread.messages);
  });

  it("shows what a message without words holds, never an empty bubble", async () => {
    const at = "2026-12-14T10:00:00Z";
    const them = { text: "", fromMe: false, fromUsername: "maya", createdTime: at };
    m.answers.thread = ok({
      ...openThread,
      messages: [
        { ...them, id: "1", content: { kind: "reel", title: "Three fixes", url: "https://www.instagram.com/reel/AAA111/" } },
        { ...them, id: "2", content: { kind: "photo", image: "https://cdn.example.test/p.jpg", url: "https://cdn.example.test/p.jpg" } },
        { ...them, id: "3", content: { kind: "voice", url: "https://cdn.example.test/v.m4a" } },
        { ...them, id: "4", fromMe: true, content: { kind: "card", title: "Your link", buttons: ["Open it"] } },
        { ...them, id: "5", content: { kind: "unavailable" } },
        { ...them, id: "6", text: "love it", content: { kind: "story_reply" }, reaction: "\u2764" },
      ],
    });
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    for (const words of ["Shared a reel", "Three fixes", "Open the reel", "Sent a photo", "Sent a voice message", "Your link", "Open it", "Replied to a story", "love it", "\u2764", "Read it on Instagram"]) {
      expect(page.html).toContain(words);
    }
    expect(page.html).toContain('href="https://ig.me/m/maya"');
    expect(page.html).toContain('<audio src="https://cdn.example.test/v.m4a"');
  });

  it("paints cached messages at once when a thread opens", async () => {
    storage.set("inbox:msgs:c1", JSON.stringify({ data: openThread.messages.slice(0, 1), ts: Date.now() }));
    const page = await render();
    m.holding.add("thread");
    await page.click(conversationButton(page, "maya"));
    expect(page.html).not.toContain("Loading…");
    expect(page.html).toContain('<p class="whitespace-pre-wrap break-words">is it in stock?</p>');
    release("thread");
  });

  it("locks the composer once the 24-hour window has closed", async () => {
    const page = await render();
    await page.click(conversationButton(page, "unknown"));
    expect(page.html).toMatchSnapshot();
    const box = composer(page);
    expect(box.props.disabled).toBe(true);
    await page.change(box, "late reply");
    await page.keyDown(composer(page), "Enter");
    expect(calls("send")).toEqual([]);
    expect(page.byText("button", "Send").props.disabled).toBe(true);
  });

  it("hides the assignee picker for a team of one", async () => {
    m.answers.members = ok({ members: [{ user: { id: "u1", name: "Owner", email: "o@x.test" } }] });
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    expect(page.find((n) => n.tag === "select")).toEqual([]);
  });

  it("refreshes the open thread every 12 seconds", async () => {
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    expect(intervals(12_000)).toHaveLength(2);
    await page.act(() => intervals(12_000)[1].run());
    expect(calls("thread")).toHaveLength(2);
  });

  it("goes back to the list", async () => {
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    await page.click(page.byText("button", "Back"));
    expect(page.html).toContain("Pick someone on the left to read and reply.");
  });

  it("pauses and resumes automations for the person", async () => {
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    await page.click(page.byText("button", "Pause automations"));
    expect(calls("patch")).toEqual([
      ["PATCH", "/api/instagram/conversations/c1", { instagramAccountId: "a1", contactId: "p1", contactUsername: "maya", paused: true }],
    ]);
    const on = page.byText("button", "Automations paused · Turn on");
    expect(on.props["aria-pressed"]).toBe(true);
    await page.click(on);
    expect(calls("patch")[1][2]).toMatchObject({ paused: false });
    expect(page.html).toContain(">Pause automations<");
  });

  it("assigns the person to a teammate, or to nobody", async () => {
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    await page.change(page.one((n) => n.tag === "select", "assignee"), "");
    expect(calls("patch")).toEqual([
      ["PATCH", "/api/instagram/conversations/c1", { instagramAccountId: "a1", contactId: "p1", contactUsername: "maya", assignedToUserId: null }],
    ]);
    expect(page.one((n) => n.tag === "select", "assignee").props.value).toBe("");
  });
});

describe("inbox: replying", () => {
  async function typed(reply: string) {
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    await page.change(composer(page), reply);
    return page;
  }

  it("sends on Enter, shows the reply at once, then reloads the thread and the list", async () => {
    const page = await typed("  On its way  ");
    m.holding.add("send");
    const event = await page.keyDown(composer(page), "Enter");
    expect(event.defaultPrevented).toBe(true);
    expect(composer(page).props.value).toBe("");
    expect(page.html).toContain("On its way</p>");
    expect(page.byText("button", "Sending…").props.disabled).toBe(true);
    m.calls = [];
    release("send");
    await page.act(() => {});
    expect(m.calls).toEqual([
      ["GET", "/api/instagram/conversations/c1?instagramAccountId=a1&contactId=p1"],
      ["GET", "/api/instagram/conversations?instagramAccountId=a1"],
    ]);
    expect(page.byText("button", "Send").props.disabled).toBe(true);
  });

  it("posts the trimmed text to the conversation", async () => {
    const page = await typed("  On its way  ");
    await page.click(page.byText("button", "Send"));
    expect(calls("send")).toEqual([
      ["POST", "/api/instagram/conversations", { instagramAccountId: "a1", conversationId: "c1", recipientId: "p1", text: "On its way" }],
    ]);
  });

  it("gives the draft back and says why when Instagram refuses", async () => {
    m.answers.send = { success: false, error: "This account reached Instagram's hourly message limit." };
    const page = await typed("hello");
    await page.keyDown(composer(page), "Enter");
    expect(composer(page).props.value).toBe("hello");
    expect(page.html).toContain("<p class=\"mb-2 text-xs text-error\">This account reached Instagram's hourly message limit.</p>");
    expect(page.html).not.toContain("hello</p>");
  });

  it("says Failed to send message when the request itself fails, and clears that on the next thread", async () => {
    m.answers.send = new Error("offline");
    const page = await typed("hello");
    await page.click(page.byText("button", "Send"));
    expect(page.html).toContain(">Failed to send message<");
    expect(composer(page).props.value).toBe("hello");
    await page.click(conversationButton(page, "sam"));
    expect(page.html).not.toContain("Failed to send message");
  });

  it("keeps Shift+Enter for a new line, and sends nothing for a blank draft", async () => {
    const page = await typed("line one");
    const event = await page.keyDown(composer(page), "Enter", true);
    expect(event.defaultPrevented).toBe(false);
    await page.change(composer(page), "   ");
    await page.keyDown(composer(page), "Enter");
    expect(calls("send")).toEqual([]);
  });
});

describe("inbox: tabs", () => {
  it("opens on the tab a link asks for", async () => {
    m.search = new URLSearchParams("view=smart");
    expect((await render()).html).toContain('<smart-replies accountId="a1"></smart-replies>');
    m.search = new URLSearchParams("escalation=e1");
    expect((await render()).html).toContain('<needs-you accountId="a1" focusId="e1"></needs-you>');
    m.search = new URLSearchParams("view=needs");
    expect((await render()).html).toContain('<needs-you accountId="a1"></needs-you>');
  });

  it("switches tabs", async () => {
    const page = await render();
    await page.click(page.byText("button", "Replies for your OK"));
    expect(page.byText("button", "Replies for your OK").props["aria-selected"]).toBe(true);
    expect(page.html).toContain("<smart-replies");
    await page.click(page.byText("button", "Messages"));
    expect(page.html).toContain("Who wrote, latest first");
  });
});

describe("inbox: answers that arrive late", () => {
  it("ignores a slow thread that was left before it loaded", async () => {
    m.answers.thread = (url: string) =>
      ok(url.includes("/c1?") ? openThread : { messages: [{ id: "s1", text: "from sam", fromMe: false, fromUsername: "sam", createdTime: "2026-12-14T11:00:00Z" }], automationPaused: true, assignedToUserId: "u1" });
    const page = await render();
    m.holding.add("thread");
    await page.click(conversationButton(page, "maya"));
    await page.click(conversationButton(page, "sam"));
    const [maya, sam] = m.held.get("thread")!;
    await page.act(() => sam());
    await page.act(() => maya());
    expect(page.html).toContain('<p class="whitespace-pre-wrap break-words">from sam</p>');
    expect(page.html).not.toContain('<p class="whitespace-pre-wrap break-words">is it in stock?</p>');
    expect(page.html).toContain(">Automations paused · Turn on<");
    expect(page.one((n) => n.tag === "select", "assignee").props.value).toBe("u1");
  });

  it("ignores a slow list for an account no longer picked, and drops the old account's error", async () => {
    m.answers.list = (url: string) => (url.includes("a1") ? { success: false, error: "a1 is broken" } : ok({ conversations: [] }));
    const page = await render();
    expect(page.html).toContain("a1 is broken");
    const pick = (id: string) =>
      page.act(() => (page.one((n) => n.tag === "account-select", "account picker").props.onChange as (id: string) => void)(id));

    storage.set("inbox:convs:a2", JSON.stringify({ data: conversations.slice(2, 3), ts: Date.now() }));
    m.holding.add("list");
    await pick("a2");
    expect(page.html).not.toContain("a1 is broken");
    expect(page.html).toContain("@sam");

    await pick("a1");
    expect(page.html).toContain("Loading…");
    m.answers.list = (url: string) => ok({ conversations: url.includes("a1") ? conversations : [] });
    const [forA2, forA1] = m.held.get("list")!;
    await page.act(() => forA2());
    expect(page.html).toContain("Loading…");
    await page.act(() => forA1());
    expect(page.html).toContain("@maya");
  });

  it("keeps the open thread's settings when it is clicked again", async () => {
    const page = await render();
    await page.click(conversationButton(page, "maya"));
    await page.click(page.byText("button", "Pause automations"));
    await page.click(conversationButton(page, "maya"));
    expect(page.html).toContain(">Automations paused · Turn on<");
    expect(page.one((n) => n.tag === "select", "assignee").props.value).toBe("u2");
  });
});
