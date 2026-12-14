"use client";

/**
 * The files sent with a message. A chosen file is checked against Instagram's
 * limits, uploaded to this instance, and added to the list of what goes out.
 */

import { useRef, useState } from "react";
import { MAX_ATTACHMENTS, rejectReason, type Attachment } from "@/lib/media";

/** The file types Instagram takes, so the chooser offers only those. */
const ACCEPT = ".png,.jpg,.jpeg,.mp4,.mov,.webm,.m4a,.aac,.wav,.pdf";
const KIND_LABEL: Record<Attachment["type"], string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  file: "PDF",
};

/** Upload one file; the attachment it became, or why it didn't. */
async function uploadFile(file: File): Promise<{ attachment: Attachment } | { error: string }> {
  try {
    const form = new FormData();
    form.append("file", file);
    const reply = await (await fetch("/api/media", { method: "POST", body: form })).json();
    return reply.success ? { attachment: reply.data as Attachment } : { error: reply.error || "Upload failed" };
  } catch {
    return { error: "Upload failed" };
  }
}

/** Where the picker is: waiting for a file, uploading one, or showing why the last one didn't go. */
type PickerState = { uploading: false; error: string | null } | { uploading: true; error: null };
const IDLE: PickerState = { uploading: false, error: null };

function AttachedFile({ file, onRemove }: { file: Attachment; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
      <span className="rounded bg-surface px-1.5 py-0.5 text-xs text-muted">{KIND_LABEL[file.type]}</span>
      <a href={file.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-foreground hover:underline">
        {file.name || file.url}
      </a>
      <button
        type="button"
        onClick={onRemove}
        className="shrink-0 rounded px-2 py-1 text-xs text-muted hover:text-error"
        aria-label={`Remove ${file.name || "file"}`}
      >
        Remove
      </button>
    </div>
  );
}

export default function AttachmentPicker({
  value,
  onChange,
  label = "Attach a file",
}: {
  value: Attachment[];
  onChange: (next: Attachment[]) => void;
  label?: string;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const [{ uploading, error }, setState] = useState<PickerState>(IDLE);

  /** Empty the chooser, so picking the same file again still counts as a change. */
  const resetChooser = () => {
    if (chooser.current) chooser.current.value = "";
  };

  async function attach(file: File) {
    const refused = rejectReason(file.name, file.size);
    if (refused) {
      setState({ uploading: false, error: refused });
      resetChooser();
      return;
    }
    setState({ uploading: true, error: null });
    const uploaded = await uploadFile(file);
    if ("error" in uploaded) {
      setState({ uploading: false, error: uploaded.error });
    } else {
      setState(IDLE);
      onChange([...value, uploaded.attachment]);
    }
    resetChooser();
  }

  return (
    <div className="space-y-1.5">
      {value.map((file, index) => (
        <AttachedFile key={file.url} file={file} onRemove={() => onChange(value.filter((_, at) => at !== index))} />
      ))}
      {value.length < MAX_ATTACHMENTS && (
        <>
          <input
            ref={chooser}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              return file && attach(file);
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => chooser.current?.click()}
            className="w-full rounded-lg border border-dashed border-border py-2 text-sm text-muted hover:text-foreground disabled:opacity-60"
          >
            {uploading ? "Uploading…" : `+ ${label}`}
          </button>
        </>
      )}
      {error && <p className="text-xs text-error">{error}</p>}
    </div>
  );
}
