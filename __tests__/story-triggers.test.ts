import { describe, it, expect } from "vitest";
import { parseMessageEvents } from "@/lib/meta/webhook";

function payload(message: Record<string, unknown>) {
  return {
    object: "instagram",
    entry: [
      {
        id: "ig_me",
        time: 1,
        messaging: [{ sender: { id: "ig_them" }, recipient: { id: "ig_me" }, message }],
      },
    ],
  };
}

describe("story webhooks", () => {
  it("reads a story mention, which has no text, as its own kind", () => {
    const events = parseMessageEvents(
      payload({ mid: "m1", attachments: [{ type: "story_mention", payload: { url: "https://cdn/x" } }] })
    );
    expect(events).toEqual([
      expect.objectContaining({ kind: "story_mention", messageText: "", senderId: "ig_them" }),
    ]);
  });

  it("reads a reply to a story as a story reply", () => {
    const events = parseMessageEvents(
      payload({ mid: "m2", text: "guide please", reply_to: { story: { id: "s1", url: "https://cdn/s" } } })
    );
    expect(events[0]).toMatchObject({ kind: "story_reply", messageText: "guide please" });
  });

  it("keeps a plain DM a DM, and carries a quick-reply tap's payload", () => {
    expect(parseMessageEvents(payload({ mid: "m3", text: "hi" }))[0].kind).toBe("dm");
    const tap = parseMessageEvents(
      payload({ mid: "m4", text: "Yes please", quick_reply: { payload: "qr:a1:0" } })
    )[0];
    expect(tap).toMatchObject({ kind: "dm", quickReplyPayload: "qr:a1:0" });
  });

  it("still drops an attachment-only message that is not a mention", () => {
    expect(parseMessageEvents(payload({ mid: "m5", attachments: [{ type: "image" }] }))).toEqual([]);
  });
});
