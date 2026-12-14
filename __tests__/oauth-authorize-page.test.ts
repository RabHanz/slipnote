import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(),
  workspace: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));
vi.mock("@/lib/db/client", () => ({ prisma: { oAuthClient: { findUnique: m.findUnique } } }));
vi.mock("@/lib/workspace-access", () => ({ getCurrentWorkspaceContext: m.workspace }));
vi.mock("next/navigation", () => ({ redirect: m.redirect }));

import AuthorizePage from "../app/oauth/authorize/page";

const good = {
  client_id: "cl_1",
  redirect_uri: "http://localhost:3000/cb",
  response_type: "code",
  code_challenge: "chal",
  code_challenge_method: "S256",
  state: "st",
};
async function render(params: Record<string, string | undefined>) {
  return renderToStaticMarkup(await AuthorizePage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  m.findUnique.mockReset().mockResolvedValue({ id: "cl_1", name: "Claude", redirectUris: ["http://localhost:3000/cb"] });
  m.workspace.mockReset().mockResolvedValue({ workspace: { name: "Corner Shop" } });
  m.redirect.mockClear();
});

describe("the OAuth consent page", () => {
  it("refuses any link that isn't a complete, registered PKCE request", async () => {
    const invalid = [
      { ...good, client_id: undefined },
      { ...good, redirect_uri: "https://evil.test/cb" },
      { ...good, redirect_uri: undefined },
      { ...good, response_type: "token" },
      { ...good, code_challenge: "" },
      { ...good, code_challenge_method: "plain" },
    ];
    const pages = new Set<string>();
    for (const params of invalid) pages.add(await render(params));
    m.findUnique.mockResolvedValue(null);
    pages.add(await render(good));
    expect(pages.size).toBe(1);
    expect([...pages][0]).toMatchSnapshot();
    expect(m.findUnique).toHaveBeenCalledWith({ where: { id: "cl_1" } });
    expect(m.workspace).not.toHaveBeenCalled();
  });

  it("sends a signed-out person to log in and back to this exact link", async () => {
    m.workspace.mockResolvedValue(null);
    await expect(render(good)).rejects.toThrow(
      "REDIRECT /login?callbackUrl=" + encodeURIComponent("/oauth/authorize?" + new URLSearchParams(good).toString())
    );
  });

  it("asks for the requested scopes, read and write by default", async () => {
    expect(await render({ ...good, scope: "read  send bogus" })).toMatchSnapshot();
    const byDefault = await render(good);
    expect(byDefault).toMatch(/checked="" value="read"/);
    expect(byDefault).toMatch(/checked="" value="write"/);
    expect(byDefault).not.toMatch(/checked="" value="send"/);
  });

  it("carries the request through the form, blank when missing", async () => {
    const html = await render({ ...good, state: undefined });
    expect(html).toContain('<input type="hidden" name="state" value=""/>');
    expect(html).toContain('<input type="hidden" name="code_challenge" value="chal"/>');
    expect(html).toContain('action="/api/oauth/authorize"');
  });
});
