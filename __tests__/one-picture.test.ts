import { beforeEach, describe, expect, it, vi } from "vitest";

/** One picture of each person: what goes on their timeline, and what a public reply may know of it. */
const db = vi.hoisted(() => ({
  instagramAccount: { findUnique: vi.fn() },
  personIdentity: { findUnique: vi.fn() },
  journeyEvent: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  memoryRow: { updateMany: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
}));
const m = vi.hoisted(() => ({ recordEvent: vi.fn(), wasOurSend: vi.fn(), publishEvent: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: db }));
vi.mock("@/lib/spine/record", () => ({ recordEvent: m.recordEvent }));
vi.mock("@/lib/meta/our-sends", () => ({ wasOurSend: m.wasOurSend }));
vi.mock("@/lib/webhooks", () => ({ publishEvent: m.publishEvent }));

import { parseMessageEvents, parseTouchEvents, type WebhookTouchEvent } from "@/lib/meta/webhook";
import { modelChain } from "@/lib/person/actor";
import { pickLines, publicBrief, saidTo, type EventRow, type MemoryRead, type PersonRecord } from "@/lib/person/context";
import { conversationOf } from "@/lib/person/conversation";
import { admit, sensitivityOf } from "@/lib/person/door";
import { remember } from "@/lib/person/remember";
import { recordTouch } from "@/lib/person/touches";
import { wornWord } from "@/lib/utils/same-words";

const at = (day: number) => new Date(Date.UTC(2026, 11, day, 9));
let n = 0;
const ev = (type: string, day: number, data: Record<string, unknown>): EventRow => ({ id: `e${++n}`, type, occurredAt: at(day), actor: "person", automationId: null, keyword: null, mediaPermalink: null, data });
const note = (statement: string, channel: "public-comment" | "customer-message", more: Partial<MemoryRead> = {}): MemoryRead => ({
  id: `n${++n}`, personId: "p", layer: "note", kind: "fact", statement, question: null, tier: "D", recordedAt: at(2), expiresAt: null, quoteRef: null, sensitivity: "ordinary", chainOfRead: [{ kind: channel, ref: "x" }], ...more,
});
const record = (events: EventRow[], notes: MemoryRead[] = []): PersonRecord => ({ workspaceId: "w", instagramAccountId: "acc", personId: "p", igsid: "i", username: "mira.knits", events, notes, knowledge: [], campaigns: [], openEscalations: [] });

beforeEach(() => {
  vi.clearAllMocks();
  db.instagramAccount.findUnique.mockResolvedValue({ id: "acc", workspaceId: "w", username: "shop" });
  db.personIdentity.findUnique.mockResolvedValue({ personId: "p" });
  db.journeyEvent.findMany.mockResolvedValue([]);
  db.journeyEvent.findUnique.mockResolvedValue(null);
  db.memoryRow.findMany.mockResolvedValue([]);
  db.memoryRow.findFirst.mockResolvedValue(null);
  m.recordEvent.mockResolvedValue({ id: "new", created: true });
  m.wasOurSend.mockResolvedValue(false);
});

describe("what a public reply may know (publicBrief)", () => {
  it("never holds a word of a DM, or anything remembered from one", () => {
    const r = record(
      [ev("comment.received", 1, { comment_id: "c1", comment_text: "love these patterns" }), ev("reply.sent", 1, { text: "Your needles will thank you" }), ev("message.received", 2, { kind: "dm", text: "I got sacked on Monday and need orders" }), ev("message.sent", 2, { text: "Sorry to hear about the job" })],
      [note("Lost their job on Monday", "customer-message"), note("Knits socks for a market stall", "public-comment")]
    );
    const brief = publicBrief(r, "good morning");
    expect(brief.text).toContain("love these patterns");
    expect(brief.text).toContain("Your needles will thank you");
    expect(brief.text).toContain("Knits socks for a market stall");
    expect(brief.text).toContain("private messages");
    expect(brief.text).not.toMatch(/sacked|Monday|orders|the job/);
    // It is still checked against, so the same line is not used on them twice.
    expect(brief.said).toEqual(["Sorry to hear about the job", "Your needles will thank you"]);
  });

  it("does not raise family or health first, and may answer it when the comment does", () => {
    const r = record([ev("comment.received", 1, { comment_id: "c1", comment_text: "my son was in hospital this week" }), ev("reply.sent", 1, { text: "Hope he is home soon" })], [note("Their son was ill", "public-comment", { sensitivity: "health" })]);
    const quiet = publicBrief(r, "love this one");
    expect(quiet.text).not.toMatch(/\b(son|hospital|home soon|ill)\b/);
    expect(quiet.text).toContain("do not bring it up");
    expect(publicBrief(r, "he is out of hospital!").text).toMatch(/Their son was ill/);
  });

  it("says which language a bare heart is answered in: the one they wrote in before", () => {
    const r = record([ev("comment.received", 1, { comment_id: "c1", comment_text: "lo voy a imprimir para la cocina" })]);
    expect(publicBrief(r, "❤️").text).toContain('They last wrote: "lo voy a imprimir para la cocina"');
    expect(publicBrief(r, "me encanta este también").text).not.toContain("They last wrote");
  });

  it("leaves the comment being answered out of the history, and says nothing about a stranger", () => {
    expect(publicBrief(record([ev("comment.received", 1, { comment_id: "now", comment_text: "hi" })]), "hi", "now").text).toBe("");
  });
});

describe("the lines that matter (pickLines)", () => {
  it("keeps the newest and the older ones about the same thing, and says what it left out", () => {
    const lines = Array.from({ length: 60 }, (_, i) => ({ id: `l${i}`, line: `2026-11-01 10:00 THEM (comment): "${i === 3 ? "is there a pattern for mittens" : `just passing by number ${i}`}"` }));
    const out = pickLines(lines, "did the mittens pattern ever come out", 1500);
    expect(out.kept.map((l) => l.id)).toContain("l3");
    expect(out.kept.at(-1)?.id).toBe("l59");
    expect(out.kept.length + out.dropped).toBe(60);
  });

  it("knows what a campaign's DM said when its own words were kept", () => {
    expect(saidTo(record([ev("dm.sent", 1, { text: "Here is the guide" }), ev("reply.sent", 2, { text: "Told you" })]))).toEqual(["Told you", "Here is the guide"]);
  });
});

describe("a joke worn out (wornWord)", () => {
  const said = ["Sorry to ruin a perfectly good scepticism", "Your sceptic licence is looking shaky"];
  it("is the third time we lean on a word, unless they bring it up themselves", () => {
    expect(wornWord("Rough day for your inner sceptic", said, "landed my first gig")).toBe("sceptic");
    expect(wornWord("Rough day for your inner sceptic", said, "the sceptic is back")).toBeNull();
    expect(wornWord("Rough day for your inner sceptic", said.slice(1), "landed my first gig")).toBeNull();
  });
});

describe("the write door, for what people share in passing", () => {
  const base = { workspaceId: "w", instagramAccountId: "acc", personId: "p", actorChain: modelChain("acc"), chainOfRead: [{ kind: "public-comment", ref: "x" }], evidenceRefs: [] };
  it("lets a joke fade after a season and takes the stricter reading of a subject", () => {
    const joke = admit({ ...base, kind: "running_joke", statement: "Their cat reviews every post" }, at(1));
    expect(joke).toMatchObject({ ok: true, row: { sensitivity: "ordinary" } });
    expect(joke.ok && Math.round((joke.row.expiresAt!.getTime() - at(1).getTime()) / 86400_000)).toBe(90);
    // The words are in a language the patterns do not read; the model's label counts.
    expect(admit({ ...base, kind: "fact", statement: "Abuela ingresada esta semana", sensitivity: "health" })).toMatchObject({ row: { sensitivity: "health" } });
    // A label can never lower what the door reads itself.
    expect(admit({ ...base, kind: "fact", statement: "Has two kids", sensitivity: "ordinary" })).toMatchObject({ row: { sensitivity: "family" } });
  });
  it("does not take a song for a son, a date for a phone number, or a trade for a family", () => {
    expect(sensitivityOf("Landed a first gig, reported 2026-12-22")).toBe("ordinary");
    expect(sensitivityOf("Call 0044 7700 900 123")).toBe("identifier");
    expect(sensitivityOf("Illustrates children's books")).toBe("ordinary");
    expect(sensitivityOf("The children are back")).toBe("family");
    expect(sensitivityOf("that song in the illustration")).toBe("ordinary");
    expect(sensitivityOf("my sons love it")).toBe("family");
  });
  it("a fact said again in other words adds nothing, and a settled one is closed, not erased", async () => {
    db.memoryRow.findMany.mockResolvedValueOnce([{ id: "old", hold: "none", statement: "Runs a small bakery in Hull" }]).mockResolvedValueOnce([{ id: "asked" }]);
    await remember({ workspaceId: "w", instagramAccountId: "acc", personId: "p" }, { channel: "public-comment", eventKey: null, text: "my small bakery in Hull" }, [{ kind: "fact", statement: "Runs a bakery, small, in Hull", quote: "my small bakery in Hull" }], ["old", "asked"]);
    expect(db.memoryRow.create).not.toHaveBeenCalled();
    expect(db.memoryRow.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: "w", id: { in: ["asked"] } }, data: expect.objectContaining({ closedBy: "settled", supersededById: "old" }) }));
  });
});

const dm = (message: Record<string, unknown>, fromUs = false) => ({ object: "instagram", entry: [{ id: "shop-ig", time: 1766480000, messaging: [{ sender: { id: fromUs ? "shop-ig" : "u1" }, recipient: { id: fromUs ? "u1" : "shop-ig" }, timestamp: 1766480000123, message: { mid: "m1", ...message } }] }] });

describe("what is recorded and never answered (parseTouchEvents)", () => {
  it("reads the owner's own DM, a shared reel, a photo and a message taken back", () => {
    expect(parseTouchEvents(dm({ text: "see you at six", is_echo: true }, true))).toEqual([{ instagramAccountId: "shop-ig", kind: "sent", id: "m1", text: "see you at six", personIgsid: "u1", at: 1766480000123 }]);
    expect(parseTouchEvents(dm({ is_echo: true, attachments: [{ type: "ig_reel", payload: { title: "Look at this" } }] }, true))[0]).toMatchObject({ kind: "sent", attachment: "ig_reel", text: "Look at this" });
    expect(parseTouchEvents(dm({ attachments: [{ type: "image", payload: {} }] }))[0]).toMatchObject({ kind: "received", attachment: "image" });
    expect(parseTouchEvents(dm({ is_deleted: true }))[0]).toMatchObject({ kind: "unsent", id: "m1" });
  });
  it("leaves what is answered to the answering path, so nothing is handled twice", () => {
    for (const payload of [dm({ text: "hello" }), dm({ attachments: [{ type: "story_mention", payload: {} }] })]) {
      expect(parseTouchEvents(payload)).toEqual([]);
      expect(parseMessageEvents(payload)).toHaveLength(1);
    }
    expect(parseMessageEvents(dm({ text: "see you", is_echo: true }, true))).toEqual([]);
  });
  it("reads the owner's reply under a comment, not their own new comment", () => {
    const own = (value: Record<string, unknown>) => ({ object: "instagram", entry: [{ id: "shop-ig", time: 1766480000, changes: [{ field: "comments", value: { id: "r1", text: "thank you", from: { id: "shop-ig" }, media: { id: "post" }, ...value } }] }] });
    expect(parseTouchEvents(own({ parent_id: "c1" }))).toEqual([{ instagramAccountId: "shop-ig", kind: "reply", id: "r1", text: "thank you", parentId: "c1", mediaId: "post", at: 1766480000000 }]);
    expect(parseTouchEvents(own({}))).toEqual([]);
  });
});

describe("onto the timeline (recordTouch)", () => {
  const sent: WebhookTouchEvent = { instagramAccountId: "shop-ig", kind: "sent", id: "m1", text: "see you at six", personIgsid: "u1", at: at(3).getTime() };
  it("a DM Slipnote did not send was typed by the owner", async () => {
    await recordTouch(sent);
    expect(m.recordEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "message.sent", key: "msg:m1", actor: "owner", igsid: "u1", data: expect.objectContaining({ text: "see you at six", by: "owner" }) }));
    m.wasOurSend.mockResolvedValue(true);
    await recordTouch(sent);
    expect(m.recordEvent).toHaveBeenLastCalledWith(expect.objectContaining({ actor: "system", data: expect.objectContaining({ by: "system" }) }));
  });
  it("the echo of a DM already on the timeline adds its words instead of a second line", async () => {
    db.journeyEvent.findMany.mockResolvedValue([{ id: "camp", type: "dm.sent", key: "dm:1:sent", data: { step: "first" } }]);
    await recordTouch(sent);
    expect(m.recordEvent).not.toHaveBeenCalled();
    expect(db.journeyEvent.update).toHaveBeenCalledWith({ where: { id: "camp" }, data: { data: { step: "first", message_id: "m1", text: "see you at six" } } });
  });
  it("a reply under a comment belongs to its writer, or to the person it names", async () => {
    db.journeyEvent.findUnique.mockResolvedValue({ personId: "p", data: { username: "mira.knits" } });
    const reply: WebhookTouchEvent = { instagramAccountId: "shop-ig", kind: "reply", id: "r1", text: "@mira.knits thank you", parentId: "c1", mediaId: "post", at: at(3).getTime() };
    await recordTouch(reply);
    expect(m.recordEvent).toHaveBeenLastCalledWith(expect.objectContaining({ type: "reply.sent", personId: "p", parentKey: "comment:c1", actor: "owner" }));
    await recordTouch({ ...reply, text: "@someone.else hello" });
    expect(m.recordEvent).toHaveBeenLastCalledWith(expect.objectContaining({ username: "someone.else" }));
    // Our own automatic reply comes back the same way and is not a second one.
    db.journeyEvent.findMany.mockResolvedValue([{ id: "auto", data: { text: "@mira.knits thank you" } }]);
    m.recordEvent.mockClear();
    await recordTouch(reply);
    expect(m.recordEvent).not.toHaveBeenCalled();
  });
  it("a message taken back loses its words, and so does what was remembered from it", async () => {
    db.journeyEvent.findUnique.mockResolvedValue({ id: "e9", data: { kind: "dm", text: "something private" } });
    await recordTouch({ ...sent, kind: "unsent", text: "" });
    expect(db.journeyEvent.update).toHaveBeenCalledWith({ where: { id: "e9" }, data: { data: { kind: "dm", unsent: true } } });
    expect(db.memoryRow.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ evidenceRefs: { has: "e9" } }), data: expect.objectContaining({ statement: "(forgotten)" }) }));
  });
});

describe("the story the owner reads (conversationOf)", () => {
  const e = (type: string, day: number, data: Record<string, unknown>) => ({ id: `s${++n}`, type, occurredAt: at(day), actor: "person", instagramAccountId: "acc", mediaPermalink: null, data });
  it("puts both sides in order, with why under our line, and shows a held reply under its comment", () => {
    const story = conversationOf({
      events: [
        e("message.sent", 3, { text: "see you at six", by: "owner" }),
        e("comment.received", 1, { comment_id: "c1", comment_text: "first" }),
        e("comment.matched", 1, { comment_id: "c1", dm_log_id: "log1" }),
        e("reply.sent", 1, { dm_log_id: "log1", text: "Again?" }),
        e("comment.received", 4, { comment_id: "c2", comment_text: "me again" }),
      ],
      replies: [
        { commentId: "c1", publicReply: "Again?", status: "SENT", note: null, evidence: { why: "They were first before.", memory: ["n1", "gone"], events: ["a", "b"], knowledge: [] } },
        { commentId: "c2", publicReply: "Welcome back", status: "PENDING_APPROVAL", note: null, evidence: null },
      ],
      memory: [{ id: "n1", statement: "Races to be first" }],
      accounts: { acc: "shop" },
    });
    expect(story.map((t) => [t.who, t.words])).toEqual([["them", "first"], ["us", "Again?"], ["us", "see you at six"], ["them", "me again"], ["us", "Welcome back"]]);
    expect(story[1].why).toEqual({ line: "They were first before.", remembered: ["Races to be first"], moments: 2, knowledge: [], note: null });
    expect(story[2].byHand).toBe(true);
    expect(story[4].waiting).toEqual({ status: "PENDING_APPROVAL", note: null });
  });
});
