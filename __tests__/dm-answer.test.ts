import { describe, it, expect, vi, afterEach } from "vitest";
import { decideDm, HANDOFF_REPLY, isSensitive, WITH_OWNER_REPLIES, withOwnerProblem, pickSections, postSections, ruleEscalation, splitDocs, STALL } from "../lib/smart/dm-answer";
import { assemble, type PersonRecord } from "../lib/person/context";

const DOCS = `# The Margin
intro text that is long enough to count as a section of the docs here.
## Shopping lists
Shared shopping lists sync across the household. Tick items off from any phone. See https://themarginapp.com/docs/shopping
## Chores
Chores can rotate between family members weekly. See https://themarginapp.com/docs/chores`;

afterEach(() => vi.unstubAllGlobals());

const at = (iso: string) => new Date(`2026-12-12T${iso}:00Z`);
/** The real test chat of 12 Dec, as the record holds it: a Start comment, the guide DM, the reveal, three opens. */
function startGuideRecord(knowledge: PersonRecord["knowledge"] = []): PersonRecord {
  return {
    workspaceId: "w1",
    instagramAccountId: "acc1",
    personId: "p1",
    igsid: "u1",
    username: "someone",
    events: [
      { id: "e1", type: "comment.received", occurredAt: at("19:11"), actor: "person", automationId: null, keyword: null, mediaPermalink: "https://www.instagram.com/reel/X/", data: { comment_text: "Start" } },
      { id: "e2", type: "dm.sent", occurredAt: at("19:11"), actor: "system", automationId: "pb_start", keyword: "START", mediaPermalink: null, data: { step: "first" } },
      { id: "e3", type: "button.tapped", occurredAt: at("19:12"), actor: "person", automationId: "pb_start", keyword: "START", mediaPermalink: null, data: { button: "reveal" } },
      { id: "e4", type: "link.clicked", occurredAt: at("19:12"), actor: "person", automationId: "pb_start", keyword: "START", mediaPermalink: null, data: { destination_url: "https://example.com/start?utm_source=instagram" } },
      { id: "e5", type: "link.clicked", occurredAt: at("19:14"), actor: "person", automationId: "pb_start", keyword: "START", mediaPermalink: null, data: { destination_url: "https://example.com/start?utm_source=instagram" } },
      { id: "e6", type: "message.received", occurredAt: at("21:24"), actor: "person", automationId: null, keyword: null, mediaPermalink: null, data: { text: "I'm stuck" } },
    ],
    notes: [],
    knowledge,
    campaigns: [{ id: "pb_start", name: "START", dmMessage: "The first one is unlocked: Director Lite. Open the page and copy the prompt.", openingDmEnabled: false, openingDmMessage: null, followUpMessage: null }],
    openEscalations: [],
  };
}

describe("DM answers", () => {
  const says = (o: object) => vi.fn(async () => JSON.stringify(o));

  it("answers an ordinary message whatever words are in it: a flatmate's rent, an interview, a partner", async () => {
    for (const text of ["my flatmate hasn't paid rent, can I track who owes what?", "I have an interview on Monday, wish me luck", "my partner loves this", "they charge me a fortune at that cafe, it's ridiculous"]) {
      expect(isSensitive(text)).toBe(true);
      const out = await decideDm({ text, brand: "Any brand", recent: [] }, says({ category: "chat", reply: "Rent is the worst group project.", needsOwner: false }));
      expect(out).toMatchObject({ category: "chat", reply: "Rent is the worst group project.", escalate: null });
    }
  });

  it("tells someone with a real request that it is with the owner, and asks the owner at once", async () => {
    for (const text of ["I was charged twice, I want a refund", "we'd like to hire you for a role here", "I'm a reporter writing about this", "can I resell it to my clients?"]) {
      const out = await decideDm({ text, brand: "Any brand", recent: [] }, says({ category: "question", reply: "Thanks for asking first. That one is with the owner now.", needsOwner: true, reason: "sensitive", ownerQuestion: "What do you want to do?", draft: null }));
      expect(out).toMatchObject({ category: "sensitive", reply: "Thanks for asking first. That one is with the owner now.", escalate: { reason: "sensitive", ownerQuestion: "What do you want to do?", draft: null } });
    }
  });

  it("keeps a promise or a time out of that line: one more try, then the plain one", async () => {
    for (const line of ["The owner will refund you.", "It's with the owner, expect an answer tomorrow.", "Sure, go ahead and resell it."]) expect(withOwnerProblem(line)).not.toBeNull();
    expect(withOwnerProblem(WITH_OWNER_REPLIES.brand[0])).toBeNull();
    const call = says({ category: "question", reply: "The owner will refund you tomorrow.", needsOwner: true, reason: "sensitive" });
    const out = await decideDm({ text: "refund me", brand: "Any brand", recent: [] }, call);
    expect(call).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ reply: WITH_OWNER_REPLIES.brand[0], escalate: { reason: "sensitive" } });
  });

  it("follows the account's own setting, and still tells the owner when no model can be reached", async () => {
    const sensitive = says({ category: "question", reply: "That is with the owner now.", needsOwner: true, reason: "sensitive" });
    const input = { text: "please delete my account", brand: "Any brand", recent: [] };
    expect(await decideDm({ ...input, style: "hold" }, sensitive)).toMatchObject({ reply: null, escalate: { reason: "sensitive" } });
    expect((await decideDm({ ...input, style: "handoff" }, sensitive))?.reply).toBe(HANDOFF_REPLY);
    const down = vi.fn(async () => { throw new Error("no model"); });
    expect(await decideDm(input, down)).toMatchObject({ category: "sensitive", reply: WITH_OWNER_REPLIES.brand[0], escalate: { reason: "sensitive" } });
    await expect(decideDm({ ...input, text: "how do shopping lists work" }, down)).rejects.toThrow("no model");
  });

  it("finds the docs section that matches the question", () => {
    const sections = splitDocs(DOCS, "https://themarginapp.com/docs");
    expect(pickSections(sections, "can chores rotate between the kids?")[0].url).toBe("https://themarginapp.com/docs/chores");
  });

  it("answers from the docs, keeps only docs links, and never claims to be human", async () => {
    const answer = vi.fn(async () =>
      JSON.stringify({ category: "question", reply: "Yes, chores can rotate weekly. https://evil.test", docsUrl: "https://themarginapp.com/docs/chores", needsOwner: false })
    );
    const out = await decideDm({ text: "Can chores rotate weekly?", brand: "The Margin", knowledge: { chunks: splitDocs(DOCS, "https://themarginapp.com/docs"), pages: [] }, recent: [] }, answer);
    expect(out).toMatchObject({ reply: "Yes, chores can rotate weekly. https://themarginapp.com/docs/chores", escalate: null });
    const human = vi.fn(async () => JSON.stringify({ category: "chat", reply: "I'm a real person, promise.", needsOwner: false }));
    expect((await decideDm({ text: "are you a bot", brand: "The Margin", recent: [] }, human))?.reply).toBeNull();
    const spam = vi.fn(async () => JSON.stringify({ category: "spam", reply: "Buy followers", needsOwner: false }));
    expect(await decideDm({ text: "cheap followers here", brand: "The Margin", recent: [] }, spam)).toMatchObject({ category: "spam", reply: null, escalate: null });
  });

  it("answers from the account's own posts, linking the post, with no docs at all", async () => {
    const posts = postSections([
      { caption: "My carry-on packing list: 3 shirts, 1 jacket, the cube system. Full list in the guide.", permalink: "https://www.instagram.com/p/AAA111/", timestamp: "2026-12-01T10:00:00+0000" },
      { caption: "short", permalink: "https://www.instagram.com/p/BBB/", timestamp: "2026-12-02T10:00:00+0000" },
      { caption: "No link on this one, but a long enough caption to count here.", permalink: null },
    ]);
    expect(posts).toHaveLength(1);
    expect(posts[0].title).toBe("Your post of 2026-12-01");
    const call = vi.fn(async (req: { system: string }) => {
      expect(req.system).toContain("packing list");
      expect(req.system).toContain("Coach Ana");
      return JSON.stringify({ category: "question", reply: "Three shirts and one jacket.", docsUrl: "https://www.instagram.com/p/AAA111/", needsOwner: false });
    });
    const out = await decideDm({ text: "how many shirts do you pack in the carry-on?", brand: "Coach Ana", recent: [], knowledge: { chunks: posts, pages: [] } }, call as never);
    expect(out?.reply).toBe("Three shirts and one jacket. https://www.instagram.com/p/AAA111/");
  });
});

describe("no stall lines: the person is never told someone will check", () => {
  it("catches the lines the Director ruled out, and leaves a real answer alone", () => {
    expect(STALL.test("I'll get someone to check and come back to you.")).toBe(true);
    expect(STALL.test("Thanks, I'm getting a person on this.")).toBe(true);
    expect(STALL.test("Let me check and get back to you")).toBe(true);
    expect(STALL.test("Someone will look into it soon")).toBe(true);
    expect(STALL.test("Ah, Director Lite. What did you ask it, and what came back?")).toBe(false);
  });

  it("never sends a stall line the model writes, and still escalates", async () => {
    const call = vi.fn(async () =>
      JSON.stringify({ category: "question", reply: "I'll get someone to check and come back to you.", needsOwner: true, reason: "unknown_answer", ownerQuestion: "What is the refund window?", draft: "It's 14 days." })
    );
    const out = await decideDm({ text: "what's your return window on the course?", brand: "Any brand", recent: [] }, call);
    expect(out).toMatchObject({ reply: null, refused: "promises a person", escalate: { reason: "unknown_answer", ownerQuestion: "What is the refund window?", draft: "It's 14 days." } });
  });
});

describe("the person record shapes the answer", () => {
  it("the model sees what we sent them and what they did, in the account's voice", async () => {
    const context = assemble(startGuideRecord(), "I'm not getting good results from director lite");
    expect(context.timeline).toContain("Director Lite");
    expect(context.timeline).toContain("opened https://example.com/start (2 times)");
    expect(context.facts).toMatchObject({ gotCampaignDm: true, clickedLink: true, lastCampaign: "START" });
    const call = vi.fn(async (req: { system: string }) => {
      expect(req.system).toContain("I'm Coach Ana and I joke a lot");
      expect(req.system).toContain("Director Lite");
      expect(req.system).not.toMatch(/margin/i);
      return JSON.stringify({ category: "feedback", reply: "Ah, Director Lite. What did you ask it, and what came back?", needsOwner: false, facts: [{ kind: "state", statement: "Not getting good results from Director Lite", quote: "not getting good results from director lite" }] });
    });
    const out = await decideDm(
      { text: "I'm not getting good results from director lite", brand: "Coach Ana", brandVoice: "I'm Coach Ana and I joke a lot.", recent: [], context },
      call as never
    );
    // Stuck after the guide: the owner is told by rule, and the person still gets a real, specific line.
    expect(out).toMatchObject({ reply: "Ah, Director Lite. What did you ask it, and what came back?", escalate: { reason: "stuck" } });
    expect(out?.facts?.[0]).toMatchObject({ kind: "state" });
  });

  it("holds the reply for the owner when the account says hold", async () => {
    const context = assemble(startGuideRecord(), "I'm stuck");
    const call = vi.fn(async () => JSON.stringify({ category: "feedback", reply: "What were you trying to do?", needsOwner: false, draft: "Which step stopped you?" }));
    const out = await decideDm({ text: "I'm stuck", brand: "Any", recent: [], context, style: "hold" }, call);
    expect(out).toMatchObject({ reply: null, escalate: { reason: "stuck", draft: "Which step stopped you?" } });
  });

  it("answers from the owner's earlier answer next time, without asking the owner again", async () => {
    const record = startGuideRecord([
      { id: "m1", personId: null, layer: "knowledge", kind: "owner_answer", statement: "Paste your niche into the first line, then ask for three ideas.", question: "I'm not getting good results from director lite", tier: "B", recordedAt: at("22:00"), expiresAt: null, quoteRef: null },
    ]);
    const context = assemble(record, "director lite is not giving me good results");
    expect(context.learned).toMatchObject({ id: "m1" });
    expect(context.learned!.overlap).toBeGreaterThanOrEqual(0.6);
    expect(context.rulings).toContain("Paste your niche");
    const call = vi.fn(async () => JSON.stringify({ category: "feedback", reply: "Paste your niche into the first line, then ask it for three ideas.", needsOwner: true, reason: "stuck" }));
    const out = await decideDm({ text: "director lite is not giving me good results", brand: "Any", recent: [], context }, call);
    expect(out).toMatchObject({ escalate: null, learnedFrom: "m1" });
    expect(out?.reply).toContain("Paste your niche");
  });

  it("sends deals and complaints to the owner by rule, whatever the model says", () => {
    expect(ruleEscalation("how much would you charge to build this for my business", null, 0)).toBe("deal");
    expect(ruleEscalation("honestly a waste of time", null, 0)).toBe("complaint");
    expect(ruleEscalation("I'm stuck", { gotCampaignDm: false, clickedLink: false, lastCampaign: null, inboundCount: 1 }, 0)).toBeNull();
    expect(ruleEscalation("I'm stuck", { gotCampaignDm: true, clickedLink: false, lastCampaign: "START", inboundCount: 1 }, 0)).toBe("stuck");
  });
});
