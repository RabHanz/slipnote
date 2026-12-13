/**
 * POST /api/service/attachments: set the files one message of a campaign sends,
 * with the service token (lib/service-auth.ts). Each file is either a public
 * URL or bytes (name + base64), which are stored here and served from
 * /m/<token>/<name>. `scripts/attach.mjs` sends a local path this way.
 *
 * Replaces that message's list and touches nothing else on the campaign:
 * its text, keywords and public replies stay as they are.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { serviceAuthLogLine, verifyServiceToken } from "@/lib/service-auth";
import { attachmentKind, MAX_ATTACHMENTS, type Attachment } from "@/lib/media";
import { storeMedia } from "@/lib/media-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SLOT_COLUMN = {
  dm: "dmAttachments",
  opening: "openingDmAttachments",
  followup: "followUpAttachments",
} as const;

const fileSchema = z.union([
  z.object({ url: z.string().url().max(2000), type: z.enum(["image", "video", "audio", "file"]).optional(), name: z.string().max(200).optional() }).strict(),
  // 25 MB of bytes is about 34 MB of base64.
  z.object({ name: z.string().min(1).max(200), data_base64: z.string().min(1).max(36_000_000) }).strict(),
]);

const bodySchema = z
  .object({
    workspace_id: z.string().min(1).max(64),
    automation_id: z.string().min(1).max(64),
    slot: z.enum(["dm", "opening", "followup"]),
    files: z.array(fileSchema).max(MAX_ATTACHMENTS),
    button_label: z.string().max(20).optional(),
  })
  .strict();

function fail(code: string, status: number, detail?: unknown) {
  return NextResponse.json(
    { success: false, error: code, ...(detail === undefined ? {} : { detail }) },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: NextRequest) {
  const auth = verifyServiceToken(request.headers.get("authorization"));
  if (!auth.ok) {
    const line = serviceAuthLogLine(auth.reason);
    if (line) console.error(line);
    return fail("unauthorized", 401);
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("invalid_body", 400, parsed.error.flatten());
  const body = parsed.data;

  const automation = await prisma.automation.findFirst({
    where: { id: body.automation_id, workspaceId: body.workspace_id },
    select: { id: true },
  });
  if (!automation) return fail("campaign_not_found", 404);

  const attachments: Attachment[] = [];
  for (const file of body.files) {
    if ("data_base64" in file) {
      const stored = await storeMedia(body.workspace_id, file.name, Buffer.from(file.data_base64, "base64"));
      if (!stored.ok) return fail("file_rejected", 400, { name: file.name, reason: stored.error });
      attachments.push(stored.attachment);
    } else {
      const type = file.type ?? attachmentKind(new URL(file.url).pathname)?.type;
      if (!type) return fail("file_type_unknown", 400, { url: file.url });
      attachments.push({ type, url: file.url, ...(file.name ? { name: file.name } : {}) });
    }
  }

  await prisma.automation.update({
    where: { id: automation.id },
    data: {
      [SLOT_COLUMN[body.slot]]: attachments,
      ...(body.button_label !== undefined ? { attachmentButtonLabel: body.button_label.trim() || null } : {}),
    },
  });

  return NextResponse.json(
    { success: true, data: { automation_id: automation.id, slot: body.slot, attachments } },
    { headers: { "Cache-Control": "no-store" } }
  );
}
