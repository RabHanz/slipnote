import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { storeMedia } from "@/lib/media-store";


/** Upload one file from the campaign editor; returns the attachment to save. */
export async function POST(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;
  // A person uploads a File from the form; an agent sends the bytes as base64.
  const file = input.file;
  const upload =
    file instanceof File
      ? { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }
      : typeof input.filename === "string" && typeof input.content_base64 === "string"
        ? { name: input.filename, bytes: Buffer.from(input.content_base64, "base64") }
        : null;
  if (!upload || upload.bytes.length === 0) {
    return json({ success: false, error: "Choose a file" }, { status: 400 });
  }
  const result = await storeMedia(workspaceId, upload.name, upload.bytes);
  if (!result.ok) {
    return json({ success: false, error: result.error }, { status: 400 });
  }
  return json({ success: true, data: result.attachment }, { status: 201 });
}
