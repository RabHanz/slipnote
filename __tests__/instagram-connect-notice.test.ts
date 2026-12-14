import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { m } = vi.hoisted(() => ({ m: { query: "" } }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(m.query) }));

import { InstagramConnectNotice } from "../components/instagram-connect-notice";

const render = (query: string) => {
  m.query = query;
  return renderToStaticMarkup(createElement(InstagramConnectNotice));
};

describe("Instagram connect notice", () => {
  it("shows nothing without a status, or for one it doesn't know", () => {
    expect(render("")).toBe("");
    expect(render("instagram=")).toBe("");
    expect(render("instagram=connected")).toBe("");
  });

  it("explains each known status", () => {
    for (const status of ["denied", "invalid", "forbidden", "no_accounts", "plan_limit", "already_connected"]) {
      expect(render(`instagram=${status}`)).toMatchSnapshot(status);
    }
  });

  it("lists the missing settings when it knows them", () => {
    expect(render("instagram=misconfigured&missing=INSTAGRAM_APP_ID,,ENCRYPTION_KEY")).toMatchSnapshot();
    expect(render("instagram=misconfigured")).toMatchSnapshot();
  });

  it("shows the failure reason when there is one", () => {
    expect(render("instagram=failed&reason=Token%20exchange%20failed%3A%20%3Cb%3E")).toMatchSnapshot();
    expect(render("instagram=failed")).toMatchSnapshot();
  });

  it("ignores statuses that are only names on every object", () => {
    for (const status of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(render(`instagram=${status}`)).toBe("");
    }
  });
});
