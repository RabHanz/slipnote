import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

const { m } = vi.hoisted(() => ({ m: { signIns: [] as unknown[][] } }));
vi.mock("@/lib/auth", () => ({
  EMAIL_PROVIDER_ID: "resend",
  signIn: async (...args: unknown[]) => void m.signIns.push(args),
}));

import LoginPage, { metadata } from "../app/login/page";

beforeEach(() => {
  m.signIns = [];
});

type Params = { checkEmail?: string; callbackUrl?: string; template?: string; error?: string };
const page = (params: Params = {}) => LoginPage({ searchParams: Promise.resolve(params) });

function findForm(node: unknown): ReactElement<{ action: (f: FormData) => Promise<void> }> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findForm(child);
      if (found) return found;
    }
    return null;
  }
  const el = node as ReactElement<{ children?: unknown }>;
  if (el.type === "form") return el as ReactElement<{ action: (f: FormData) => Promise<void> }>;
  // Expand plain function components so the form is found wherever the page puts it.
  if (typeof el.type === "function") return findForm((el.type as (p: unknown) => unknown)(el.props));
  return findForm(el.props?.children);
}

async function submit(params: Params, email: string | null) {
  const form = findForm(await page(params));
  const data = new FormData();
  if (email !== null) data.set("email", email);
  await form!.props.action(data);
  return m.signIns.at(-1);
}

describe("login page", () => {
  it("keeps its metadata", () => {
    expect(metadata).toEqual({ title: "Login - Slipnote", description: "Sign in to manage Instagram comment-to-DM campaigns." });
  });

  it.each([
    ["plain", {}],
    ["check email", { checkEmail: "1" }],
    ["template", { template: "event-rsvp" }],
    ["template after sending", { template: "event-rsvp", checkEmail: "1" }],
    ["unknown template", { template: "nope" }],
    ["refused", { error: "AccessDenied" }],
    ["failed", { error: "Verification" }],
  ] as Array<[string, Params]>)("renders the %s state", async (name, params) => {
    expect(renderToStaticMarkup(await page(params))).toMatchSnapshot(name);
  });

  it("sends the magic link back to the asked page, the template's draft, or the dashboard", async () => {
    expect(await submit({ callbackUrl: "/inbox", template: "event-rsvp" }, "a@b.test")).toEqual(["resend", { email: "a@b.test", redirectTo: "/inbox" }]);
    expect(await submit({ template: "event-rsvp" }, "a@b.test")).toEqual(["resend", { email: "a@b.test", redirectTo: "/campaigns/new?template=event-rsvp" }]);
    expect(await submit({ template: "nope" }, null)).toEqual(["resend", { email: "", redirectTo: "/dashboard" }]);
  });

  it("has no form once the link is sent", async () => {
    expect(findForm(await page({ checkEmail: "1" }))).toBeNull();
  });
});
