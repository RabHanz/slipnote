import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LegalShell from "../components/legal-shell";

describe("legal shell", () => {
  it("renders the header, date, title, summary and body", () => {
    const html = renderToStaticMarkup(
      createElement(LegalShell, { title: "T", description: "D", updatedAt: "Jan 1, 2026" }, createElement("section", null, "body"))
    );
    expect(html).toMatchSnapshot();
  });
});
