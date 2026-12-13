/**
 * Files a campaign sends: images, videos, audio and PDFs.
 *
 * Meta's limits (Instagram API with Instagram Login, "Send messages", snapshot
 * docs/research/meta-instagram-messaging-attachments-2026-11-28.md in VentureOS):
 * image png/jpeg up to 8 MB; video mp4/ogg/avi/mov/webm, audio aac/m4a/wav/mp4
 * and file (PDF only) up to 25 MB. Meta fetches the file from a public URL, so
 * uploads are served from /m/<token>/<name> on this instance.
 *
 * A comment's private reply carries text only, and one message, until the
 * person answers; files go out once they tap a button or write back.
 */
import { z } from "zod";

export type AttachmentType = "image" | "video" | "audio" | "file";
export type Attachment = { type: AttachmentType; url: string; name?: string };

export const MAX_ATTACHMENTS = 5;

const MB = 1024 * 1024;
export const ATTACHMENT_LIMITS: Record<AttachmentType, number> = {
  image: 8 * MB,
  video: 25 * MB,
  audio: 25 * MB,
  file: 25 * MB,
};

const BY_EXTENSION: Record<string, { type: AttachmentType; mime: string }> = {
  png: { type: "image", mime: "image/png" },
  jpg: { type: "image", mime: "image/jpeg" },
  jpeg: { type: "image", mime: "image/jpeg" },
  mp4: { type: "video", mime: "video/mp4" },
  mov: { type: "video", mime: "video/quicktime" },
  webm: { type: "video", mime: "video/webm" },
  ogg: { type: "video", mime: "video/ogg" },
  avi: { type: "video", mime: "video/x-msvideo" },
  m4a: { type: "audio", mime: "audio/mp4" },
  aac: { type: "audio", mime: "audio/aac" },
  wav: { type: "audio", mime: "audio/wav" },
  pdf: { type: "file", mime: "application/pdf" },
};

/** What Instagram will accept for this file name, or null when it won't. */
export function attachmentKind(name: string): { type: AttachmentType; mime: string } | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return BY_EXTENSION[ext] ?? null;
}

/** Files an account can learn from (knowledge sources): kept the same way, never sent to Instagram. */
const KNOWLEDGE_EXTENSIONS: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  pdf: "application/pdf",
};
export const KNOWLEDGE_FILE_LIMIT = 10 * MB;

/** The mime type of a knowledge file, or null when it is not one. */
export function knowledgeMime(name: string): string | null {
  return KNOWLEDGE_EXTENSIONS[name.toLowerCase().split(".").pop() ?? ""] ?? null;
}

/** A short reason the file can't be sent, or null when it can. */
export function rejectReason(name: string, size: number): string | null {
  const kind = attachmentKind(name);
  if (!kind) return "Instagram takes PNG or JPEG images, MP4/MOV/WEBM video, M4A/AAC/WAV audio, or PDF files.";
  if (size <= 0) return "The file is empty.";
  if (size > ATTACHMENT_LIMITS[kind.type]) {
    return `Instagram takes ${kind.type === "image" ? "images" : "this kind of file"} up to ${ATTACHMENT_LIMITS[kind.type] / MB} MB.`;
  }
  return null;
}

export const attachmentSchema = z.object({
  type: z.enum(["image", "video", "audio", "file"]),
  url: z.string().url().max(2000),
  name: z.string().max(200).optional(),
});
export const attachmentListSchema = z.array(attachmentSchema).max(MAX_ATTACHMENTS);

/** Read a stored Json column back as a list, dropping anything malformed. */
export function attachmentsOf(value: unknown): Attachment[] {
  const parsed = attachmentListSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** File names go into the URL, so keep them to safe characters. */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.slice(-120) || "file";
}

export function buildMediaUrl(token: string, name: string, baseUrl?: string): string {
  const base = baseUrl ?? process.env.NEXTAUTH_URL ?? "http://localhost:3000";
  return `${base.replace(/\/$/, "")}/m/${token}/${encodeURIComponent(safeFileName(name))}`;
}
