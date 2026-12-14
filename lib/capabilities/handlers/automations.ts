/**
 * Campaign capabilities: list, create, update and delete keyword campaigns.
 *
 * Validation lives in lib/campaigns/schema.ts, the input-to-storage mapping in
 * lib/campaigns/write.ts and the list with its numbers in lib/campaigns/list.ts.
 * This file holds the request flow: who may act, which campaign, which account.
 */

import { json, type CapabilityContext, type HandlerResult, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { canManageWorkspace } from "@/lib/workspace-access";
import type { z } from "zod";
import { listCampaigns } from "@/lib/campaigns/list";
import {
  SEQUENCE_TOO_LONG,
  createAutomationSchema,
  sequenceFits,
  updateAutomationSchema,
} from "@/lib/campaigns/schema";
import {
  campaignCreateData,
  campaignPatch,
  primaryLinkSlot,
  secondaryLinkSlot,
  syncTrackedLink,
  toPrismaUpdate,
} from "@/lib/campaigns/write";

export { createAutomationSchema, updateAutomationSchema };

/** Recently deleted campaigns can be restored for this long, then cron purges them. */
const RESTORE_WINDOW_MS = 30 * 86_400_000;

const forbidden = (action: "create" | "update" | "delete") =>
  json({ success: false, error: `Only owners and admins can ${action} campaigns` }, { status: 403 });
const invalidInput = (error: z.ZodError) =>
  json({ success: false, error: "Invalid input", details: error.flatten() }, { status: 400 });
const missingId = () => json({ success: false, error: "Missing campaign ID" }, { status: 400 });
const notFound = () => json({ success: false, error: "Campaign not found" }, { status: 404 });

/** A campaign of this workspace that is not in Recently deleted. */
function findLiveCampaign(id: string, workspaceId: string) {
  return prisma.automation.findFirst({ where: { id, workspaceId, deletedAt: null } });
}

/** "all" (or nothing) means every account. */
function chosenAccount(id: string | null | undefined): string | undefined {
  return id && id !== "all" ? id : undefined;
}

export async function GET(ctx: CapabilityContext, input: Input): Promise<HandlerResult> {
  const data = await listCampaigns(ctx.workspaceId, chosenAccount(input["instagramAccountId"]));
  return json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(ctx: CapabilityContext, input: Input): Promise<HandlerResult> {
  if (!canManageWorkspace(ctx.role)) return forbidden("create");

  const parsed = createAutomationSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);

  const { workspaceId } = ctx;
  const accountId = chosenAccount(parsed.data.instagramAccountId);
  const [workspace, account] = await Promise.all([
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } }),
    accountId
      ? prisma.instagramAccount.findFirst({ where: { id: accountId, workspaceId } })
      : prisma.instagramAccount.findFirst({ where: { workspaceId }, orderBy: { connectedAt: "desc" } }),
  ]);
  if (!workspace) return json({ success: false, error: "Workspace not found" }, { status: 404 });
  if (!account) return json({ success: false, error: "Connect Instagram before creating campaigns" }, { status: 400 });

  const automation = await prisma.automation.create({
    data: campaignCreateData(parsed.data, workspaceId, account.id),
    include: { trackedLinks: true },
  });
  return json({ success: true, data: automation }, { status: 201 });
}

export async function PATCH(ctx: CapabilityContext, input: Input): Promise<HandlerResult> {
  if (!canManageWorkspace(ctx.role)) return forbidden("update");

  const automationId: string | null = input["id"] ?? null;
  if (!automationId) return missingId();

  const parsed = updateAutomationSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);

  const { workspaceId } = ctx;
  const existing = await findLiveCampaign(automationId, workspaceId);
  if (!existing) return notFound();

  const patch = campaignPatch(parsed.data);
  // The window is checked on the campaign as it will be after this change.
  const steps = patch.followUpSteps ?? (existing.followUpSteps as { delayMinutes: number }[]);
  if (!sequenceFits(patch.followUpDelayMinutes ?? existing.followUpDelayMinutes, steps)) {
    return json({ success: false, error: SEQUENCE_TOO_LONG }, { status: 400 });
  }

  const updated = await prisma.automation.update({ where: { id: automationId }, data: toPrismaUpdate(patch) });

  const { trackedDestinationUrl, secondaryDestinationUrl, secondaryButtonLabel } = parsed.data;
  await syncTrackedLink(workspaceId, automationId, primaryLinkSlot, trackedDestinationUrl);
  await syncTrackedLink(workspaceId, automationId, secondaryLinkSlot(secondaryButtonLabel), secondaryDestinationUrl);

  return json({ success: true, data: updated });
}

export async function DELETE(ctx: CapabilityContext, input: Input): Promise<HandlerResult> {
  if (!canManageWorkspace(ctx.role)) return forbidden("delete");

  const automationId: string | null = input["id"] ?? null;
  if (!automationId) return missingId();

  if (!(await findLiveCampaign(automationId, ctx.workspaceId))) return notFound();

  // Moved to Recently deleted: paused and hidden, restorable with restore_automation.
  await prisma.automation.update({
    where: { id: automationId },
    data: { deletedAt: new Date(), isActive: false },
  });

  return json({
    success: true,
    data: { deleted: true, id: automationId, restorable_until: new Date(Date.now() + RESTORE_WINDOW_MS).toISOString() },
  });
}
