import { beforeEach, describe, expect, it, vi } from "vitest";

const { rows } = vi.hoisted(() => ({ rows: { all: [] as { id: string; workspaceId: string }[] } }));
type Where = { where: { id?: string; workspaceId: string }; take?: number };
const matching = ({ where, take }: Where) => rows.all.filter((r) => r.workspaceId === where.workspaceId && (!where.id || r.id === where.id)).slice(0, take);
vi.mock("@/lib/db/client", () => ({
  prisma: { instagramAccount: { findFirst: async (q: Where) => matching(q)[0] ?? null, findMany: async (q: Where) => matching(q) } },
}));
vi.mock("@/lib/entitlements", () => ({ workspaceHas: async () => true }));

import { accountToActAs, NAME_THE_ACCOUNT } from "../lib/instagram-accounts";

beforeEach(() => {
  rows.all = [
    { id: "ours", workspaceId: "ws1" },
    { id: "client", workspaceId: "ws1" },
    { id: "single", workspaceId: "ws2" },
  ];
});

describe("accountToActAs", () => {
  it("takes the account that is named", async () => {
    expect(await accountToActAs("ws1", "ours")).toMatchObject({ account: { id: "ours" } });
  });
  it.each([undefined, null, "", "all"])("never guesses between several for %o", async (id) => {
    expect(await accountToActAs("ws1", id)).toEqual({ account: null, error: NAME_THE_ACCOUNT });
  });
  it("needs no name where only one is connected", async () => {
    expect(await accountToActAs("ws2")).toMatchObject({ account: { id: "single" } });
  });
  it("refuses an account of another workspace, and a workspace with none", async () => {
    for (const [ws, id] of [["ws2", "ours"], ["ws3", undefined]] as const) {
      expect(await accountToActAs(ws, id)).toEqual({ account: null, error: "Instagram account not connected." });
    }
  });
});
