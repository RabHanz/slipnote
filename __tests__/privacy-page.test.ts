import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PrivacyPage, { metadata } from "../app/privacy/page";

describe("privacy page", () => {
  it("keeps its metadata and every word", () => {
    expect(metadata).toMatchSnapshot();
    expect(renderToStaticMarkup(createElement(PrivacyPage))).toMatchSnapshot();
  });
});
