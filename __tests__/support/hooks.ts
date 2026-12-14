/**
 * Runs a client page in plain Node, with no DOM: React's hooks are replaced by
 * these (install them with vi.mock("react")), the page is called as a
 * function, its effects run after each render, and the tree it returns can be
 * searched, clicked and printed. Built for pinning a page's behaviour before a
 * rewrite.
 *
 * Rules it relies on: hooks run in the same order on every render (React's own
 * rule), and only the page and its plain child components are expanded; mock
 * any child that should stay a black box.
 *
 * shortcut: no concurrent rendering, context, portals or real suspending; add them when a page needs them.
 */

type Props = Record<string, unknown> & { children?: unknown };
export type Node = string | { tag: string; props: Props; children: Node[] };

const FRAGMENT = Symbol.for("react.fragment");
const SUSPENSE = Symbol.for("react.suspense");
const sameDeps = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

interface EffectSlot {
  deps?: unknown[];
  cleanup?: () => void;
}

class Harness {
  slots: unknown[] = [];
  cursor = 0;
  dirty = false;
  effects: Array<() => void> = [];
  tree: Node[] = [];

  constructor(private readonly draw: () => unknown) {}

  useState<T>(initial: T | (() => T)) {
    const k = this.cursor++;
    if (!(k in this.slots)) {
      const value = typeof initial === "function" ? (initial as () => T)() : initial;
      const set = (next: unknown) => {
        const slot = this.slots[k] as [T, unknown];
        const value = typeof next === "function" ? (next as (v: T) => T)(slot[0]) : (next as T);
        if (!Object.is(value, slot[0])) {
          slot[0] = value;
          this.dirty = true;
        }
      };
      this.slots[k] = [value, set];
    }
    const [value, set] = this.slots[k] as [T, (v: unknown) => void];
    return [value, set] as const;
  }

  useRef<T>(initial: T) {
    const k = this.cursor++;
    if (!(k in this.slots)) this.slots[k] = { current: initial };
    return this.slots[k] as { current: T };
  }

  useMemo<T>(make: () => T, deps?: unknown[]) {
    const k = this.cursor++;
    const held = this.slots[k] as { deps?: unknown[]; value: T } | undefined;
    if (held && sameDeps(held.deps, deps)) return held.value;
    const value = make();
    this.slots[k] = { deps, value };
    return value;
  }

  useEffect(run: () => void | (() => void), deps?: unknown[]) {
    const k = this.cursor++;
    const held = this.slots[k] as EffectSlot | undefined;
    if (held && sameDeps(held.deps, deps)) return;
    const slot: EffectSlot = { deps, cleanup: held?.cleanup };
    this.slots[k] = slot;
    this.effects.push(() => {
      slot.cleanup?.();
      slot.cleanup = run() || undefined;
    });
  }

  render() {
    this.cursor = 0;
    this.dirty = false;
    this.tree = expand(this.draw());
    const due = this.effects;
    this.effects = [];
    for (const run of due) run();
  }

  /** Renders until nothing changes, letting fetches and other promises finish in between. */
  async settle() {
    for (let round = 0; round < 50; round++) {
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
      if (!this.dirty && this.effects.length === 0) return;
      this.render();
    }
    throw new Error("the page kept re-rendering");
  }

  unmount() {
    for (const slot of this.slots) (slot as EffectSlot | undefined)?.cleanup?.();
  }
}

function expand(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") return [String(node)];
  if (Array.isArray(node)) return node.flatMap(expand);
  const el = node as { type: unknown; props: Props };
  // Nothing suspends here, so a Suspense boundary just shows its children.
  if (el.type === FRAGMENT || el.type === SUSPENSE) return expand(el.props.children);
  if (typeof el.type === "function") return expand((el.type as (p: Props) => unknown)(el.props));
  if (typeof el.type === "string") {
    const { children, ...props } = el.props;
    return [{ tag: el.type, props, children: expand(children) }];
  }
  throw new Error(`can't render ${String(el.type)}`);
}

let current: Harness | null = null;
const active = () => {
  if (!current) throw new Error("a hook ran outside mount()");
  return current;
};

/** The hooks to install over React's, e.g. vi.mock("react", async (o) => ({ ...(await o()), ...(await import("./support/hooks")).hooks })). */
export const hooks = {
  useState: <T>(initial: T | (() => T)) => active().useState(initial),
  useRef: <T>(initial: T) => active().useRef(initial),
  useMemo: <T>(make: () => T, deps?: unknown[]) => active().useMemo(make, deps),
  useCallback: <T>(fn: T, deps?: unknown[]) => active().useMemo(() => fn, deps),
  useEffect: (run: () => void | (() => void), deps?: unknown[]) => active().useEffect(run, deps),
  useLayoutEffect: (run: () => void | (() => void), deps?: unknown[]) => active().useEffect(run, deps),
};

export const text = (node: Node): string =>
  typeof node === "string" ? node : node.children.map(text).join("");

function all(nodes: Node[], match: (n: Exclude<Node, string>) => boolean): Exclude<Node, string>[] {
  return nodes.flatMap((n) => (typeof n === "string" ? [] : [...(match(n) ? [n] : []), ...all(n.children, match)]));
}

const attr = (k: string, v: unknown) =>
  typeof v === "boolean" && /^(aria|data)-/.test(k)
    ? ` ${k}="${v}"`
    : v === undefined || v === null || v === false || typeof v === "function" || typeof v === "object"
    ? ""
    : k === "className"
      ? ` class="${String(v).trim().split(/\s+/).join(" ")}"`
      : ` ${k}="${v === true ? "" : String(v)}"`;

/** Close to React's markup: plain props as attributes (class lists tidied), handlers and refs left out. */
export function html(nodes: Node[]): string {
  return nodes
    .map((n) =>
      typeof n === "string"
        ? n
        : `<${n.tag}${Object.entries(n.props).map(([k, v]) => attr(k, v)).join("")}>${html(n.children)}</${n.tag}>`
    )
    .join("");
}

export async function mount(draw: () => unknown) {
  const h = new Harness(draw);
  current = h;
  h.render();
  await h.settle();

  const find = (match: (n: Exclude<Node, string>) => boolean) => all(h.tree, match);
  const one = (match: (n: Exclude<Node, string>) => boolean, what: string) => {
    const found = find(match);
    if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
    return found[0];
  };
  // Renders while the handler is still awaiting, as React would. A handler that waits on
  // something the test holds back is left running: settle the test's promise, then act().
  const fire = async (handler: unknown, event: unknown) => {
    current = h;
    if (typeof handler !== "function") throw new Error("no handler there");
    let finished = false;
    const done = Promise.resolve(handler(event)).finally(() => (finished = true));
    await h.settle();
    if (finished) await done;
  };

  return {
    get html() {
      return html(h.tree);
    },
    find,
    one,
    /** The one element of this tag whose text is exactly this. */
    byText: (tag: string, label: string) => one((n) => n.tag === tag && text(n).trim() === label, `<${tag}> "${label}"`),
    click: (n: Exclude<Node, string>) => fire(n.props.onClick, { preventDefault() {} }),
    change: (n: Exclude<Node, string>, value: string) => fire(n.props.onChange, { target: { value } }),
    submit: (n: Exclude<Node, string>) => fire(n.props.onSubmit, { preventDefault() {} }),
    keyDown: (n: Exclude<Node, string>, key: string, shiftKey = false) => {
      const event = { key, shiftKey, defaultPrevented: false, preventDefault() { event.defaultPrevented = true; } };
      return fire(n.props.onKeyDown, event).then(() => event);
    },
    /** Run something that sets state from outside the page (a timer, a child's callback), then settle. */
    act: async (run: () => unknown) => {
      current = h;
      await run();
      await h.settle();
    },
    unmount: () => h.unmount(),
  };
}
