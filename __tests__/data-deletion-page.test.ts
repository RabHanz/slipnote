import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DataDeletionPage, { metadata } from "../app/data-deletion/page";

describe("data deletion page", () => {
  it("keeps its metadata and every word", () => {
    expect(metadata).toMatchSnapshot();
    expect(renderToStaticMarkup(createElement(DataDeletionPage))).toMatchSnapshot();
  });
});
