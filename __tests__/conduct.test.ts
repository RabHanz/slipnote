import { describe, expect, it, vi } from "vitest";
import { offersOf } from "@/lib/knowledge/brain";
import { commits, conductProblem, invitesToDm, wordsIn } from "@/lib/smart/conduct";
import { decideSmartReply, type SmartInput } from "@/lib/smart/decide";
import { decideDm, WITH_OWNER_REPLIES, type DmInput } from "@/lib/smart/dm-answer";
import { safeLine } from "@/lib/smart/safe-line";
import { toneProblem, voiceChecks } from "@/lib/smart/voice";

/** The model's answers in order; the last one repeats. */
const says = (...answers: object[]) => {
  let i = 0;
  return vi.fn(async (_: { system: string; user: string }) => JSON.stringify(answers[Math.min(i++, answers.length - 1)]));
};
const store = () => {
  const m = new Map<string, string>();
  return { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: string) => void m.set(k, v), incr: async () => 1 };
};
const comment = (commentText: string, extra: Partial<SmartInput> = {}): SmartInput => ({ commentText, keywords: [], igUserId: "ig", recentReplies: [], dailyLimit: 100, ...extra });
const dm = (text: string, extra: Partial<DmInput> = {}): DmInput => ({ text, brand: "Any brand", recent: [], ...extra });
const PERSON_VOICE = "I'm Sam. I build shelves and I answer like I type.";

describe("replies in the writer's language", () => {
  const spanish = { category: "chat", publicReply: "¡He visto cosas peores! Son buenos zapatos", messageEnglish: "my shoes, look", replyEnglish: "I've seen worse! They're good shoes" };

  it("posts a reply in another language, read by the word rules through its English copy", async () => {
    // "he" and "son" are plain Spanish words, not a guess at somebody's gender or family.
    expect(toneProblem(spanish.publicReply, [], "mira mis zapatos")).toBe("guesses gender or family role");
    const model = says(spanish);
    expect(await decideSmartReply(comment("mira mis zapatos"), store(), model)).toMatchObject({ publicReply: spanish.publicReply, source: "model" });
    expect(model.mock.calls[0][0].system).toContain("Spanish gets Spanish");
  });

  it("holds every language to the same rules", async () => {
    const plug = { category: "chat", publicReply: "¡Compra ya, hay descuento!", messageEnglish: "nice", replyEnglish: "Buy now, there's a discount!" };
    const out = await decideSmartReply(comment("qué bonito"), store(), says(plug, { ...spanish, publicReply: "Gracias, de verdad", replyEnglish: "Thanks, truly" }));
    expect(out).toMatchObject({ publicReply: "Gracias, de verdad" });
    expect(out.note).toContain("sales line");
    // A script the rules cannot read goes nowhere without its copy.
    expect(conductProblem("شكرا جزيلا", [], null)).toBe("has no English copy");
    expect(conductProblem("شكرا جزيلا", [], "Thank you so much")).toBeNull();
    expect(wordsIn("これはとても長い文章ですから短くしてください")).toBeGreaterThan(5);
    const late = { category: "question", needsOwner: true, reason: "sensitive", messageEnglish: "refund me", reply: "La dueña lo verá mañana.", replyEnglish: "The owner will see it tomorrow." };
    expect((await decideDm(dm("devuélveme el dinero"), says(late)))?.reply).toBe(WITH_OWNER_REPLIES.brand[0]);
  });

  it("looks a question up again by its English copy", async () => {
    const chunks = [{ title: "Lists", body: "Two people can edit the same shopping list at the same time.", url: "https://x.test/docs/lists" }];
    const model = says({ category: "question", needsOwner: true, reason: "unknown_answer", reply: null, messageEnglish: "can two people edit the same shopping list?" }, { category: "question", needsOwner: false, reply: "Sí, los dos a la vez.", replyEnglish: "Yes, both at once.", messageEnglish: "can two people edit the same shopping list?" });
    const out = await decideDm(dm("¿podemos editar la lista entre dos?", { knowledge: { chunks, pages: [] } }), model);
    expect(model.mock.calls[1][0].system).toContain("Two people can edit");
    expect(out).toMatchObject({ reply: "Sí, los dos a la vez.", escalate: null });
  });
});

describe("what a reply never does", () => {
  it("never accepts a match for the owner, jokes instead, and the owner is told", async () => {
    for (const yes of ["Rematch is on 😄", "Ha, it's on.", "I'm in!", "See you there", "Deal. Friday it is.", "Sure, I'll be there"]) expect(commits(yes)).toBe(true);
    for (const fine of ["Three nil? I'm still limping", "It's on the fridge", "I'm in the middle of a build", "Deal with it one box at a time"]) expect(commits(fine)).toBe(false);
    const model = says({ category: "chat", publicReply: "Rematch is on", ownerAsk: "Wants a football rematch" }, { category: "chat", publicReply: "My knees read that and left the room", ownerAsk: "Wants a football rematch" });
    const out = await decideSmartReply(comment("rematch or are you hiding behind your laptop"), store(), model);
    expect(out).toMatchObject({ publicReply: "My knees read that and left the room", ownerAsk: "Wants a football rematch" });
    const inDm = await decideDm(dm("football on friday?"), says({ category: "chat", reply: "My boots are already nervous 😄", needsOwner: true, reason: "commitment", ownerQuestion: "Football on Friday?" }));
    expect(inDm).toMatchObject({ reply: "My boots are already nervous 😄", escalate: { reason: "commitment", ownerQuestion: "Football on Friday?" } });
  });

  it("asks one person a question once, answered or not", async () => {
    const said = ["The captions one runs on a computer. Which tool are you after?"];
    expect(conductProblem("Good point. Which tool are you after, then?", said)).toBe("asks them the same question again");
    const model = says({ category: "question", reply: "Nice. So which tool are you after?", needsOwner: false }, { category: "question", reply: "The browser ones run on a phone.", needsOwner: false });
    const out = await decideDm(dm("does it work on my phone", { recent: said }), model);
    expect(model.mock.calls[0][0].system).toContain("- Which tool are you after?");
    expect(out?.reply).toBe("The browser ones run on a phone.");
  });

  it("invites one person to DM once", async () => {
    const said = ["Which phone is it? DM me and we'll sort it."];
    expect(invitesToDm("Check your DMs")).toBe(false);
    expect(conductProblem("Send me a DM about it", said)).toBe("invites them to DM again");
    expect(conductProblem("Send me a DM about it", ["Thank you"])).toBeNull();
    const out = await decideSmartReply(comment("so does it work or not", { said }), store(), says({ category: "question", publicReply: "DM me and I'll tell you" }, { category: "question", publicReply: "Only with a computer next to it" }));
    expect(out.publicReply).toBe("Only with a computer next to it");
    expect(invitesToDm(safeLine("does it work?", "question", said))).toBe(false);
  });

  it("hands the thing over in the chat instead of sending them off to comment a word", async () => {
    const row = { smartResourceDescription: null, dmMessage: "Five tools, each with its setup." };
    const offers = offersOf([{ id: "near", keywords: ["TOOLS", "nice tool"], ...row }, { id: "old", keywords: ["LIST"], ...row }, { id: "tools", keywords: ["TOOLS"], ...row }]);
    expect(offers.map((o) => o.id).sort()).toEqual(["old", "tools"]);
    const ask = { category: "question", needsOwner: false };
    const model = says({ ...ask, reply: "Yes, comment TOOLS and it's yours." }, { ...ask, reply: "Yes, and here it is.", offer: 1 + offers.findIndex((o) => o.id === "tools") });
    const out = await decideDm(dm("is there one for answering comments too?", { offers }), model);
    expect(out).toMatchObject({ reply: "Yes, and here it is.", offerId: "tools" });
    expect((await decideDm(dm("and then?"), says({ ...ask, reply: "DM me and I'll tell you" })))?.reply).toBeNull();
  });
});

describe("a request only the owner can decide", () => {
  const sensitive = (reply: string) => ({ category: "question", needsOwner: true, reason: "sensitive", reply });

  it("speaks as the account does: a person has it, a brand's owner has it", async () => {
    expect(voiceChecks(PERSON_VOICE).firstPerson).toBe(true);
    expect(voiceChecks("We are a calm app. We sound like a friend.").firstPerson).toBe(false);
    const own = await decideDm(dm("can I resell it?", { brandVoice: PERSON_VOICE }), says(sensitive("Thanks for asking first. I've got this one.")));
    expect(own).toMatchObject({ reply: "Thanks for asking first. I've got this one.", escalate: { reason: "sensitive" } });
    const slip = await decideDm(dm("can I resell it?", { brandVoice: PERSON_VOICE }), says(sensitive("That one is with the owner now.")));
    expect(slip?.reply).toBe(WITH_OWNER_REPLIES.person[0]);
  });

  it("is never met with silence when no model can be reached", async () => {
    const down = vi.fn(async () => { throw new Error("no model"); });
    const first = await decideDm(dm("I was charged twice", { brandVoice: PERSON_VOICE }), down);
    expect(first).toMatchObject({ reply: WITH_OWNER_REPLIES.person[0], escalate: { reason: "sensitive" } });
    const again = await decideDm(dm("I want my refund", { brandVoice: PERSON_VOICE, recent: [first!.reply!] }), down);
    expect(again?.reply).toBe(WITH_OWNER_REPLIES.person[1]);
  });
});
