import { describe as suite, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));

import { describe, tally, threadsOf, type ActivityRow } from "@/lib/spine/read";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 10, minute));
const row = (id: string, type: string, minute: number, over: Partial<ActivityRow> = {}): ActivityRow => ({
  id,
  type,
  occurredAt: at(minute),
  rootId: "c1",
  personId: "p1",
  automationId: "pb_start",
  keyword: "START",
  mediaKind: "reel",
  mediaPermalink: "https://www.instagram.com/reel/abc/",
  partner: null,
  valueCents: null,
  currency: null,
  data: { username: "sam.builds" },
  ...over,
});

suite("one definition for every screen's numbers", () => {
  it("counts a button tap as a tap, never as a comment or a match", () => {
    const t = tally([
      { type: "comment.received", n: 3 },
      { type: "comment.matched", n: 2 },
      { type: "message.matched", n: 1 },
      { type: "button.tapped", n: 2 },
      { type: "dm.sent", n: 4 },
      { type: "link.clicked", n: 1 },
      { type: "link.previewed", n: 9 },
      { type: "slip.issued", n: 3 },
    ]);
    expect(t).toMatchObject({ comments: 3, matched: 3, taps: 2, sent: 4, clicks: 1 });
  });
});

suite("typed activity", () => {
  it("names each step for what it is", () => {
    expect(describe(row("a", "comment.received", 0, { data: { comment_text: "START" } }))).toEqual({ kind: "comment", label: "commented", quote: "START" });
    expect(describe(row("b", "button.tapped", 1, { data: { button: "files" } }))).toEqual({ kind: "tap", label: "tapped Files" });
    expect(describe(row("c", "button.tapped", 1, { data: { button: "reveal" } }))?.label).toBe("tapped the button");
    expect(describe(row("d", "dm.sent", 1, { data: { step: "first" } }))?.label).toBe("got the DM");
    expect(describe(row("e", "dm.sent", 2, { data: { step: "reveal" } }))?.label).toBe("got the link");
    expect(describe(row("f", "follow.missing", 2))).toEqual({ kind: "follow", label: "was asked to follow first" });
    expect(describe(row("g", "link.clicked", 3))).toEqual({ kind: "click", label: "opened the link" });
    expect(describe(row("h", "lead.captured", 4, { data: { kind: "email" } }))).toEqual({ kind: "email", label: "gave their email" });
    expect(describe(row("i", "message.received", 0, { data: { kind: "story_reply" } }))?.label).toBe("replied to a story");
    expect(describe(row("j", "conversion.recorded", 9, { data: { kind: "purchase" }, valueCents: 150000, currency: "USD" }))?.label).toBe("bought (1500 USD)");
    expect(describe(row("k", "dm.skipped", 1, { data: { reason: "SKIPPED_RATE_LIMIT" } }))).toEqual({ kind: "problem", label: "DM not sent (rate limit)" });
  });

  it("treats slips, previews and the match itself as plumbing", () => {
    for (const type of ["slip.issued", "link.previewed", "comment.matched", "message.matched", "person.merged"]) {
      expect(describe(row("x", type, 0)), type).toBeNull();
    }
  });

  it("puts a comment's reply, DM, tap, link and click under it as one thread, not five comments", () => {
    const threads = threadsOf([
      row("e5", "link.clicked", 6),
      row("e3", "button.tapped", 3, { data: { button: "reveal", username: "sam.builds" } }),
      row("c1", "comment.received", 0, { rootId: null, automationId: null, keyword: null, data: { username: "sam.builds", comment_text: "START" } }),
      row("e1", "comment.matched", 0),
      row("e2", "dm.sent", 1, { data: { step: "first" } }),
      row("r1", "reply.sent", 1, { data: { text: "Sent, check your DMs." } }),
      row("e4", "dm.sent", 4, { data: { step: "reveal" } }),
      row("s1", "slip.issued", 0, { rootId: null }),
      // Someone else, later, with no keyword.
      row("c2", "comment.received", 8, { rootId: null, personId: "p2", automationId: null, keyword: null, data: { username: "lee", comment_text: "love this" } }),
    ]);
    expect(threads.map((t) => t.id)).toEqual(["c2", "c1"]);
    const sam = threads[1];
    expect(sam).toMatchObject({ kind: "comment", label: "commented", quote: "START", username: "sam.builds", keyword: "START", post_kind: "reel" });
    expect(sam.steps.map((s) => `${s.kind}:${s.label}`)).toEqual([
      "dm:got the DM",
      "reply:got the public reply",
      "tap:tapped the button",
      "dm:got the link",
      "click:opened the link",
    ]);
    expect(threads[0]).toMatchObject({ quote: "love this", keyword: null, steps: [] });
    // The slip alone is not a thread.
    expect(threads.some((t) => t.id === "s1")).toBe(false);
  });

  it("shows a step whose comment is unknown as its own typed row", () => {
    const [orphan] = threadsOf([row("t9", "button.tapped", 2, { rootId: null, data: { button: "files", username: "ana" } })]);
    expect(orphan).toMatchObject({ kind: "tap", label: "tapped Files", username: "ana", steps: [] });
  });
});
