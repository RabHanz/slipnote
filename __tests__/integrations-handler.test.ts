import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn(), workspaceHas: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { workspace: { findUnique: m.findUnique, update: m.update } } }));
vi.mock("@/lib/workspace-access", () => ({ canManageWorkspace: (role: string) => role === "OWNER" || role === "ADMIN" }));
vi.mock("@/lib/meta/oauth", () => ({ encryptToken: (v: string) => `enc(${v})` }));
vi.mock("@/lib/entitlements", async (real) => ({ ...(await real<object>()), workspaceHas: m.workspaceHas }));

import type { CapabilityContext } from "@/lib/capabilities/core";
import { GET, PATCH, patchSchema } from "@/lib/capabilities/handlers/integrations";

const admin = { workspaceId: "w1", role: "ADMIN" } as CapabilityContext;
const member = { workspaceId: "w1", role: "MEMBER" } as CapabilityContext;
const KEY = JSON.stringify({ client_email: "a@b.iam", private_key: "-----KEY-----" });
const SHEET = "1AbCdEfGhIjKlMnOpQrStUv";

beforeEach(() => {
  m.findUnique.mockReset().mockResolvedValue({ botFields: { shop: "x" }, hubspotToken: "enc", sheetsServiceAccount: null, sheetsSpreadsheetId: SHEET });
  m.update.mockReset().mockResolvedValue({});
  m.workspaceHas.mockReset().mockResolvedValue(true);
});

describe("integrations handler", () => {
  it("shows values and whether each key is set, never the keys", async () => {
    expect(await GET(member)).toEqual({
      kind: "json",
      status: 200,
      headers: undefined,
      body: { success: true, data: { botFields: { shop: "x" }, hubspotConnected: true, sheetsConnected: false, sheetsSpreadsheetId: SHEET } },
    });
    expect(m.findUnique).toHaveBeenCalledWith({ where: { id: "w1" }, select: { botFields: true, hubspotToken: true, sheetsServiceAccount: true, sheetsSpreadsheetId: true } });
    m.findUnique.mockResolvedValue(null);
    expect((await GET(member)).body).toEqual({ success: true, data: { botFields: {}, hubspotConnected: false, sheetsConnected: false, sheetsSpreadsheetId: null } });
  });

  it("lets only owners and admins change them", async () => {
    expect(await PATCH(member, { botFields: {} })).toMatchObject({ status: 403, body: { success: false, error: "Only admins can change integrations" } });
    expect(m.update).not.toHaveBeenCalled();
  });

  it("refuses bad input with the first problem's message", async () => {
    expect((await PATCH(admin, { sheetsServiceAccount: "{}" })).body).toEqual({ success: false, error: "Paste the whole service account JSON key" });
    expect((await PATCH(admin, { sheetsSpreadsheetId: "short" })).body).toEqual({ success: false, error: "The id is the long part of the sheet's URL" });
    expect((await PATCH(admin, { botFields: { "bad key!": "v" } })).status).toBe(400);
    expect((await PATCH(admin, { hubspotToken: "x".repeat(201) })).status).toBe(400);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("needs the integrations plan only to set a CRM key", async () => {
    m.workspaceHas.mockResolvedValue(false);
    for (const input of [{ hubspotToken: "pat-1" }, { sheetsServiceAccount: KEY }]) {
      expect(await PATCH(admin, input)).toMatchObject({ status: 402, body: { success: false, error: "Your plan does not include this feature.", feature: "integrations" } });
    }
    expect(m.workspaceHas).toHaveBeenCalledWith("w1", "integrations");
    expect(m.update).not.toHaveBeenCalled();
    for (const input of [{ hubspotToken: null }, { hubspotToken: "" }, { botFields: { a: "b" } }, { sheetsSpreadsheetId: SHEET }]) {
      expect((await PATCH(admin, input)).status).toBe(200);
    }
  });

  it("stores keys encrypted and trimmed, clears blank or null ones, and leaves out what wasn't sent", async () => {
    const res = await PATCH(admin, { botFields: { shop: "y" }, hubspotToken: "  pat-1 ", sheetsServiceAccount: KEY, sheetsSpreadsheetId: SHEET });
    expect(m.update).toHaveBeenLastCalledWith({
      where: { id: "w1" },
      data: { botFields: { shop: "y" }, hubspotToken: "enc(pat-1)", sheetsServiceAccount: `enc(${KEY})`, sheetsSpreadsheetId: SHEET },
    });
    expect(res).toMatchObject({ status: 200, body: { success: true, data: { hubspotConnected: true } } });

    await PATCH(admin, { hubspotToken: "   ", sheetsServiceAccount: null, sheetsSpreadsheetId: null });
    expect(m.update).toHaveBeenLastCalledWith({ where: { id: "w1" }, data: { hubspotToken: null, sheetsServiceAccount: null, sheetsSpreadsheetId: null } });
    await PATCH(admin, {});
    expect(m.update).toHaveBeenLastCalledWith({ where: { id: "w1" }, data: {} });
  });

  it("publishes the same input schema", () => {
    expect(z.toJSONSchema(patchSchema, { io: "input", unrepresentable: "any" })).toMatchSnapshot();
  });
});
