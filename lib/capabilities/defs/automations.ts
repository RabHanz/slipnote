import * as z from "zod";
import { prisma } from "@/lib/db/client";
import { canManageWorkspace } from "@/lib/workspace-access";
import { CapabilityError, DESTRUCTIVE, READ, UPDATE, WRITE, defineCapability, entityById, json, q, type CapabilityContext } from "../core";
import * as automations from "../handlers/automations";
import * as draft from "../handlers/automations-draft";
import * as importer from "../handlers/automations-import";
import { provenanceFor } from "../provenance";

/** Keyword campaigns: read, made, changed, deleted for 30 days and brought back. */

const byId = z.object({ id: z.string().min(1).describe("Campaign id from list_automations") });

/** How long a deleted campaign can be restored before it is purged. */
const RESTORE_DAYS = 30;
const DAY_MS = 86_400_000;

type CampaignRow = { id: string; name: string; keywords: string[]; isActive: boolean };

/** Each row with who last changed it (a person, or an agent and its reason), null when nobody has. */
async function withProvenance<T extends { id: string }>(workspaceId: string, rows: T[]) {
  const labels = await provenanceFor(workspaceId, "automation", rows.map((row) => row.id));
  return rows.map((row) => ({ ...row, provenance: labels.get(row.id) ?? null }));
}

/** Whether a campaign's name or one of its keywords contains the text, ignoring case. */
function mentions(campaign: CampaignRow, text: string) {
  return campaign.name.toLowerCase().includes(text) || campaign.keywords.some((keyword) => keyword.toLowerCase().includes(text));
}

/** The workspace's campaigns as the campaigns handler lists them; its own reply when that isn't a plain list. */
async function listed(ctx: CapabilityContext, input: Record<string, unknown>) {
  const result = await automations.GET(ctx, input);
  if (result.kind !== "json" || result.status !== 200) return { refused: result };
  return { body: result.body as { success: boolean; data: CampaignRow[] } };
}

export const automationCapabilities = [
  defineCapability({
    name: "automations.list",
    tool: "list_automations",
    area: "Campaigns",
    title: "List campaigns",
    description:
      "Every keyword campaign with its post, keywords, messages, on/off state and counts. Filter by account, by text in the name or keywords (q), or by active.",
    scope: "read",
    rest: { method: "GET", path: "/automations" },
    input: z.object({
      instagramAccountId: q().describe("Only this account's campaigns"),
      q: q().describe("Text to find in the name or keywords"),
      active: z.enum(["true", "false"]).optional(),
    }),
    annotations: READ,
    handler: async (ctx, input) => {
      const { refused, body } = await listed(ctx, input);
      if (refused) return refused;
      const text = input.q?.trim().toLowerCase();
      const matching = body.data.filter(
        (campaign) => (!text || mentions(campaign, text)) && (input.active === undefined || String(campaign.isActive) === input.active)
      );
      return json({ ...body, data: await withProvenance(ctx.workspaceId, matching) });
    },
  }),
  defineCapability({
    name: "automations.get",
    tool: "get_automation",
    area: "Campaigns",
    title: "Read one campaign",
    description: "One campaign with all its settings, counts and who last changed it (person or agent, with the reason).",
    scope: "read",
    rest: { method: "GET", path: "/automations/{id}" },
    input: byId,
    annotations: READ,
    handler: async (ctx, { id }) => {
      const { refused, body } = await listed(ctx, {});
      if (refused) return refused;
      const campaign = body.data.find((row) => row.id === id);
      if (!campaign) return json({ success: false, error: "Campaign not found" }, { status: 404 });
      const [withLabel] = await withProvenance(ctx.workspaceId, [campaign]);
      return json({ success: true, data: withLabel });
    },
  }),
  defineCapability({
    name: "automations.create",
    tool: "create_automation",
    area: "Campaigns",
    title: "Create a campaign",
    description:
      "Start a keyword campaign: when someone comments a keyword on the post (or any post), reply publicly and send them a DM. Tip: draft_automation turns one sentence into these fields.",
    scope: "write",
    rest: { method: "POST", path: "/automations" },
    input: automations.createAutomationSchema,
    annotations: WRITE,
    entity: entityById("automation"),
    handler: automations.POST,
  }),
  defineCapability({
    name: "automations.update",
    tool: "update_automation",
    area: "Campaigns",
    title: "Change a campaign",
    description: "Change any field of a campaign. Set isActive to pause or resume it.",
    scope: "write",
    rest: { method: "PATCH", path: "/automations/{id}" },
    input: automations.updateAutomationSchema.extend({ id: z.string().min(1) }),
    annotations: UPDATE,
    entity: entityById("automation"),
    handler: automations.PATCH,
  }),
  defineCapability({
    name: "automations.delete",
    tool: "delete_automation",
    area: "Campaigns",
    title: "Delete a campaign",
    description:
      "Moves a campaign to Recently deleted: it stops at once and can be restored for 30 days (restore_automation). Agents get a hold to confirm first.",
    scope: "write",
    rest: { method: "DELETE", path: "/automations/{id}" },
    input: byId,
    annotations: DESTRUCTIVE,
    hold: true,
    entity: entityById("automation"),
    preview: async (ctx, { id }) => {
      const campaign = await prisma.automation.findFirst({
        where: { id, workspaceId: ctx.workspaceId, deletedAt: null },
        select: { id: true, name: true, keywords: true, isActive: true, _count: { select: { dmLogs: true } } },
      });
      if (!campaign) throw new CapabilityError("not_found", "Campaign not found");
      const { name, keywords, isActive, _count } = campaign;
      return {
        action: "Move this campaign to Recently deleted (restorable for 30 days)",
        campaign: { id: campaign.id, name, keywords, active: isActive, notes_sent: _count.dmLogs },
      };
    },
    handler: automations.DELETE,
  }),
  defineCapability({
    name: "automations.restore",
    tool: "restore_automation",
    area: "Campaigns",
    title: "Restore a deleted campaign",
    description: "Bring back a campaign from Recently deleted. It comes back paused; resume it with update_automation.",
    scope: "write",
    rest: { method: "POST", path: "/automations/{id}/restore" },
    input: byId,
    annotations: UPDATE,
    entity: entityById("automation"),
    handler: async (ctx, { id }) => {
      if (!canManageWorkspace(ctx.role)) {
        return json({ success: false, error: "Only owners and admins can restore campaigns" }, { status: 403 });
      }
      const deleted = await prisma.automation.findFirst({
        where: { id, workspaceId: ctx.workspaceId, deletedAt: { not: null } },
        select: { id: true },
      });
      if (!deleted) return json({ success: false, error: "No deleted campaign with that id" }, { status: 404 });
      await prisma.automation.update({ where: { id: deleted.id }, data: { deletedAt: null } });
      return json({ success: true, data: { id: deleted.id, restored: true, isActive: false } });
    },
  }),
  defineCapability({
    name: "automations.trash",
    tool: "list_deleted_automations",
    area: "Campaigns",
    title: "Recently deleted",
    description: "Campaigns deleted in the last 30 days, with when each will be purged.",
    scope: "read",
    rest: { method: "GET", path: "/automations/deleted" },
    input: z.object({}),
    annotations: READ,
    handler: async (ctx) => {
      const deleted = await prisma.automation.findMany({
        where: { workspaceId: ctx.workspaceId, deletedAt: { not: null } },
        select: { id: true, name: true, keywords: true, deletedAt: true },
        orderBy: { deletedAt: "desc" },
      });
      const withPurgeDate = deleted.map((row) => ({ ...row, purgeAt: new Date(row.deletedAt!.getTime() + RESTORE_DAYS * DAY_MS) }));
      return json({ success: true, data: await withProvenance(ctx.workspaceId, withPurgeDate) });
    },
  }),
  defineCapability({
    name: "automations.draft",
    tool: "draft_automation",
    area: "Campaigns",
    title: "Draft a campaign from a sentence",
    description:
      "Turn one plain sentence (e.g. 'When someone comments GUIDE on my last reel, DM them the PDF link') into campaign fields. Saves nothing: pass the result to create_automation.",
    scope: "read",
    rest: { method: "POST", path: "/automations/draft" },
    input: draft.bodySchema,
    annotations: { ...READ, idempotentHint: false, openWorldHint: true },
    handler: draft.POST,
  }),
  defineCapability({
    name: "automations.import",
    tool: "import_automations",
    area: "Campaigns",
    title: "Import campaigns",
    description: "Create several campaigns at once from a ManyChat-style export.",
    scope: "write",
    rest: { method: "POST", path: "/automations/import" },
    input: importer.importSchema,
    annotations: WRITE,
    handler: importer.POST,
  }),
];
