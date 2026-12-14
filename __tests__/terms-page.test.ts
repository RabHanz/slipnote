import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TermsPage, { metadata } from "../app/terms/page";

describe("terms page", () => {
  it("keeps its metadata and every word", () => {
    expect(metadata).toMatchSnapshot();
    expect(renderToStaticMarkup(createElement(TermsPage))).toMatchSnapshot();
  });
});
