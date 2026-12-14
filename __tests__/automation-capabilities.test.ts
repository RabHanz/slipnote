import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

const m = vi.hoisted(() => ({ findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), automationsGet: vi.fn(), provenanceFor: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { automation: { findFirst: m.findFirst, findMany: m.findMany, update: m.update } } }));
vi.mock("@/lib/auth", () => ({ getCurrentUserId: async () => null, getCurrentWorkspaceId: async () => null, auth: async () => null }));
vi.mock("@/lib/workspace-access", () => ({ canManageWorkspace: (role: string) => role === "OWNER" || role === "ADMIN", getCurrentWorkspaceContext: async () => null }));
vi.mock("@/lib/capabilities/handlers/automations", async (real) => ({ ...(await real<object>()), GET: m.automationsGet, POST: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/capabilities/handlers/automations-draft", async (real) => ({ ...(await real<object>()), POST: vi.fn() }));
vi.mock("@/lib/capabilities/handlers/automations-import", async (real) => ({ ...(await real<object>()), POST: vi.fn() }));
vi.mock("@/lib/capabilities/provenance", async (real) => ({ ...(await real<object>()), provenanceFor: m.provenanceFor }));

import { json, type CapabilityContext } from "@/lib/capabilities/core";
import { automationCapabilities } from "@/lib/capabilities/defs/automations";
import * as automations from "@/lib/capabilities/handlers/automations";
import * as draft from "@/lib/capabilities/handlers/automations-draft";
import * as importer from "@/lib/capabilities/handlers/automations-import";

const owner = { workspaceId: "w1", role: "OWNER" } as CapabilityContext;
const member = { workspaceId: "w1", role: "MEMBER" } as CapabilityContext;
const cap = (name: string) => automationCapabilities.find((c) => c.name === name)!;
const call = (name: string, input: unknown, ctx = owner) => cap(name).handler(ctx, cap(name).input.parse(input) as never);
const campaigns = [
  { id: "a1", name: "Guide drop", keywords: ["GUIDE"], isActive: true },
  { id: "a2", name: "Tools", keywords: ["stack", "Tools"], isActive: false },
  { id: "a3", name: "Shop", keywords: ["buy"], isActive: true },
];

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.automationsGet.mockResolvedValue(json({ success: true, data: campaigns }));
  m.provenanceFor.mockImplementation(async (_w: string, _t: string, ids: string[]) => new Map(ids.filter((i) => i !== "a3").map((i) => [i, `label ${i}`])));
  vi.useFakeTimers({ now: new Date("2026-12-14T08:00:00Z"), toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("campaign capabilities", () => {
  it("keep every name, tool, description, scope, route, flag and input schema", () => {
    expect(
      automationCapabilities.map((c) => ({
        name: c.name,
        tool: c.tool,
        area: c.area,
        title: c.title,
        description: c.description,
        scope: c.scope,
        rest: c.rest,
        annotations: c.annotations,
        hold: c.hold,
        entity: Boolean(c.entity),
        preview: Boolean(c.preview),
        input: z.toJSONSchema(c.input, { io: "input", unrepresentable: "any" }),
      }))
    ).toMatchSnapshot();
  });

  it("hand create, change, delete, draft and import to their handlers", () => {
    expect([cap("automations.create"), cap("automations.update"), cap("automations.delete"), cap("automations.draft"), cap("automations.import")].map((c) => c.handler)).toEqual([
      automations.POST,
      automations.PATCH,
      automations.DELETE,
      draft.POST,
      importer.POST,
    ]);
  });

  it("lists campaigns filtered by text in the name or keywords and by state, each with who last changed it", async () => {
    expect((await call("automations.list", { q: " tools " })).body).toEqual({ success: true, data: [{ ...campaigns[1], provenance: "label a2" }] });
    expect((await call("automations.list", { q: "STACK", active: "false" })).body).toMatchObject({ data: [{ id: "a2" }] });
    expect((await call("automations.list", { active: "true" })).body).toEqual({
      success: true,
      data: [
        { ...campaigns[0], provenance: "label a1" },
        { ...campaigns[2], provenance: null },
      ],
    });
    expect(m.automationsGet).toHaveBeenLastCalledWith(owner, { active: "true" });
    expect(m.provenanceFor).toHaveBeenLastCalledWith("w1", "automation", ["a1", "a3"]);
    const refused = json({ success: false, error: "nope" }, { status: 403 });
    m.automationsGet.mockResolvedValue(refused);
    expect(await call("automations.list", {})).toBe(refused);
  });

  it("reads one campaign by id", async () => {
    expect((await call("automations.get", { id: "a2" })).body).toEqual({ success: true, data: { ...campaigns[1], provenance: "label a2" } });
    expect(m.automationsGet).toHaveBeenCalledWith(owner, {});
    expect(await call("automations.get", { id: "zz" })).toMatchObject({ status: 404, body: { success: false, error: "Campaign not found" } });
    const raw = { kind: "raw" as const, status: 200, body: "", contentType: "text/plain" };
    m.automationsGet.mockResolvedValue(raw);
    expect(await call("automations.get", { id: "a1" })).toBe(raw);
  });

  it("previews a delete with what the campaign has done", async () => {
    m.findFirst.mockResolvedValue({ id: "a1", name: "Guide drop", keywords: ["GUIDE"], isActive: true, _count: { dmLogs: 12 } });
    expect(await cap("automations.delete").preview!(owner, { id: "a1" } as never)).toEqual({
      action: "Move this campaign to Recently deleted (restorable for 30 days)",
      campaign: { id: "a1", name: "Guide drop", keywords: ["GUIDE"], active: true, notes_sent: 12 },
    });
    expect(m.findFirst).toHaveBeenCalledWith({
      where: { id: "a1", workspaceId: "w1", deletedAt: null },
      select: { id: true, name: true, keywords: true, isActive: true, _count: { select: { dmLogs: true } } },
    });
    m.findFirst.mockResolvedValue(null);
    await expect(cap("automations.delete").preview!(owner, { id: "a1" } as never)).rejects.toMatchObject({ code: "not_found", message: "Campaign not found" });
  });

  it("restores a deleted campaign, paused, for managers only", async () => {
    expect(await call("automations.restore", { id: "a1" }, member)).toMatchObject({ status: 403, body: { success: false, error: "Only owners and admins can restore campaigns" } });
    m.findFirst.mockResolvedValue(null);
    expect(await call("automations.restore", { id: "a1" })).toMatchObject({ status: 404, body: { success: false, error: "No deleted campaign with that id" } });
    expect(m.findFirst).toHaveBeenCalledWith({ where: { id: "a1", workspaceId: "w1", deletedAt: { not: null } }, select: { id: true } });
    m.findFirst.mockResolvedValue({ id: "a1" });
    expect((await call("automations.restore", { id: "a1" })).body).toEqual({ success: true, data: { id: "a1", restored: true, isActive: false } });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "a1" }, data: { deletedAt: null } });
  });

  it("lists recently deleted campaigns with when each is purged", async () => {
    m.findMany.mockResolvedValue([{ id: "a1", name: "Guide drop", keywords: [], deletedAt: new Date("2026-12-01T00:00:00Z") }]);
    expect((await call("automations.trash", {})).body).toEqual({
      success: true,
      data: [{ id: "a1", name: "Guide drop", keywords: [], deletedAt: new Date("2026-12-01T00:00:00Z"), purgeAt: new Date("2026-12-31T00:00:00Z"), provenance: "label a1" }],
    });
    expect(m.findMany).toHaveBeenCalledWith({
      where: { workspaceId: "w1", deletedAt: { not: null } },
      select: { id: true, name: true, keywords: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
    });
  });
});
