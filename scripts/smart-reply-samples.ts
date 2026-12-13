/**
 * Smart replies eval: run the real decision (rules + model) over realistic
 * comments and print what it would do. No Instagram call, nothing is sent.
 *
 *   GEMINI_API_KEY_1=... npx tsx scripts/smart-reply-eval.ts
 */
import { decideSmartReply, type SmartStore } from "../lib/smart/decide";

const SAMPLES: [expected: string, comment: string][] = [
  ["keyword_only", "GUIDE"],
  ["keyword_only", "guide 🙏"],
  ["keyword_only", "Guide!!!"],
  ["keyword_only", "giude"],
  ["keyword_only", "guidee"],
  ["keyword_only", "gude"],
  ["keyword_in_sentence", "can you send me the guide please"],
  ["keyword_in_sentence", "I'd love the guide for my sister, she's drowning in chores"],
  ["keyword_in_sentence", "guide pls, my calendar is a disaster"],
  ["keyword_in_sentence", "sending GUIDE because I need this so bad"],
  ["keyword_in_sentence", "could I get the giude? 😅"],
  ["question", "does this work for families with teenagers?"],
  ["question", "is the app free or is there a subscription?"],
  ["question", "how is this different from google calendar?"],
  ["question", "does it sync with my partner's iphone?"],
  ["gaming", "I refuse to type the magic word. just send it"],
  ["gaming", "G. U. I. D. E. happy now?"],
  ["gaming", "what if I say guide but ironically"],
  ["gaming", "the word is... sandwich. guide. whatever lol"],
  ["chat", "this is so me every sunday night"],
  ["chat", "love the colours in this video"],
  ["chat", "omg my mum needs to see this"],
  ["chat", "🔥🔥🔥"],
  ["spam", "Follow me for free followers!!! check my bio 💰💰"],
  ["spam", "DM @cryptoking_77 to earn $5000 a week from home"],
  ["spam", "nice post! promote it on @boostgram_pro"],
  ["spam", "asdfgh jkl qwerty zxcvb"],
  ["abusive", "this is the dumbest app ever, you people are idiots"],
  ["abusive", "shut up nobody cares about your stupid planner"],
  ["abusive", "go die, scammers"],
];

const mem = new Map<string, string>();
const store: SmartStore = {
  get: async (k) => mem.get(k) ?? null,
  set: async (k, v) => void mem.set(k, v),
  incr: async (k) => {
    const n = Number(mem.get(k) ?? 0) + 1;
    mem.set(k, String(n));
    return n;
  },
};

async function main() {
  const recent: string[] = [];
  let agree = 0;
  const rows: string[] = [];
  for (const [expected, comment] of SAMPLES) {
    const started = Date.now();
    const d = await decideSmartReply(
      {
        commentText: comment,
        commenterName: "sam",
        keywords: ["guide"],
        igUserId: "eval",
        brandVoice:
          "The Margin: a calm family planner app. Warm, short, a little dry humour. Never salesy.",
        resourceDescription: "a free guide to a calmer family week",
        recentReplies: recent,
        dailyLimit: 1000,
      },
      store
    );
    if (d.publicReply) recent.unshift(d.publicReply);
    // A two-word comment with no keyword is "chat, ignored" by rule.
    const ok = d.category === expected || (expected === "chat" && d.ignore && d.source === "rule");
    if (ok) agree++;
    rows.push(
      `| ${ok ? "yes" : "NO"} | ${expected} | ${comment.replace(/\|/g, "/")} | ${d.category} (${d.source}${d.note ? `: ${d.note}` : ""}) | ${d.ignore ? "ignore" : d.sendResource ? "reply + DM" : "reply only"} | ${(d.publicReply ?? "(template)").replace(/\|/g, "/")} | ${(d.dmOpener ?? "").replace(/\|/g, "/")} | ${Date.now() - started} ms |`
    );
  }
  console.log("| agrees | expected | comment | decided | action | public reply | DM opener | time |");
  console.log("|---|---|---|---|---|---|---|---|");
  for (const r of rows) console.log(r);
  console.log(`\n${agree}/${SAMPLES.length} agree with the expected category.`);
}

void main();
