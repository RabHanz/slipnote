"use client";

/**
 * Files sent with a message: pick one, it uploads to this instance, and the
 * list shows what goes out. Instagram's own limits are checked before upload.
 */

import { useRef, useState } from "react";
import { MAX_ATTACHMENTS, rejectReason, type Attachment } from "@/lib/media";

const ACCEPT = ".png,.jpg,.jpeg,.mp4,.mov,.webm,.m4a,.aac,.wav,.pdf";
const LABEL: Record<Attachment["type"], string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  file: "PDF",
};

export default function AttachmentPicker({
  value,
  onChange,
  label = "Attach a file",
}: {
  value: Attachment[];
  onChange: (next: Attachment[]) => void;
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    const reason = rejectReason(file.name, file.size);
    if (reason) return setError(reason);
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/media", { method: "POST", body });
      const data = await res.json();
      if (!data.success) setError(data.error || "Upload failed");
      else onChange([...value, data.data as Attachment]);
    } catch {
      setError("Upload failed");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-1.5">
      {value.map((a, i) => (
        <div
          key={a.url}
          className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
        >
          <span className="rounded bg-surface px-1.5 py-0.5 text-xs text-muted">{LABEL[a.type]}</span>
          <a href={a.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-foreground hover:underline">
            {a.name || a.url}
          </a>
          <button
            type="button"
            onClick={() => onChange(value.filter((_, idx) => idx !== i))}
            className="shrink-0 rounded px-2 py-1 text-xs text-muted hover:text-error"
            aria-label={`Remove ${a.name || "file"}`}
          >
            Remove
          </button>
        </div>
      ))}
      {value.length < MAX_ATTACHMENTS && (
        <>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            className="w-full rounded-lg border border-dashed border-border py-2 text-sm text-muted hover:text-foreground disabled:opacity-60"
          >
            {busy ? "Uploading…" : `+ ${label}`}
          </button>
        </>
      )}
      {error && <p className="text-xs text-error">{error}</p>}
    </div>
  );
}
