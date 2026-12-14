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

import FunnelPage from "../app/(dashboard)/funnel/page";

function render() {
  hooks.next = 0;
  const tree = (FunnelPage as () => ReactElement)();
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
  // Look inside the page's own sub-components too (the account picker is a stub).
  if (typeof node.type === "function" && node.type.name !== "AccountSelect") return find((node.type as (p: unknown) => ReactNode)(node.props), match);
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
const ok = (data: unknown) => () => ({ ok: true, body: { success: true, data } });
const line = (over: Record<string, unknown> = {}) => ({
  key: "k1",
  label: "https://www.instagram.com/p/C1/",
  comments: 9,
  matched: 7,
  replies: 6,
  dms: 5,
  clicks: 4,
  emails: 3,
  leads: 2,
  customers: 1,
  revenue_cents: 4900,
  click_rate_pct: 80,
  ...over,
});
const event = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  type: "comment.matched",
  occurredAt: "2026-12-14T08:00:00Z",
  actor: "person",
  origin: "webhook",
  personId: "p1",
  keyword: "start",
  mediaPermalink: "https://www.instagram.com/p/C1/",
  partner: null,
  utmContent: null,
  valueCents: null,
  currency: null,
  data: { username: "ann" },
  ...over,
});
const tab = (tree: ReactNode, id: string) => find(tree, (el) => el.props["data-testid"] === `funnel-by-${id}`)!;
const byText = (tree: ReactNode, text: string) => find(tree, (el) => el.type === "button" && [el.props.children].flat().join("").includes(text))!;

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
  vi.spyOn(Date.prototype, "toLocaleString").mockReturnValue("14 Dec 2026, 13:00");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the funnel page", () => {
  it("asks for accounts, the funnel by post for 30 days and the trail, showing Loading until they come", async () => {
    replies["/api/instagram/accounts"] = ok({ instagramAccounts: [{ id: "a1" }, { id: "a2" }] });
    replies["/api/funnel"] = ok({ rows: [], totals: null });
    replies["/api/events"] = ok([]);
    expect(html(render())).toMatchSnapshot("loading");
    expect(fetchMock.mock.calls).toEqual([
      ["/api/instagram/accounts"],
      ["/api/funnel?by=post&days=30", { cache: "no-store" }],
      ["/api/events?limit=60", { cache: "no-store" }],
    ]);
    await flush();
    expect(html(render())).toMatchSnapshot("empty, with the account picker");
  });

  it("shows every step, revenue, totals and the trail with where each event came from", async () => {
    replies["/api/funnel"] = ok({
      rows: [line(), line({ key: "k2", label: null, comments: 0, revenue_cents: 0 }), line({ key: "k3", label: "http://instagram.com/reel/X/", revenue_cents: 1250 })],
      totals: line({ key: "all", revenue_cents: 6150 }),
    });
    replies["/api/events"] = ok([
      event(),
      event({ id: "e2", type: "conversion.recorded", personId: "p2", data: null, valueCents: 2500, currency: "EUR", keyword: null, mediaPermalink: null, partner: "Shopify", utmContent: "bio" }),
      event({ id: "e3", type: "dm.sent", personId: null, actor: "system", origin: "worker", keyword: null }),
      event({ id: "e4", type: "something.new", personId: null, actor: "person", data: null }),
    ]);
    render();
    await flush();
    expect(html(render())).toMatchSnapshot();
  });

  it("hides totals for one row and treats failures as nothing", async () => {
    replies["/api/instagram/accounts"] = ok({ instagramAccounts: [{ id: "a1" }] });
    replies["/api/funnel"] = ok({ rows: [line({ label: "start" })], totals: line() });
    render();
    await flush();
    let page = html(render());
    expect(page).not.toContain("tfoot");
    expect(page).not.toContain("[AccountSelect");
    expect(page).toContain("No events yet.");

    hooks.slots = [];
    replies["/api/instagram/accounts"] = () => ({ ok: false, body: null });
    replies["/api/funnel"] = () => ({ ok: false, body: null });
    replies["/api/events"] = () => ({ ok: false, body: null });
    render();
    await flush();
    page = html(render());
    expect(page).toContain("Nothing recorded for this view yet.");
    expect(page).toContain("No events yet.");
    expect(page).not.toContain("[AccountSelect");
  });

  it("asks again for the grouping, range and account picked, with keyword labels as plain text", async () => {
    replies["/api/instagram/accounts"] = ok({ instagramAccounts: [{ id: "a1" }, { id: "a2" }] });
    replies["/api/funnel"] = ok({ rows: [line({ label: "start" }), line({ key: "k2", label: null })], totals: null });
    render();
    await flush();
    (tab(render(), "keyword").props.onClick as () => void)();
    let tree = render();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/funnel?by=keyword&days=30", { cache: "no-store" });
    expect(tab(tree, "keyword").props["aria-selected"]).toBe(true);
    expect(tab(tree, "post").props["aria-selected"]).toBe(false);
    const days = find(tree, (el) => el.props["data-testid"] === "funnel-days")!;
    (days.props.onChange as (e: unknown) => void)({ target: { value: "90" } });
    render();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/funnel?by=keyword&days=90", { cache: "no-store" });
    await flush();
    (select(render())!.props.onChange as (id: string) => void)("a2");
    render();
    expect(fetchMock.mock.calls.slice(-2)).toEqual([
      ["/api/funnel?by=keyword&days=90&instagramAccountId=a2", { cache: "no-store" }],
      ["/api/events?limit=60&instagramAccountId=a2", { cache: "no-store" }],
    ]);
    await flush();
    tree = render();
    const page = renderToStaticMarkup(tree);
    expect(page).toContain("<th class=\"px-3 py-2 font-medium\">Keyword</th>");
    expect(page).toContain(">start</td>");
    expect(page).toContain(">k2</td>");
  });

  it("opens one person's journey and goes back to the trail", async () => {
    replies["/api/events"] = ok([event()]);
    let answer!: (r: { ok: boolean; body: unknown }) => void;
    replies["/api/journey"] = () => new Promise((resolve) => (answer = resolve));
    render();
    await flush();
    (byText(render(), "@ann").props.onClick as () => void)();
    let tree = render();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/journey?person_id=p1", { cache: "no-store" });
    expect(renderToStaticMarkup(tree)).toContain("One person&#x27;s journey");
    expect(renderToStaticMarkup(tree)).toContain("Loading…");
    answer({
      ok: true,
      body: {
        success: true,
        data: { person_id: "p1", identities: [{ kind: "igsid", value: "acct:178" }, { kind: "email", value: "ann@example.com" }], events: [event(), event({ id: "e9", type: "link.clicked" })] },
      },
    });
    await flush();
    tree = render();
    expect(html(tree)).toMatchSnapshot("journey");

    (byText(tree, "Back to the trail").props.onClick as () => void)();
    expect(renderToStaticMarkup(render())).toContain("The trail: latest events");
  });

  it("shows a failed journey as no events", async () => {
    replies["/api/events"] = ok([event()]);
    replies["/api/journey"] = () => ({ ok: false, body: null });
    render();
    await flush();
    (byText(render(), "@ann").props.onClick as () => void)();
    render();
    await flush();
    const page = renderToStaticMarkup(render());
    expect(page).toContain("No events yet.");
    expect(page).toContain("Back to the trail");
  });
});
