import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/client";
import {
  attachmentKind,
  buildMediaUrl,
  knowledgeMime,
  KNOWLEDGE_FILE_LIMIT,
  rejectReason,
  safeFileName,
  type Attachment,
} from "@/lib/media";

/** Keep an uploaded file and return the attachment that points at it. */
export async function storeMedia(
  workspaceId: string,
  name: string,
  bytes: Buffer,
  /** A file the account learns from (md, txt, csv, json, pdf) rather than one sent in a DM. */
  opts: { knowledge?: boolean } = {}
): Promise<{ ok: true; attachment: Attachment; token: string } | { ok: false; error: string }> {
  const knowledge = opts.knowledge ? knowledgeMime(name) : null;
  const kind = opts.knowledge ? (knowledge ? { type: "file" as const, mime: knowledge } : null) : attachmentKind(name);
  const reason = opts.knowledge
    ? !knowledge
      ? "Knowledge files are Markdown, text, CSV, JSON or PDF."
      : bytes.length === 0
        ? "The file is empty."
        : bytes.length > KNOWLEDGE_FILE_LIMIT
          ? "Knowledge files go up to 10 MB."
          : null
    : rejectReason(name, bytes.length);
  if (reason || !kind) return { ok: false, error: reason ?? "Unsupported file" };
  const token = randomBytes(24).toString("base64url");
  const fileName = safeFileName(name);
  await prisma.mediaFile.create({
    data: { workspaceId, token, name: fileName, mimeType: kind.mime, size: bytes.length, data: new Uint8Array(bytes) },
  });
  return { ok: true, token, attachment: { type: kind.type, url: buildMediaUrl(token, fileName), name: fileName } };
}
