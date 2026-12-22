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
    expect((await decideSmartReply(input("how long does this take to read?"), memoryStore(), withLink)).publicReply).toBeNull();
    const repeat = answer({ category: "question", publicReply: "Check your DMs!", dmOpener: null });
    const d = await decideSmartReply(
      input("is this for beginners or not really?", { recentReplies: ["check your DMs"] }),
      memoryStore(),
      repeat
    );
    expect(d.publicReply).toBeNull();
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
      expect(d).toMatchObject({ sendResource: false, publicReply: null });
    }
    const invited = await decideSmartReply(input("how much is it", engagement), memoryStore(), answer({ category: "question", publicReply: "Send us a DM and we'll help.", dmOpener: null }));
    expect(invited.publicReply).toBe("Send us a DM and we'll help.");
    const goes = await decideSmartReply(input("can I get the guide please"), memoryStore(), answer({ category: "keyword_in_sentence", publicReply: "It's in your DMs.", dmOpener: null }));
    expect(goes).toMatchObject({ sendResource: true, publicReply: "It's in your DMs." });
  });

  it("may point at the bio only for someone who asks where to find it", async () => {
    const say = answer({ category: "question", publicReply: "It's free through the link in bio.", dmOpener: null });
    expect((await decideSmartReply(input("where do i get the printable", engagement), memoryStore(), say)).publicReply).toContain("link in bio");
    expect((await decideSmartReply(input("so cute", engagement), memoryStore(), say)).publicReply).toBeNull();
  });
});
