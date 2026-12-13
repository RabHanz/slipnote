import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { canManageWorkspace } from "@/lib/workspace-access";
import { encryptToken } from "@/lib/meta/oauth";
import { PLAN_REQUIRED_STATUS, planRequiredBody, workspaceHas } from "@/lib/entitlements";


/** Workspace-wide values ({bot.x}) and CRM keys. Keys are write-only: the API says only whether one is set. */
export const patchSchema = z.object({
  botFields: z.record(z.string().regex(/^[\w-]{1,40}$/), z.string().max(500)).optional(),
  hubspotToken: z.string().max(200).nullable().optional(),
  sheetsServiceAccount: z
    .string()
    .max(10000)
    .refine((v) => {
      try {
        const k = JSON.parse(v) as { client_email?: string; private_key?: string };
        return Boolean(k.client_email && k.private_key);
      } catch {
        return false;
      }
    }, "Paste the whole service account JSON key")
    .nullable()
    .optional(),
  sheetsSpreadsheetId: z.string().regex(/^[\w-]{20,100}$/, "The id is the long part of the sheet's URL").nullable().optional(),
});

async function view(workspaceId: string) {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { botFields: true, hubspotToken: true, sheetsServiceAccount: true, sheetsSpreadsheetId: true },
  });
  return {
    botFields: ws?.botFields ?? {},
    hubspotConnected: Boolean(ws?.hubspotToken),
    sheetsConnected: Boolean(ws?.sheetsServiceAccount),
    sheetsSpreadsheetId: ws?.sheetsSpreadsheetId ?? null,
  };
}

export async function GET(ctx: CapabilityContext) {
  const context = ctx;
  return json({ success: true, data: await view(context.workspaceId) });
}

export async function PATCH(ctx: CapabilityContext, input: Input) {
  const context = ctx;
  if (!canManageWorkspace(context.role)) {
    return json({ success: false, error: "Only admins can change integrations" }, { status: 403 });
  }
  const parsed = patchSchema.safeParse(input);
  if (!parsed.success) {
    return json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  }
  const d = parsed.data;
  if ((d.hubspotToken || d.sheetsServiceAccount) && !(await workspaceHas(context.workspaceId, "integrations"))) {
    return json(planRequiredBody("integrations"), { status: PLAN_REQUIRED_STATUS });
  }
  const secret = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() ? encryptToken(v.trim()) : null);
  await prisma.workspace.update({
    where: { id: context.workspaceId },
    data: {
      ...(d.botFields ? { botFields: d.botFields } : {}),
      ...(d.hubspotToken !== undefined ? { hubspotToken: secret(d.hubspotToken) } : {}),
      ...(d.sheetsServiceAccount !== undefined ? { sheetsServiceAccount: secret(d.sheetsServiceAccount) } : {}),
      ...(d.sheetsSpreadsheetId !== undefined ? { sheetsSpreadsheetId: d.sheetsSpreadsheetId || null } : {}),
    },
  });
  return json({ success: true, data: await view(context.workspaceId) });
}
