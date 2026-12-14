import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TemplateVisual from "../components/template-visual";
import { CAMPAIGN_TEMPLATES } from "../lib/templates/campaign-templates";

describe("template visual", () => {
  it.each([false, true])("renders compact=%s", (compact) => {
    expect(renderToStaticMarkup(createElement(TemplateVisual, { template: CAMPAIGN_TEMPLATES[0], compact }))).toMatchSnapshot();
  });
});
