import { describe, it, expect, vi } from "vitest";
import { decideSmartReply, type SmartInput, type SmartStore } from "@/lib/smart/decide";

function memoryStore(): SmartStore {
  const m = new Map<string, string>();
  return {
    get: async (k) => m.get(k) ?? null,
    set: async (k, v) => void m.set(k, v),
    incr: async (k) => {
      const n = Number(m.get(k) ?? 0) + 1;
      m.set(k, String(n));
      return n;
    },
  };
}

const input = (commentText: string, extra: Partial<SmartInput> = {}): SmartInput => ({
  commentText,
  keywords: ["guide"],
  igUserId: "ig_1",
  recentReplies: [],
  dailyLimit: 100,
  ...extra,
});

const answer = (o: object) => vi.fn(async () => JSON.stringify(o));

describe("smart reply decision", () => {
  it("sends the normal flow for the keyword alone, misspelled too, with no model call", async () => {
    const model = answer({});
    for (const text of ["GUIDE", "giude 🙏"]) {
      const d = await decideSmartReply(input(text), memoryStore(), model);
      expect(d).toMatchObject({ category: "keyword_only", sendResource: true, source: "rule" });
    }
    expect(model).not.toHaveBeenCalled();
  });

  it("ignores a two-word comment with no keyword, with no model call", async () => {
    const model = answer({});
    const d = await decideSmartReply(input("so cool"), memoryStore(), model);
    expect(d.ignore).toBe(true);
    expect(model).not.toHaveBeenCalled();
  });

  it("answers a short comment in the account-wide campaign (no keywords)", async () => {
    const model = answer({ category: "chat", publicReply: "Glad it landed, thank you!", dmOpener: null });
    const d = await decideSmartReply(input("New Opportunities!🙌", { keywords: [] }), memoryStore(), model);
    expect(model).toHaveBeenCalled();
    expect(d.ignore).toBe(false);
    expect(d.sendResource).toBe(false);
  });

  it("uses the model's reply for a keyword in a sentence and still sends the resource", async () => {
    const model = answer({
      category: "keyword_in_sentence",
      publicReply: "On its way to your DMs, enjoy it!",
      dmOpener: "Here you go, Sam.",
    });
    const d = await decideSmartReply(input("could I get the guide for my team?"), memoryStore(), model);
    expect(d).toMatchObject({
      sendResource: true,
      publicReply: "On its way to your DMs, enjoy it!",
      dmOpener: "Here you go, Sam.",
      source: "model",
    });
  });

  it("gives a keyword gamer a reply and the resource", async () => {
    const model = answer({ category: "gaming", publicReply: "Nice try, it's in your DMs anyway 😄", dmOpener: "Sneaky. Here it is." });
    const d = await decideSmartReply(input("I'm not going to type the magic word, just give it"), memoryStore(), model);
    expect(d).toMatchObject({ category: "gaming", sendResource: true, ignore: false });
  });

  it("never answers spam or abuse", async () => {
    for (const category of ["spam", "abusive"]) {
      const model = answer({ category, publicReply: "x", dmOpener: "y" });
      const d = await decideSmartReply(input("follow me for free followers guide now"), memoryStore(), model);
      expect(d).toMatchObject({ ignore: true, sendResource: false, publicReply: null });
    }
  });

  it("drops a reply with a link, or one that repeats a recent reply", async () => {
    const withLink = answer({ category: "question", publicReply: "See example.com", dmOpener: null });
    const linked = await decideSmartReply(input("how long does this take to read?"), memoryStore(), withLink);
    expect(linked.publicReply).not.toContain("example.com");
    expect(linked.note).toContain("has a link");
    const repeat = answer({ category: "question", publicReply: "Check your DMs!", dmOpener: null });
    const d = await decideSmartReply(
      input("is this for beginners or not really?", { recentReplies: ["check your DMs"] }),
      memoryStore(),
      repeat
    );
    expect(d.publicReply).not.toMatch(/check your dms/i);
    expect(d.note).toContain("repeats a reply");
  });

  it("falls back to the template flow when the model times out or the budget is spent", async () => {
    const slow = vi.fn(async () => {
      const e = new Error("aborted");
      e.name = "AbortError";
      throw e;
    });
    const d = await decideSmartReply(input("can you send the guide please"), memoryStore(), slow);
    expect(d).toMatchObject({ source: "fallback", sendResource: true, publicReply: null });

    const model = answer({ category: "question", publicReply: "Good question!", dmOpener: null });
    const noBudget = await decideSmartReply(input("what is in this thing exactly?", { dailyLimit: 0 }), memoryStore(), model);
    expect(noBudget).toMatchObject({ source: "fallback", ignore: true });
    expect(model).not.toHaveBeenCalled();
  });

  it("serves a repeated comment from the cache without reusing its words", async () => {
    const store = memoryStore();
    const model = answer({ category: "keyword_in_sentence", publicReply: "Sent, enjoy!", dmOpener: "Here it is." });
    await decideSmartReply(input("guide please my friend"), store, model);
    const second = await decideSmartReply(input("guide please my friend"), store, model);
    expect(model).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ source: "cache", sendResource: true, publicReply: null });
  });
});

/*
 * The cache key once kept only letters and digits and left the post out, so
 * every emoji-only comment shared one answer for a week, on every post.
 */
describe("what may share a cached answer", () => {
  const engagement = { keywords: [] as string[], mediaId: "post_1" };
  const chat = (publicReply: string) => answer({ category: "chat", publicReply, dmOpener: null });

  it("reads each emoji-only comment on its own: a heart is not a crying or an angry face", async () => {
    const store = memoryStore();
    const model = chat("Right back at you.");
    for (const text of ["❤️", "😭", "😡"]) await decideSmartReply(input(text, engagement), store, model);
    expect(model).toHaveBeenCalledTimes(3);
  });

  it("does not let an insult made of emoji drop the hearts after it", async () => {
    const store = memoryStore();
    await decideSmartReply(input("🖕", engagement), store, answer({ category: "abusive", publicReply: null, dmOpener: null }));
    const heart = await decideSmartReply(input("❤️", engagement), store, chat("Right back at you."));
    expect(heart).toMatchObject({ category: "chat", ignore: false, publicReply: "Right back at you." });
  });

  it("reads the same words again on another post", async () => {
    const store = memoryStore();
    const model = answer({ category: "keyword_in_sentence", publicReply: "Sent, enjoy!", dmOpener: "Here it is." });
    await decideSmartReply(input("guide please my friend", { mediaId: "post_1" }), store, model);
    await decideSmartReply(input("guide please my friend", { mediaId: "post_2" }), store, model);
    expect(model).toHaveBeenCalledTimes(2);
  });

  it("answers the second person who leaves the same heart, instead of going quiet", async () => {
    const store = memoryStore();
    await decideSmartReply(input("❤️", engagement), store, chat("Right back at you."));
    const second = await decideSmartReply(input("❤️", engagement), store, chat("That means a lot."));
    expect(second).toMatchObject({ ignore: false, publicReply: "That means a lot." });
  });

  it("never says something is in their DMs when nothing goes out", async () => {
    for (const line of ["Just sent it to your DMs, enjoy.", "Check your DMs!", "Sent! It should be waiting for you."]) {
      const d = await decideSmartReply(input("where do i get the printable", engagement), memoryStore(), answer({ category: "keyword_in_sentence", publicReply: line, dmOpener: null }));
      expect(d).toMatchObject({ sendResource: false, source: "fallback", ignore: false });
      expect(d.publicReply).not.toBe(line);
      expect(d.note).toContain("claims a DM");
    }
    const invited = await decideSmartReply(input("how much is it", engagement), memoryStore(), answer({ category: "question", publicReply: "Send us a DM and we'll help.", dmOpener: null }));
    expect(invited.publicReply).toBe("Send us a DM and we'll help.");
    const goes = await decideSmartReply(input("can I get the guide please"), memoryStore(), answer({ category: "keyword_in_sentence", publicReply: "It's in your DMs.", dmOpener: null }));
    expect(goes).toMatchObject({ sendResource: true, publicReply: "It's in your DMs." });
  });

  it("may point at the bio only for someone who asks where to find it", async () => {
    const say = answer({ category: "question", publicReply: "It's free through the link in bio.", dmOpener: null });
    expect((await decideSmartReply(input("where do i get the printable", engagement), memoryStore(), say)).publicReply).toContain("link in bio");
    expect((await decideSmartReply(input("so cute", engagement), memoryStore(), say)).publicReply).not.toContain("link in bio");
  });
});

/*
 * Owner, 22 Dec 2026: "I have had comments on my reels and they weren't replied
 * back to." The model had written a good reply to each; one emoji too many had
 * thrown it away, with no reason kept and no second try. The wording below is
 * the kind that was lost, invented.
 */
const GENUINE = [
  "Yippeeeee", "I was the first to like it. Your niece Zoya", "Told you, your niece was first again",
  "❤️", "🔥🔥🔥", "👏👏🙌", "😂", "😭😭", "😡", "nice", "Wow", "Mashallah", "so proud of you beta", "uncle this is so good",
  "bhai kamaal kar diya", "Qué bueno, me encanta", "ما شاء الله", "first!", "this is literally me every monday", "my cat could do this",
  "is this your real desk?", "how long did it take you to make this?", "does it work on android", "I don't like the music tbh", "bro what", "Zoya was here", "@sam_makes look at this", "…",
];
const ENGAGEMENT = { keywords: [] as string[], mediaId: "post_1", brandVoice: "Short and casual.", accountName: "Sam | Software" };

describe("every genuine comment gets an answer", () => {
  /** What the model may do wrong, over and over: each of these ended in silence before. */
  const WRONG: Record<string, string | null> = {
    "an emoji too many": "That made my day 😄🎉🎉",
    "a link": "It's all on example.com",
    "a guess at who they are": "Thank you sis, you are the best",
    "a sales line": "Download it and subscribe",
    "a DM that nobody sent": "Check your DMs!",
    "the product's name": "The Sam app says thanks",
    "nothing at all": null,
    "far too many words": "word ".repeat(40),
  };
  for (const [wrong, publicReply] of Object.entries(WRONG)) {
    it(`when the model keeps writing ${wrong}`, async () => {
      for (const text of GENUINE) {
        const model = answer({ category: /\?|^how|^does/.test(text) ? "question" : "chat", publicReply, dmOpener: null });
        const d = await decideSmartReply(input(text, { ...ENGAGEMENT, recentReplies: ["Glad you like it 😄", "Thanks 🙏"] }), memoryStore(), model);
        expect(d, text).toMatchObject({ ignore: false, sendResource: false });
        expect(d.publicReply, text).toBeTruthy();
        expect(d.publicReply, text).not.toMatch(/example\.com|sis\b|subscribe|DMs!|Sam app/);
      }
    });
  }

  it("asks again with the reason, and posts the second try", async () => {
    const prompts: string[] = [];
    const model = vi.fn(async ({ system }: { system: string }) => {
      prompts.push(system);
      return JSON.stringify({ category: "chat", publicReply: prompts.length === 1 ? "Thank you sis!" : "Two in a row, impressive.", dmOpener: null });
    });
    const d = await decideSmartReply(input("Zoya was here first again", ENGAGEMENT), memoryStore(), model);
    expect(d).toMatchObject({ publicReply: "Two in a row, impressive.", source: "model", ignore: false });
    expect(d.note).toContain("guesses gender or family role");
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Thank you sis!");
    expect(prompts[1]).toContain("was not posted");
  });

  it("takes an emoji out instead of asking again, and keeps it for someone cheering", async () => {
    const used = { ...ENGAGEMENT, recentReplies: ["Glad you like it 😄"] };
    const model = answer({ category: "chat", publicReply: "Winning streak continues 😄", dmOpener: null });
    const plain = await decideSmartReply(input("Told you, your niece was first again", used), memoryStore(), model);
    expect(plain.publicReply).toBe("Winning streak continues");
    const mid = await decideSmartReply(input("told you", used), memoryStore(), answer({ category: "chat", publicReply: "Hi Zoya 👋🏽 It's on record now", dmOpener: null }));
    expect(mid.publicReply).toBe("Hi Zoya. It's on record now");
    const cheer = await decideSmartReply(input("Yippeeeee", used), memoryStore(), model);
    expect(cheer.publicReply).toBe("Winning streak continues 😄");
    expect(model).toHaveBeenCalledTimes(2);
  });

  it("reads an answer it could not parse once more, and leaves a model that is down to the queue", async () => {
    let n = 0;
    const flaky = vi.fn(async () => (n++ === 0 ? "sorry, here you go" : JSON.stringify({ category: "chat", publicReply: "Glad you came by.", dmOpener: null })));
    expect(await decideSmartReply(input("nice", ENGAGEMENT), memoryStore(), flaky)).toMatchObject({ publicReply: "Glad you came by." });
    const down = vi.fn(async () => { throw new Error("Gemini 503"); });
    expect(await decideSmartReply(input("nice", ENGAGEMENT), memoryStore(), down)).toMatchObject({ ignore: true, source: "fallback", note: "model unavailable: Gemini 503" });
    expect(down).toHaveBeenCalledTimes(1);
  });

  it("spam and abuse stay silent, and are asked about once", async () => {
    for (const category of ["spam", "abusive"]) {
      const model = answer({ category, publicReply: null, dmOpener: null });
      expect(await decideSmartReply(input("Forward this post to @big.magazine", ENGAGEMENT), memoryStore(), model)).toMatchObject({ ignore: true, publicReply: null, category });
      expect(model).toHaveBeenCalledTimes(1);
    }
  });

  it("stays out only when the thread shows them talking to someone else", async () => {
    const model = answer({ category: "chat", publicReply: null, dmOpener: null });
    const thread = [{ from: "mia", text: "is this the one you meant?" }];
    expect(await decideSmartReply(input("yes that one", { ...ENGAGEMENT, commenterName: "leo", thread }), memoryStore(), model)).toMatchObject({ ignore: true, note: "they are talking to someone else in the thread" });
    const withUs = [{ from: "us", text: "Glad you like it" }, { from: "leo", text: "love it" }];
    expect((await decideSmartReply(input("really do", { ...ENGAGEMENT, commenterName: "leo", thread: withUs }), memoryStore(), model)).publicReply).toBeTruthy();
  });

  it("does not say the same safe line to everyone", async () => {
    const said: string[] = [];
    for (let i = 0; i < 4; i++) {
      const d = await decideSmartReply(input("nice", { ...ENGAGEMENT, recentReplies: [...said].reverse() }), memoryStore(), answer({ category: "chat", publicReply: null, dmOpener: null }));
      said.push(d.publicReply as string);
    }
    expect(new Set(said).size).toBe(4);
  });

  it("one reading covers the other campaigns: asking for one of them names it", async () => {
    const offers = [{ id: "c_sheet", keywords: ["SHEET"], description: "the chore sheet" }, { id: "c_guide", keywords: ["GUIDE"], description: "the setup guide" }];
    const model = answer({ category: "keyword_in_sentence", publicReply: "It's in your DMs.", dmOpener: "Here it is.", offer: 2 });
    const d = await decideSmartReply(input("can you send me that setup thing", { ...ENGAGEMENT, offers }), memoryStore(), model);
    expect(d).toMatchObject({ offerId: "c_guide", sendResource: true, publicReply: "It's in your DMs.", dmOpener: "Here it is." });
    const chat = await decideSmartReply(input("lovely", { ...ENGAGEMENT, offers }), memoryStore(), answer({ category: "chat", publicReply: "Thank you!", dmOpener: null, offer: 1 }));
    expect(chat).toMatchObject({ offerId: null, sendResource: false });
  });

  it("never tells the same person the same thing twice, and answers from what the account knows", async () => {
    const calls: string[] = [];
    const lines = ["Told you the cat runs this place", "The boss has spoken, then"];
    const call = (async (o: { system: string }) => {
      calls.push(o.system);
      return JSON.stringify({ category: "chat", publicReply: lines[calls.length - 1], dmOpener: null, offer: null, facts: [{ kind: "running_joke", statement: "Their cat runs the account", quote: "the cat says hi", sensitivity: "ordinary" }, { kind: "work", statement: "Runs a cat hotel", quote: "the cat says hi" }, { kind: "nonsense" }], settled: [1, "x"], why: "They brought the cat back." });
    }) as never;
    const out = await decideSmartReply(input("the cat says hi", { keywords: [], personBrief: "- m1 [fact] Has a cat", said: ["I told you, the cat runs this place!"], knows: [{ title: "Setup", body: "Works in any phone browser" }] }), memoryStore(), call);
    expect(out.publicReply).toBe("The boss has spoken, then");
    expect(calls[0]).toContain("Works in any phone browser");
    expect(calls[0]).toContain("- m1 [fact] Has a cat");
    expect(calls[1]).toContain("this same person was already told that");
    // A label the model made up is still a fact; a malformed one is dropped, and the reply beside it stands.
    expect(out.learned).toEqual({ facts: [{ kind: "running_joke", statement: "Their cat runs the account", quote: "the cat says hi", sensitivity: "ordinary" }, { kind: "fact", statement: "Runs a cat hotel", quote: "the cat says hi" }], settled: [1], why: "They brought the cat back." });
  });
});
