import * as z from "zod";
import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { prisma } from "@/lib/db/client";
import { PLAN_REQUIRED_STATUS, planRequiredBody, workspaceHas } from "@/lib/entitlements";
import { encryptToken } from "@/lib/meta/oauth";
import { canManageWorkspace } from "@/lib/workspace-access";

/**
 * The workspace's own settings for integrations: values a DM can quote
 * ({bot.x}) and the keys for the CRMs leads are sent to. Keys are write-only:
 * they are stored encrypted, and reading back only says whether one is set.
 */

/** A Google service account key: JSON with the two fields Sheets needs. */
function isServiceAccountKey(text: string): boolean {
  try {
    const key = JSON.parse(text) as { client_email?: string; private_key?: string };
    return Boolean(key.client_email && key.private_key);
  } catch {
    return false;
  }
}

/** Every field is optional: only what is sent changes. null (or a blank key) clears it. */
export const patchSchema = z.object({
  botFields: z.record(z.string().regex(/^[\w-]{1,40}$/), z.string().max(500)).optional(),
  hubspotToken: z.string().max(200).nullable().optional(),
  sheetsServiceAccount: z.string().max(10000).refine(isServiceAccountKey, "Paste the whole service account JSON key").nullable().optional(),
  sheetsSpreadsheetId: z.string().regex(/^[\w-]{20,100}$/, "The id is the long part of the sheet's URL").nullable().optional(),
});

type Changes = z.infer<typeof patchSchema>;

/** What the settings page shows. */
async function currentSettings(workspaceId: string) {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { botFields: true, hubspotToken: true, sheetsServiceAccount: true, sheetsSpreadsheetId: true },
  });
  return {
    botFields: workspace?.botFields ?? {},
    hubspotConnected: Boolean(workspace?.hubspotToken),
    sheetsConnected: Boolean(workspace?.sheetsServiceAccount),
    sheetsSpreadsheetId: workspace?.sheetsSpreadsheetId ?? null,
  };
}

/** A key as stored: encrypted and trimmed; blank or null clears it. */
function storedKey(key: string | null): string | null {
  const trimmed = key?.trim();
  return trimmed ? encryptToken(trimmed) : null;
}

/** The database update for these changes; a field that wasn't sent is left out. */
function updateFor(changes: Changes) {
  const { botFields, hubspotToken, sheetsServiceAccount, sheetsSpreadsheetId } = changes;
  return {
    ...(botFields ? { botFields } : {}),
    ...(hubspotToken !== undefined ? { hubspotToken: storedKey(hubspotToken) } : {}),
    ...(sheetsServiceAccount !== undefined ? { sheetsServiceAccount: storedKey(sheetsServiceAccount) } : {}),
    ...(sheetsSpreadsheetId !== undefined ? { sheetsSpreadsheetId: sheetsSpreadsheetId || null } : {}),
  };
}

export async function GET(ctx: CapabilityContext) {
  return json({ success: true, data: await currentSettings(ctx.workspaceId) });
}

export async function PATCH(ctx: CapabilityContext, input: Input) {
  if (!canManageWorkspace(ctx.role)) {
    return json({ success: false, error: "Only admins can change integrations" }, { status: 403 });
  }
  const parsed = patchSchema.safeParse(input);
  if (!parsed.success) {
    return json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  }
  const changes = parsed.data;
  // Connecting a CRM is a paid feature; clearing a key or editing values never is.
  const connectsCrm = Boolean(changes.hubspotToken || changes.sheetsServiceAccount);
  if (connectsCrm && !(await workspaceHas(ctx.workspaceId, "integrations"))) {
    return json(planRequiredBody("integrations"), { status: PLAN_REQUIRED_STATUS });
  }
  await prisma.workspace.update({ where: { id: ctx.workspaceId }, data: updateFor(changes) });
  return json({ success: true, data: await currentSettings(ctx.workspaceId) });
}
