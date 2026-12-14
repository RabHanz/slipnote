import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { m } = vi.hoisted(() => ({
  m: { session: null as unknown, invitation: null as unknown, queries: [] as unknown[], state: { busy: false, message: null as string | null } },
}));

vi.mock("@/lib/auth", () => ({ auth: async () => m.session }));
vi.mock("@/lib/db/client", () => ({
  prisma: { workspaceInvitation: { findUnique: async (q: unknown) => (m.queries.push(q), m.invitation) } },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import InvitePage, { metadata } from "../app/invite/[token]/page";

const NOW = new Date("2026-12-14T10:00:00Z");
const invitation = { email: "sam@x.test", role: "ADMIN", status: "PENDING", expiresAt: new Date("2026-12-20"), workspace: { name: "Studio <North>" } };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  m.session = { user: { id: "u1" } };
  m.invitation = { ...invitation };
  m.queries = [];
});

const render = async () => renderToStaticMarkup(await InvitePage({ params: Promise.resolve({ token: "tok" }) }));

describe("invite page", () => {
  it("is kept out of search", () => {
    expect(metadata).toEqual({ title: "Accept Workspace Invitation - Slipnote", robots: { index: false, follow: false } });
  });

  it("shows the invitation with the accept button to a signed-in person", async () => {
    expect(await render()).toMatchSnapshot();
    expect(m.queries).toEqual([{ where: { token: "tok" }, include: { workspace: { select: { name: true } } } }]);
  });

  it("asks a signed-out person to sign in", async () => {
    m.session = null;
    expect(await render()).toMatchSnapshot();
  });

  it("says an out-of-date invitation has expired", async () => {
    m.invitation = { ...invitation, expiresAt: NOW };
    expect(await render()).toMatchSnapshot();
  });

  it("is not found for an unknown or used invitation", async () => {
    m.invitation = null;
    await expect(render()).rejects.toThrow("NOT_FOUND");
    m.invitation = { ...invitation, status: "ACCEPTED" };
    await expect(render()).rejects.toThrow("NOT_FOUND");
  });
});
