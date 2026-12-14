import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MetaReviewPage, { metadata } from "../app/meta-review/page";

describe("meta review page", () => {
  it("keeps its metadata and every word", () => {
    expect(metadata).toMatchSnapshot();
    expect(renderToStaticMarkup(createElement(MetaReviewPage))).toMatchSnapshot();
  });
});
