import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for React's hooks: state lives in slots, effects run after a render when their deps change.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  next: 0,
  pending: [] as Array<() => void>,
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useState: (initial: unknown) => {
    const at = hooks.next++;
    if (!(at in hooks.slots)) hooks.slots[at] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    return [hooks.slots[at], (v: unknown) => void (hooks.slots[at] = typeof v === "function" ? (v as (p: unknown) => unknown)(hooks.slots[at]) : v)];
  },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    const at = hooks.next++;
    const before = hooks.slots[at] as { deps?: unknown[]; cleanup?: void | (() => void) } | undefined;
    const changed = !before || !deps || !before.deps || deps.some((d, i) => !Object.is(d, before.deps![i]));
    if (!changed) return;
    hooks.slots[at] = { deps, cleanup: before?.cleanup };
    hooks.pending.push(() => {
      const slot = hooks.slots[at] as { cleanup?: void | (() => void) };
      if (typeof slot.cleanup === "function") slot.cleanup();
      slot.cleanup = effect();
    });
  },
}));
vi.mock("@/components/account-select", () => ({
  // Renders nothing; the page's HTML lists its props instead.
  default: function AccountSelect() {
    return null;
  },
}));

import LeadsPage from "../app/(dashboard)/leads/page";

function render() {
  hooks.next = 0;
  const tree = (LeadsPage as () => ReactElement)();
  const effects = hooks.pending.splice(0);
  effects.forEach((run) => run());
  return tree;
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
function find(node: ReactNode, match: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = find(n, match);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  if (match(node)) return node;
  return find(node.props.children as ReactNode, match);
}
const select = (tree: ReactNode) => find(tree, (el) => typeof el.type === "function" && el.type.name === "AccountSelect");
/** The page's HTML, with the account picker shown as its props. */
function html(tree: ReactElement) {
  const picker = select(tree);
  const text = renderToStaticMarkup(tree);
  return picker ? `${text}\n[AccountSelect value=${picker.props.value} includeAll=${picker.props.includeAll} accounts=${(picker.props.accounts as unknown[]).length}]` : text;
}

type Reply = { ok: boolean; body: unknown } | Promise<{ ok: boolean; body: unknown }>;
let replies: Record<string, (() => Reply) | undefined>;
let fetchMock: ReturnType<typeof vi.fn>;
const lead = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  createdAt: "2026-12-14T08:00:00Z",
  account: "shop",
  username: "ann",
  kind: "email",
  value: "ann@example.com",
  campaign: "Start",
  emailSent: true,
  keyword: "start",
  post: "https://www.instagram.com/p/C1/",
  partner: null,
  ...over,
});

beforeEach(() => {
  hooks.slots = [];
  hooks.pending = [];
  replies = {};
  fetchMock = vi.fn(async (url: string) => {
    const reply = await (replies[url.split("?")[0]]?.() ?? { ok: true, body: { success: false } });
    if (!reply.ok) throw new Error("offline");
    return { json: async () => reply.body };
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(Date.prototype, "toLocaleString").mockReturnValue("14/12/2026, 13:00:00");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the leads page", () => {
  it("loads the accounts and every account's leads, showing Loading until they come", async () => {
    replies["/api/instagram/accounts"] = () => ({ ok: true, body: { success: true, data: { instagramAccounts: [{ id: "a1" }, { id: "a2" }] } } });
    replies["/api/leads"] = () => ({ ok: true, body: { success: true, data: { leads: [] } } });
    expect(html(render())).toMatchSnapshot("loading");
    expect(fetchMock.mock.calls).toEqual([["/api/instagram/accounts"], ["/api/leads?instagramAccountId=all", { cache: "no-store" }]]);
    await flush();
    expect(html(render())).toMatchSnapshot("empty, with the account picker");
  });

  it("shows each lead with where it came from", async () => {
    replies["/api/leads"] = () => ({
      ok: true,
      body: {
        success: true,
        data: {
          leads: [
            lead(),
            lead({ id: "l2", username: null, kind: "phone", value: "+44 7700 900000", keyword: null, post: null, partner: "ManyChat", campaign: null }),
            lead({ id: "l3", emailSent: false, keyword: null, post: "http://instagram.com/reel/X/" }),
            lead({ id: "l4", keyword: null, post: null, partner: null }),
          ],
        },
      },
    });
    render();
    await flush();
    expect(html(render())).toMatchSnapshot();
  });

  it("hides the picker with one account, and treats failures as nothing", async () => {
    replies["/api/instagram/accounts"] = () => ({ ok: true, body: { success: true, data: { instagramAccounts: [{ id: "a1" }] } } });
    replies["/api/leads"] = () => ({ ok: false, body: null });
    render();
    await flush();
    let tree = render();
    expect(select(tree)).toBeUndefined();
    expect(renderToStaticMarkup(tree)).toContain("No leads yet.");

    hooks.slots = [];
    replies["/api/instagram/accounts"] = () => ({ ok: false, body: null });
    replies["/api/leads"] = () => ({ ok: true, body: { success: false } });
    render();
    await flush();
    tree = render();
    expect(select(tree)).toBeUndefined();
    expect(renderToStaticMarkup(tree)).toContain("No leads yet.");

    hooks.slots = [];
    replies["/api/instagram/accounts"] = () => ({ ok: true, body: { success: true, data: {} } });
    render();
    await flush();
    expect(select(render())).toBeUndefined();
  });

  it("reloads the leads and the CSV link for the account picked", async () => {
    replies["/api/instagram/accounts"] = () => ({ ok: true, body: { success: true, data: { instagramAccounts: [{ id: "a1" }, { id: "a2" }] } } });
    replies["/api/leads"] = () => ({ ok: true, body: { success: true, data: { leads: [lead()] } } });
    render();
    await flush();
    (select(render())!.props.onChange as (id: string) => void)("a2");
    const tree = render();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/leads?instagramAccountId=a2", { cache: "no-store" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(renderToStaticMarkup(tree)).toContain('href="/api/leads?instagramAccountId=a2&amp;format=csv"');
  });

  it("drops a slow reply for an account no longer picked", async () => {
    replies["/api/instagram/accounts"] = () => ({ ok: true, body: { success: true, data: { instagramAccounts: [{ id: "a1" }, { id: "a2" }] } } });
    let answerAll!: (r: { ok: boolean; body: unknown }) => void;
    replies["/api/leads"] = () => new Promise((resolve) => (answerAll = resolve));
    render();
    await flush();
    replies["/api/leads"] = () => ({ ok: true, body: { success: true, data: { leads: [lead({ id: "l2", value: "picked@example.com" })] } } });
    (select(render())!.props.onChange as (id: string) => void)("a2");
    render();
    await flush();
    answerAll({ ok: true, body: { success: true, data: { leads: [lead({ value: "stale@example.com" })] } } });
    await flush();
    const page = renderToStaticMarkup(render());
    expect(page).toContain("picked@example.com");
    expect(page).not.toContain("stale@example.com");
  });
});
