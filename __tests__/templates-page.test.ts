import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TemplatesPage, { metadata } from "../app/templates/page";
import { CAMPAIGN_TEMPLATES } from "../lib/templates/campaign-templates";

describe("template gallery page", () => {
  it("keeps its search metadata", () => {
    expect(metadata).toMatchSnapshot();
  });

  it("renders the hero and one card per template", () => {
    const html = renderToStaticMarkup(createElement(TemplatesPage));
    expect(html).toMatchSnapshot();
    expect(html.match(/<article/g)).toHaveLength(CAMPAIGN_TEMPLATES.length);
    for (const t of CAMPAIGN_TEMPLATES) {
      expect(html).toContain(`href="/templates/${t.slug}"`);
      expect(html).toContain(`href="/login?template=${t.slug}"`);
    }
  });
});
