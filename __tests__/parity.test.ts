import { describe, it, expect } from "vitest";
import { parseCommentEvents, parseMessageEvents } from "../lib/meta/webhook";
import { splitAudience } from "../lib/broadcast";
import { extractLead, leadKindOf } from "../lib/leads";

const ACCOUNT = "17841400000000000";

describe("webhook: Live comments, ig.me ref links, Click-to-Instagram ads", () => {
  it("reads a Live comment like a comment, marked live", () => {
    const events = parseCommentEvents({
      object: "instagram",
      entry: [
        {
          id: ACCOUNT,
          time: 1,
          changes: [
            { field: "live_comments", value: { id: "c1", text: "LINK", from: { id: "u1", username: "sam" }, media: { id: "live1" } } },
          ],
        },
      ],
    });
    expect(events).toEqual([expect.objectContaining({ commentId: "c1", mediaId: "live1", live: true })]);
  });

  it("turns an ig.me link with ?ref= into a referral event", () => {
    const events = parseMessageEvents({
      object: "instagram",
      entry: [
        {
          id: ACCOUNT,
          time: 5,
          messaging: [{ sender: { id: "u1" }, recipient: { id: ACCOUNT }, timestamp: 42, referral: { ref: "fridge", source: "IGME", type: "OPEN_THREAD" } }],
        },
      ],
    });
    expect(events).toEqual([
      { instagramAccountId: ACCOUNT, messageId: "ref_u1_42", messageText: "", senderId: "u1", kind: "referral", ref: "fridge" },
    ]);
  });

  it("marks the first message from an ad with its ad id", () => {
    const events = parseMessageEvents({
      object: "instagram",
      entry: [
        {
          id: ACCOUNT,
          time: 5,
          messaging: [
            {
              sender: { id: "u2" },
              recipient: { id: ACCOUNT },
              message: { mid: "m1", text: "Is this available?", referral: { source: "ADS", type: "OPEN_THREAD", ad_id: "120200000000" } },
            },
          ],
        },
      ],
    });
    expect(events[0]).toMatchObject({ kind: "ad", adId: "120200000000", messageText: "Is this available?" });
  });
});

describe("broadcast audience: Meta's 24-hour window", () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  const at = (hoursAgo: number) => new Date(now - hoursAgo * 3600_000);
  const people = [
    { igsid: "a", lastInboundAt: at(1), automationPaused: false, tags: ["fridge"] },
    { igsid: "b", lastInboundAt: at(23.95), automationPaused: false, tags: ["fridge"] },
    { igsid: "c", lastInboundAt: at(30), automationPaused: false, tags: [] },
    { igsid: "d", lastInboundAt: at(2), automationPaused: true, tags: ["fridge"] },
    { igsid: "e", lastInboundAt: null, automationPaused: false, tags: [] },
  ];

  it("sends only to people inside the window, not paused, with a safety margin", () => {
    const { send, skipped } = splitAudience(people, null, now);
    expect(send.map((p) => p.igsid)).toEqual(["a"]);
    expect(skipped).toBe(4);
  });

  it("filters by tag, case-insensitively", () => {
    const { send, skipped } = splitAudience(people, "FRIDGE", now);
    expect(send.map((p) => p.igsid)).toEqual(["a"]);
    expect(skipped).toBe(2);
  });
});

describe("question capture", () => {
  it("keeps any answer, and maps unknown types to email", () => {
    expect(extractLead("answer", "  planning a big dinner  ")).toBe("planning a big dinner");
    expect(extractLead("answer", "   ")).toBeNull();
    expect(leadKindOf("answer")).toBe("answer");
    expect(leadKindOf("whatever")).toBe("email");
  });
});
