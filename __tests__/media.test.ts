import { describe, it, expect } from "vitest";
import { attachmentKind, attachmentsOf, buildMediaUrl, rejectReason, safeFileName } from "../lib/media";

describe("media", () => {
  it("knows what Instagram accepts", () => {
    expect(attachmentKind("Sheet.PDF")).toEqual({ type: "file", mime: "application/pdf" });
    expect(attachmentKind("clip.mov")?.type).toBe("video");
    expect(attachmentKind("song.m4a")?.type).toBe("audio");
    expect(attachmentKind("doc.docx")).toBeNull();
  });

  it("holds Meta's size limits: 8 MB images, 25 MB the rest", () => {
    expect(rejectReason("a.png", 8 * 1024 * 1024)).toBeNull();
    expect(rejectReason("a.png", 8 * 1024 * 1024 + 1)).toMatch(/8 MB/);
    expect(rejectReason("a.pdf", 25 * 1024 * 1024 + 1)).toMatch(/25 MB/);
    expect(rejectReason("a.pdf", 0)).toMatch(/empty/);
    expect(rejectReason("a.gif", 10)).toMatch(/PNG or JPEG/);
  });

  it("keeps file names URL-safe and builds the public URL", () => {
    expect(safeFileName("who's bringing what?.pdf")).toBe("who-s-bringing-what-.pdf");
    expect(buildMediaUrl("tok", "a b.pdf", "https://or.test/")).toBe("https://or.test/m/tok/a-b.pdf");
  });

  it("reads a stored list back, dropping anything malformed", () => {
    expect(attachmentsOf([{ type: "file", url: "https://x.test/a.pdf" }])).toHaveLength(1);
    expect(attachmentsOf([{ type: "gif", url: "nope" }])).toEqual([]);
    expect(attachmentsOf(null)).toEqual([]);
  });
});
