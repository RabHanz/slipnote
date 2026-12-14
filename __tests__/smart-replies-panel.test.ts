import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for React's hooks: state, refs and callbacks live in slots; effects run after a render when deps change.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], next: 0, pending: [] as Array<() => void>, cleanups: [] as Array<() => void> }));
vi.mock("react", async (real) => {
  const changed = (a?: unknown[], b?: unknown[]) => !a || !b || a.length !== b.length || a.some((d, i) => !Object.is(d, b[i]));
  return {
    ...(await real<object>()),
    useState: (initial: unknown) => {
      const at = hooks.next++;
      if (!(at in hooks.slots)) hooks.slots[at] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [hooks.slots[at], (v: unknown) => void (hooks.slots[at] = typeof v === "function" ? (v as (p: unknown) => unknown)(hooks.slots[at]) : v)];
    },
    useRef: (initial: unknown) => {
      const at = hooks.next++;
      if (!(at in hooks.slots)) hooks.slots[at] = { current: initial };
      return hooks.slots[at];
    },
    useCallback: (fn: unknown, deps: unknown[]) => {
      const at = hooks.next++;
      const before = hooks.slots[at] as { fn: unknown; deps: unknown[] } | undefined;
      if (!before || changed(deps, before.deps)) hooks.slots[at] = { fn, deps };
      return (hooks.slots[at] as { fn: unknown }).fn;
    },
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      const at = hooks.next++;
      const before = hooks.slots[at] as { deps?: unknown[]; cleanup?: void | (() => void) } | undefined;
      if (before && !changed(deps, before.deps)) return;
      hooks.slots[at] = { deps, cleanup: before?.cleanup };
      hooks.pending.push(() => {
        const slot = hooks.slots[at] as { cleanup?: void | (() => void) };
        if (typeof slot.cleanup === "function") slot.cleanup();
        slot.cleanup = effect();
      });
    },
  };
});

import SmartRepliesPanel from "../components/smart-replies-panel";
import type { SmartReplyItem } from "@/lib/capabilities/handlers/smart-replies";

function render(accountId = "acct_1") {
  hooks.next = 0;
  const tree = (SmartRepliesPanel as (p: { accountId: string }) => ReactElement)({ accountId });
  hooks.pending.splice(0).forEach((run) => run());
  return tree;
}
/** Unmount: run every effect's cleanup. */
function unmount() {
  for (const slot of hooks.slots) {
    const cleanup = (slot as { cleanup?: unknown } | undefined)?.cleanup;
    if (typeof cleanup === "function") cleanup();
  }
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
function all(node: ReactNode, match: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n) => all(n, match));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  // Expand our own (hook-free) components the way React would, so the search sees what they render.
  if (typeof node.type === "function") return all((node.type as (p: unknown) => ReactNode)(node.props), match);
  return [...(match(node) ? [node] : []), ...all(node.props.children as ReactNode, match)];
}
const html = (tree: ReactElement) => renderToStaticMarkup(tree);
const buttons = (tree: ReactNode) => all(tree, (el) => el.type === "button");
const textareas = (tree: ReactNode) => all(tree, (el) => el.type === "textarea");

const item = (over: Partial<SmartReplyItem> = {}): SmartReplyItem => ({
  id: "s1",
  automationName: "Start",
  commenterName: "ann",
  commentText: "how do I get the guide?",
  category: "question",
  source: "model",
  provider: "claude",
  publicReply: "Sent it to your DMs",
  dmOpener: "Here you go",
  sendResource: true,
  status: "PENDING_APPROVAL",
  note: null,
  createdAt: "2026-12-14T08:00:00Z",
  ...over,
});

let list: { body: unknown } | Error;
let decision: { body: unknown } | Error;
let fetchMock: ReturnType<typeof vi.fn>;
let intervals: Array<{ fn: () => void; ms: number; id: number }>;
let cleared: number[];

beforeEach(() => {
  hooks.slots = [];
  hooks.pending = [];
  list = { body: { success: true, data: { items: [] } } };
  decision = { body: { success: true } };
  fetchMock = vi.fn(async (url: string) => {
    const reply = url.startsWith("/api/smart-replies?") ? list : decision;
    if (reply instanceof Error) throw reply;
    return { json: async () => reply.body };
  });
  vi.stubGlobal("fetch", fetchMock);
  intervals = [];
  cleared = [];
  vi.stubGlobal("window", {
    setInterval: (fn: () => void, ms: number) => intervals.push({ fn, ms, id: intervals.length + 1 }) && intervals.length,
    clearInterval: (id: number) => cleared.push(id),
  });
  vi.spyOn(Date.prototype, "toLocaleString").mockReturnValue("14/12/2026, 13:00:00");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the smart replies panel", () => {
  it("shows Loading, then the empty note", async () => {
    expect(html(render())).toBe('<p class="px-1 py-6 text-sm text-muted">Loading…</p>');
    expect(fetchMock).toHaveBeenCalledWith("/api/smart-replies?instagramAccountId=acct_1", { cache: "no-store" });
    await flush();
    expect(html(render())).toMatchSnapshot();
  });

  it("stays on Loading with no account, and asks nothing", async () => {
    render("");
    await flush();
    expect(html(render(""))).toContain("Loading…");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the replies waiting for you with editable words, and the history", async () => {
    list = {
      body: {
        success: true,
        data: {
          items: [
            item(),
            item({ id: "s2", sendResource: false, commenterName: null, category: "keyword_only", dmOpener: null, publicReply: null }),
            item({ id: "s3", status: "SENT", category: "odd_new_category", note: "Sent by the model" }),
            item({ id: "s4", status: "MYSTERY", publicReply: null }),
          ],
        },
      },
    };
    render();
    await flush();
    expect(html(render())).toMatchSnapshot();
  });

  it("keeps a failed list read as what it had, and stops Loading", async () => {
    list = { body: { success: false } };
    render();
    await flush();
    expect(html(render())).toContain("No smart replies yet.");
  });

  it("checks again every 15 seconds and stops when closed", async () => {
    render();
    await flush();
    expect(intervals.map((i) => i.ms)).toEqual([15_000]);
    intervals[0].fn();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    unmount();
    expect(cleared).toEqual([1]);
  });

  it("sends the words as edited, reloads, and frees the buttons", async () => {
    list = { body: { success: true, data: { items: [item()] } } };
    render();
    await flush();
    let tree = render();
    (textareas(tree)[1].props.onChange as (e: unknown) => void)({ target: { value: "Here it is" } });
    tree = render();
    expect(textareas(tree).map((t) => t.props.value)).toEqual(["Sent it to your DMs", "Here it is"]);
    const pending = (buttons(tree)[0].props.onClick as () => void)();
    expect(buttons(render()).map((b) => b.props.disabled)).toEqual([true, true]);
    await pending;
    await flush();
    expect(fetchMock).toHaveBeenCalledWith("/api/smart-replies/s1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "approve", publicReply: "Sent it to your DMs", dmOpener: "Here it is" }),
    });
    expect(fetchMock.mock.calls.filter(([u]) => String(u).startsWith("/api/smart-replies?"))).toHaveLength(2);
    expect(buttons(render()).map((b) => b.props.disabled)).toEqual([false, false]);
  });

  it("sends a plain rejection when nothing was edited", async () => {
    list = { body: { success: true, data: { items: [item({ sendResource: false })] } } };
    render();
    await flush();
    const tree = render();
    expect(textareas(tree)).toHaveLength(1);
    (buttons(tree)[1].props.onClick as () => void)();
    await flush();
    expect(fetchMock.mock.calls.find(([u]) => u === "/api/smart-replies/s1")![1].body).toBe(JSON.stringify({ action: "reject" }));
  });

  it("says when a decision didn't save", async () => {
    list = { body: { success: true, data: { items: [item()] } } };
    render();
    await flush();
    decision = { body: { success: false, error: "The 7 days are up" } };
    (buttons(render())[0].props.onClick as () => void)();
    await flush();
    expect(html(render())).toContain('<p class="text-sm text-error">The 7 days are up</p>');
    decision = { body: null };
    (buttons(render())[0].props.onClick as () => void)();
    await flush();
    expect(html(render())).toContain("Could not save that. Try again.");
  });

  it("stops Loading when the first check can't connect, and keeps what it had on a later one", async () => {
    list = new Error("offline");
    render();
    await flush();
    expect(html(render())).toContain("No smart replies yet.");
    list = { body: { success: true, data: { items: [item({ status: "SENT" })] } } };
    intervals[0].fn();
    await flush();
    list = new Error("offline");
    intervals[0].fn();
    await flush();
    expect(html(render())).toContain("how do I get the guide?");
  });

  it("frees the buttons and says so when a decision can't connect", async () => {
    list = { body: { success: true, data: { items: [item()] } } };
    render();
    await flush();
    decision = new Error("offline");
    (buttons(render())[0].props.onClick as () => void)();
    await flush();
    const tree = render();
    expect(html(tree)).toContain("Could not save that. Try again.");
    expect(buttons(tree).map((b) => b.props.disabled)).toEqual([false, false]);
  });

  it("drops a slow answer for an account no longer shown", async () => {
    let answerFirst!: (v: { json: () => Promise<unknown> }) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    render("acct_1");
    list = { body: { success: true, data: { items: [item({ id: "b1", commentText: "second account" })] } } };
    render("acct_2");
    await flush();
    answerFirst({ json: async () => ({ success: true, data: { items: [item({ commentText: "first account" })] } }) });
    await flush();
    const page = html(render("acct_2"));
    expect(page).toContain("second account");
    expect(page).not.toContain("first account");
  });
});
