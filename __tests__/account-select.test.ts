import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import AccountSelect from "../components/account-select";

const accounts = [
  { id: "a1", username: "shop", instagramId: "ig1" },
  { id: "a2", username: "studio", instagramId: "ig2", name: "Studio" },
];

function findSelect(node: unknown): ReactElement<{ onChange: (e: unknown) => void }> | null {
  if (!node || typeof node !== "object") return null;
  const el = node as ReactElement<{ children?: unknown }>;
  if (el.type === "select") return el as never;
  const kids = ([] as unknown[]).concat(el.props?.children ?? []);
  for (const k of kids) {
    const hit = findSelect(k);
    if (hit) return hit;
  }
  return null;
}

describe("AccountSelect", () => {
  it("renders with All accounts by default", () => {
    expect(renderToStaticMarkup(AccountSelect({ accounts, value: "a2", onChange: () => {} }))).toMatchSnapshot();
  });

  it("drops All accounts and takes a label", () => {
    const html = renderToStaticMarkup(
      AccountSelect({ accounts, value: "a1", onChange: () => {}, includeAll: false, label: "Send from" })
    );
    expect(html).not.toContain("All accounts");
    expect(html).toContain(">Send from</span>");
    expect(html).toContain('<option value="a1" selected="">@shop</option>');
  });

  it("hands the chosen id to onChange", () => {
    const onChange = vi.fn();
    findSelect(AccountSelect({ accounts, value: "all", onChange }))!.props.onChange({ target: { value: "a2" } });
    expect(onChange).toHaveBeenCalledWith("a2");
  });
});
