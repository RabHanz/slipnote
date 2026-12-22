import { describe, it, expect, vi } from "vitest";
import { checkReply, pickFallback, writePublicReply } from "../lib/smart/public-reply";
import { readFileSync } from "fs";
import { voiceChecks, voiceFromDoc } from "../lib/smart/voice";

// The Margin's rules are its account data now; the checks read them from its voice, as the worker does.
const MARGIN = voiceChecks(voiceFromDoc(readFileSync("docs/voices/themarginapp.md", "utf8")), "The Margin");

describe("smart public replies", () => {
  it("keeps a short reply and refuses links, long ones and repeats", () => {
    expect(checkReply('{"reply":"Sam, the fridge sheet is in your DMs."}', [])).toBe("Sam, the fridge sheet is in your DMs.");
    expect(checkReply('{"reply":"See https://x.test"}', [])).toBeNull();
    expect(checkReply(`{"reply":"${"word ".repeat(30)}"}`, [])).toBeNull();
    expect(checkReply('{"reply":"Sent! Check your DMs"}', ["sent, check your dms"])).toBeNull();
    expect(checkReply("no json", [])).toBeNull();
  });

  it("falls back to a rotation message the post hasn't had", () => {
    const pool = ["Sent! Check your DMs", "In your inbox now"];
    expect(pickFallback(pool, ["Sent! Check your DMs"], [], () => 0)).toBe("In your inbox now");
    expect(pickFallback(pool, pool, [], () => 0)).toBe("Sent! Check your DMs");
    // Everything was used on the post: the person still never gets the same one twice.
    expect(pickFallback(pool, pool, ["Sent! Check your DMs"], () => 0)).toBe("In your inbox now");
    expect(pickFallback([], [])).toBeNull();
  });

  it("gives the model the post, the username and what was used; null when it fails", async () => {
    const call = vi.fn(async () => '{"reply":"Three lines on the fridge, Sam. It\'s in your DMs."}');
    const reply = await writePublicReply(
      { username: "sam.cooks", commentText: "Fridge", post: { caption: "The fridge sheet", onScreen: "Monday: pasta" }, brandVoice: null, used: ["Sent!"] },
      call
    );
    expect(reply).toContain("Sam");
    const user = (call.mock.calls[0] as unknown as [{ user: string }])[0].user;
    expect(user).toContain("sam.cooks");
    expect(user).toContain("The fridge sheet");
    expect(user).toContain("Monday: pasta");
    expect((call.mock.calls[0] as unknown as [{ system: string }])[0].system).toContain('"Sent!"');
    const failing = vi.fn(async () => {
      throw new Error("429");
    });
    expect(await writePublicReply({ username: null, commentText: "x", post: null, brandVoice: null, used: [] }, failing)).toBeNull();
  });
});

describe("The Margin's tone rules (M-213), enforced after the model", () => {
  const ok = (reply: string, used: string[] = []) => checkReply(JSON.stringify({ reply }), used, "", MARGIN);
  it("rejects each banned pattern", () => {
    expect(ok("Your fridge sheet is waiting in your DMs.")).not.toBeNull();
    expect(ok("Here it is — check your DMs.")).toBeNull();
    expect(ok("Great question, it's in your DMs.")).toBeNull();
    expect(ok("Sent!! Check your DMs")).toBeNull();
    expect(ok("Sent! Check your DMs!")).toBeNull();
    expect(ok("The app does this too, see your DMs.")).toBeNull();
    expect(ok("Our AI sent it to your DMs.")).toBeNull();
    expect(ok("Sign up for more, it's in your DMs.")).toBeNull();
    expect(ok("Thanks mom, it's in your DMs.")).toBeNull();
    expect(ok("Your favourite sheet is in your DMs.")).toBeNull();
    expect(ok("In your DMs now 🙌✨")).toBeNull();
  });
  it("allows one emoji, but not when one of the last three had one", () => {
    expect(ok("In your DMs now 🙌")).not.toBeNull();
    expect(ok("In your DMs now 🙌", ["Sheet's waiting ✨"])).toBeNull();
  });
});

describe("M-217 voice: matched to the comment", () => {
  it("echoes a role the commenter named, never one guessed from a name", () => {
    const comment = "my husband never knows where anything is";
    expect(checkReply(JSON.stringify({ reply: "He's not alone. Give him one line on the sheet." }), [], comment)).not.toBeNull();
    expect(checkReply(JSON.stringify({ reply: "Thanks mama, it's in your DMs." }), [], "fridge")).toBeNull();
    expect(checkReply(JSON.stringify({ reply: "She'll love it, it's in your DMs." }), [], "fridge")).toBeNull();
  });
  it("names the app only when the comment talks to it, and never AI", () => {
    expect(checkReply(JSON.stringify({ reply: "Margin heard you. Reminders live under the bell." }), [], "Margin, add reminder for trash", MARGIN)).not.toBeNull();
    expect(checkReply(JSON.stringify({ reply: "Margin does this too." }), [], "love this", MARGIN)).toBeNull();
    expect(checkReply(JSON.stringify({ reply: "Our AI loved this one." }), [], "Margin, hi", MARGIN)).toBeNull();
  });
  it("never posts the calibration examples word for word", () => {
    const owner = "The Margin will do its best to remind your husband that, but it still falls on him to get the job done!😂🙌🏻";
    expect(checkReply(JSON.stringify({ reply: owner }), [], "Margin, remind my husband about the laundry!!", MARGIN)).toBeNull();
  });
  it("allows two emoji on a playful comment, one at most on a straight one (M-224)", () => {
    const reply = "He'll get the reminder. The laundry is still all his 😂🙌";
    expect(checkReply(JSON.stringify({ reply }), [], "Margin remind my husband about the laundry lol")).not.toBeNull();
    expect(checkReply(JSON.stringify({ reply }), [], "my husband never does the laundry")).toBeNull();
  });
});


describe("a reply never claims it did something", () => {
  it("refuses 'Adding foil to the list' and 'Setting that up'", () => {
    expect(checkReply(JSON.stringify({ reply: "Adding foil to the list right now! Sent the printable too." }), [], "Margin add foil lol")).toBeNull();
    expect(checkReply(JSON.stringify({ reply: "Setting that up for you now!" }), [], "Margin, trash night reminder")).toBeNull();
    expect(checkReply(JSON.stringify({ reply: "We can send the reminder, but the dentist chair is all his." }), [], "Margin remind my husband!!")).not.toBeNull();
  });
});

describe("account agnostic: the rules come from each account's own data", () => {
  it("another account's name is the product word, and The Margin's spelling rule does not follow it", () => {
    const coach = voiceChecks("Warm, British, plain. Write in UK English.", "Coach Ana | Travel light");
    expect(checkReply(JSON.stringify({ reply: "Your favourite list is in your DMs." }), [], "", coach)).not.toBeNull();
    expect(checkReply(JSON.stringify({ reply: "Coach says it's in your DMs." }), [], "love it", coach)).toBeNull();
    expect(checkReply(JSON.stringify({ reply: "Margin does this too." }), [], "love this", coach)).not.toBeNull();
  });
});
