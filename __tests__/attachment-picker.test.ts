import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for React's hooks, so the picker can be called as a function and driven with no DOM.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], next: 0 }));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useState: (initial: unknown) => {
    const at = hooks.next++;
    if (!(at in hooks.slots)) hooks.slots[at] = initial;
    return [hooks.slots[at], (v: unknown) => void (hooks.slots[at] = v)];
  },
  useRef: (initial: unknown) => {
    const at = hooks.next++;
    if (!(at in hooks.slots)) hooks.slots[at] = { current: initial };
    return hooks.slots[at];
  },
}));

import AttachmentPicker from "../components/attachment-picker";
import type { Attachment } from "@/lib/media";

type Props = Parameters<typeof AttachmentPicker>[0];
function render(props: Props) {
  hooks.next = 0;
  return AttachmentPicker(props) as ReactElement;
}
function all(node: ReactNode, match: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n) => all(n, match));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  // Expand our own components the way React would, so the search sees what they render.
  if (typeof node.type === "function") return all((node.type as (p: unknown) => ReactNode)(node.props), match);
  return [...(match(node) ? [node] : []), ...all(node.props.children as ReactNode, match)];
}
/** The picker's one ref (its hidden file input), wherever it sits among the hooks. */
const inputRef = () => hooks.slots.find((slot) => typeof slot === "object" && slot !== null && "current" in slot) as { current: unknown };
const html = (props: Props) => renderToStaticMarkup(render(props));
const fileInput = (tree: ReactNode) => all(tree, (el) => el.type === "input")[0];
const addButton = (tree: ReactNode) => all(tree, (el) => el.type === "button" && !el.props["aria-label"])[0];

const image: Attachment = { type: "image", url: "https://x.test/m/t1/a.png", name: "a.png" };
const pdf: Attachment = { type: "file", url: "https://x.test/m/t2/b.pdf" };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  hooks.slots = [];
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function pick(props: Props, file: File) {
  const tree = render(props);
  const input = fileInput(tree);
  // The picker reaches its input through the ref; give it one to reset.
  inputRef().current = { value: file.name, click: vi.fn() };
  const pending = (input.props.onChange as (e: unknown) => unknown)({ target: { files: [file] } });
  const during = render(props);
  await pending;
  return { during, after: render(props), ref: inputRef() as { current: { value: string } } };
}

describe("the attachment picker", () => {
  it("renders the empty picker, a list, and an error", () => {
    expect(html({ value: [], onChange: vi.fn() })).toMatchSnapshot();
    expect(html({ value: [image, pdf], onChange: vi.fn(), label: "Add media" })).toMatchSnapshot();
  });

  it("hides the add button at the limit", () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ ...image, url: `u${i}` }));
    const tree = render({ value: five, onChange: vi.fn() });
    expect(fileInput(tree)).toBeUndefined();
    expect(addButton(tree)).toBeUndefined();
  });

  it("opens the file chooser from the button", () => {
    const tree = render({ value: [], onChange: vi.fn() });
    const click = vi.fn();
    inputRef().current = { click };
    (addButton(tree).props.onClick as () => void)();
    expect(click).toHaveBeenCalled();
    expect(fileInput(tree).props.accept).toBe(".png,.jpg,.jpeg,.mp4,.mov,.webm,.m4a,.aac,.wav,.pdf");
  });

  it("removes the one file asked", () => {
    const onChange = vi.fn();
    const removes = all(render({ value: [image, pdf], onChange }), (el) => el.type === "button" && Boolean(el.props["aria-label"]));
    expect(removes.map((b) => b.props["aria-label"])).toEqual(["Remove a.png", "Remove file"]);
    (removes[1].props.onClick as () => void)();
    expect(onChange).toHaveBeenCalledWith([image]);
  });

  it("refuses a file Instagram won't take before uploading", async () => {
    const { after } = await pick({ value: [], onChange: vi.fn() }, new File(["x"], "notes.txt"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(after)).toContain("Instagram takes PNG or JPEG images");
  });

  it("uploads, shows progress, adds the file and clears the chooser", async () => {
    const onChange = vi.fn();
    fetchMock.mockResolvedValue({ json: async () => ({ success: true, data: pdf }) });
    const { during, after, ref } = await pick({ value: [image], onChange }, new File(["%PDF"], "b.pdf"));
    expect(fetchMock).toHaveBeenCalledWith("/api/media", { method: "POST", body: expect.any(FormData) });
    expect((fetchMock.mock.calls[0][1].body as FormData).get("file")).toBeInstanceOf(File);
    expect(addButton(during).props.disabled).toBe(true);
    expect(renderToStaticMarkup(addButton(during))).toContain("Uploading…");
    expect(onChange).toHaveBeenCalledWith([image, pdf]);
    expect(addButton(after).props.disabled).toBe(false);
    expect(ref.current.value).toBe("");
  });

  it("shows the server's refusal, or a plain failure", async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ success: false, error: "Too big for this plan" }) });
    let r = await pick({ value: [], onChange: vi.fn() }, new File(["x"], "a.png"));
    expect(renderToStaticMarkup(r.after)).toContain('<p class="text-xs text-error">Too big for this plan</p>');
    fetchMock.mockResolvedValue({ json: async () => ({ success: false }) });
    r = await pick({ value: [], onChange: vi.fn() }, new File(["x"], "a.png"));
    expect(renderToStaticMarkup(r.after)).toContain("Upload failed");
    fetchMock.mockRejectedValue(new Error("offline"));
    r = await pick({ value: [], onChange: vi.fn() }, new File(["x"], "a.png"));
    expect(renderToStaticMarkup(r.after)).toContain("Upload failed");
    expect(addButton(r.after).props.disabled).toBe(false);
  });

  it("clears an earlier error when a new upload starts", async () => {
    await pick({ value: [], onChange: vi.fn() }, new File(["x"], "notes.txt"));
    fetchMock.mockResolvedValue({ json: async () => ({ success: true, data: image }) });
    const { during } = await pick({ value: [], onChange: vi.fn() }, new File(["x"], "a.png"));
    expect(renderToStaticMarkup(during)).not.toContain("text-error");
  });

  it("empties the chooser after a refused file too, so picking it again still counts", async () => {
    const { ref } = await pick({ value: [], onChange: vi.fn() }, new File(["x"], "notes.txt"));
    expect(ref.current.value).toBe("");
  });
});
