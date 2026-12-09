/**
 * Messages people send the account directly that no campaign answers
 * (The Margin's pacts M-218/M-219, 29 Nov 2026):
 *
 *   question  -> a short answer from the account's own docs (knowledgeUrl) and
 *                its own recent posts (captions, with the post's link),
 *                with the docs page it came from; never a feature the docs don't describe
 *   feedback  -> a bug, a feature request, "it didn't work": thanks, at most one
 *                clarifying question, and an outgoing "dm_feedback" event to relay
 *   sensitive -> billing, access, refunds, privacy or deletion, legal, press,
 *                partnerships, anything angry: only HANDOFF_REPLY, and a
 *                "dm_escalation" event at once
 *   spam      -> nothing
 *
 * Sensitive topics are caught by words before any model call, so they never
 * depend on a model's judgement. It may say it is the brand; it never claims to
 * be a human.
 */
import { callSmartModel, resolveProvider } from "@/lib/smart/llm";
import { toneProblem, VOICE_RULES } from "@/lib/smart/voice";

export const HANDOFF_REPLY = "Thanks, I'm getting a person on this.";

export type DmCategory = "question" | "feedback" | "sensitive" | "spam" | "chat";
export type DmDecision = { category: DmCategory; reply: string | null; docsUrl: string | null };

const SENSITIVE =
  /\b(bill(ed|ing)?|charg(e|ed|ing)|refund|invoice|subscription|cancel|payment|card|paid|money back|password|log ?in|locked out|can'?t (sign|log) in|account (access|hacked)|hacked|delete (my|the) (account|data)|deletion|privacy|gdpr|delete (all )?my data|lawyer|legal|sue|court|press|journalist|reporter|interview|partner(ship)?|collab(oration)?|sponsor|affiliate|scam|furious|angry|unacceptable|ridiculous|worst|wtf|terrible)\b/i;

/** Topics a person must handle, caught before any model sees them. */
export function isSensitive(text: string): boolean {
  return SENSITIVE.test(text);
}

// ------------------------------------------------------------ docs ------
// The docs are split into small passages (a paragraph or a bullet), each
// carrying its heading and the nearest docs link, and ranked with BM25, so a
// question finds the one line that answers it inside a long page.
type Section = { title: string; body: string; url: string | null };
type Page = { title: string; url: string };
let docsCache: { url: string; at: number; sections: Section[]; pages: Page[] } | null = null;

/** Every docs page the text links to, with its link text, so the answer can cite the right one. */
export function docsPages(text: string): Page[] {
  const seen = new Map<string, string>();
  for (const m of text.matchAll(/\[([^\]]{2,80})\]\((https:\/\/[^\s)]+\/docs\/[^\s)]*)\)/g)) {
    if (!seen.has(m[2])) seen.set(m[2], m[1]);
  }
  return [...seen].map(([url, title]) => ({ url, title }));
}

const STOP = new Set(
  "a an and are as at be but by can do does for from has have how i if in is it its my of on or so that the their them there this to was what when where which who why will with you your me we our us".split(" ")
);
export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map((t) => t.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "") || t);
}

const DOCS_LINK = /https:\/\/[^\s)]+\/docs\/[^\s)]*/;

/** Passages: each paragraph or bullet under a heading, with that heading and the nearest docs link. */
export function splitDocs(text: string, fallbackUrl: string): Section[] {
  const out: Section[] = [];
  for (const chunk of text.split(/\n(?=#{2,3} )/)) {
    const title = chunk.split("\n", 1)[0].replace(/^#+\s*/, "").trim();
    const sectionLink = chunk.match(DOCS_LINK)?.[0] ?? fallbackUrl;
    const parts = chunk.split("\n").slice(1).join("\n").split(/\n\s*\n|\n(?=\s*[-*] )/);
    // The docs put "See [Page](link)" after what it describes, so a passage takes
    // the first docs link at or after it within its section.
    const links = parts.map((part) => part.match(DOCS_LINK)?.[0] ?? null);
    parts.forEach((part, i) => {
      const body = part.trim();
      if (body.length < 40) return;
      const link = links.slice(i).find(Boolean) ?? sectionLink;
      out.push({ title, body: body.slice(0, 2500), url: link });
    });
  }
  return out;
}

/** The passages that best answer the question (BM25), within a character budget. */
/** The account's own recent posts as knowledge: each caption a passage, linked to its post. */
export function postSections(media: { caption?: string | null; permalink?: string | null; timestamp?: string | null }[]): Section[] {
  return media
    .filter((m) => m.caption && m.caption.trim().length >= 20 && m.permalink)
    .map((m) => ({
      title: `Your post${m.timestamp ? ` of ${m.timestamp.slice(0, 10)}` : ""}`,
      body: m.caption!.trim().slice(0, 2200),
      url: m.permalink!,
    }));
}

export function pickSections(sections: Section[], question: string, budget = 14_000): Section[] {
  const q = [...new Set(tokens(question))];
  if (q.length === 0 || sections.length === 0) return [];
  const docs = sections.map((s) => tokens(`${s.title} ${s.body}`));
  const avg = docs.reduce((t, d) => t + d.length, 0) / docs.length;
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const k1 = 1.5;
  const b = 0.75;
  const scored = docs
    .map((d, i) => {
      const tf = new Map<string, number>();
      for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
      let score = 0;
      for (const t of q) {
        const f = tf.get(t) ?? 0;
        if (!f) continue;
        const n = df.get(t) ?? 0;
        const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
        score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.length) / avg)));
      }
      return { s: sections[i], score };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score);
  const out: Section[] = [];
  let used = 0;
  for (const { s } of scored) {
    if (used + s.body.length > budget) continue;
    out.push(s);
    used += s.body.length;
    if (out.length >= 25) break;
  }
  return out;
}

async function loadDocs(url: string): Promise<{ sections: Section[]; pages: Page[] }> {
  if (docsCache && docsCache.url === url && Date.now() - docsCache.at < 3600_000) return docsCache;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`docs ${res.status}`);
  const text = await res.text();
  docsCache = { url, at: Date.now(), sections: splitDocs(text, url.replace(/\/llms(-full)?\.txt$/, "/docs")), pages: docsPages(text) };
  return docsCache;
}

// ----------------------------------------------------------- model ------
const SYSTEM = (brand: string, docs: Section[], pages: Page[]) => `You answer direct messages sent to the Instagram account of ${brand}.
Sort the message, then reply:
- question: answer in one or two short lines, only from the DOCS below, and set docsUrl to the one page from DOCS PAGES that covers the answer best. If the DOCS don't answer it, reply exactly "I'll get someone to check and come back to you." Never promise or describe a feature the DOCS don't.
- feedback (a bug, a feature request, "it didn't work"): thank them, and ask one clarifying question only if you need it.
- chat: a short friendly line, or null if nothing is needed.
- spam (bots, promotion, gibberish): null.
You may say you are ${brand}. Never claim to be a human or a person.
${VOICE_RULES}
DOCS PAGES:
${pages.map((p) => `- ${p.title}: ${p.url}`).join("\n")}
DOCS:
${docs.map((d) => `[${d.title}] (${d.url})\n${d.body}`).join("\n\n") || "(none matched)"}
Answer with JSON only: {"category": "question"|"feedback"|"chat"|"spam", "reply": string or null, "docsUrl": string or null}`;

const SCHEMA = {
  type: "object",
  properties: { category: { type: "string" }, reply: { type: ["string", "null"] }, docsUrl: { type: ["string", "null"] } },
  required: ["category", "reply"],
};
const GEMINI_SCHEMA = {
  type: "OBJECT",
  properties: {
    category: { type: "STRING", enum: ["question", "feedback", "chat", "spam"] },
    reply: { type: "STRING", nullable: true },
    docsUrl: { type: "STRING", nullable: true },
  },
  required: ["category", "reply"],
};

const CLAIMS_HUMAN = /\b(i am|i'm|im) (a |an )?(real )?(human|person|team member)\b/i;

export async function decideDm(
  input: { text: string; brand: string; knowledgeUrl: string | null | undefined; recent: string[]; posts?: Section[] },
  call = callSmartModel
): Promise<DmDecision | null> {
  const text = input.text.trim();
  if (!text) return null;
  if (isSensitive(text)) return { category: "sensitive", reply: HANDOFF_REPLY, docsUrl: null };
  let docs: Section[] = [];
  let pages: Page[] = [];
  if (input.knowledgeUrl) {
    const loaded = await loadDocs(input.knowledgeUrl).catch(() => ({ sections: [] as Section[], pages: [] as Page[] }));
    docs = loaded.sections;
    pages = loaded.pages;
  }
  docs = pickSections([...docs, ...(input.posts ?? [])], text);
  const raw = await call({
    provider: resolveProvider(null),
    system: SYSTEM(input.brand, docs, pages),
    user: text.slice(0, 1500),
    schema: SCHEMA,
    geminiSchema: GEMINI_SCHEMA,
    timeoutMs: 45_000,
  });
  const parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as {
    category?: string;
    reply?: unknown;
    docsUrl?: unknown;
  };
  const category = (["question", "feedback", "chat", "spam"].includes(parsed.category ?? "") ? parsed.category : "chat") as DmCategory;
  if (category === "spam") return { category, reply: null, docsUrl: null };
  let reply = typeof parsed.reply === "string" ? parsed.reply.replace(/\s+/g, " ").trim() : "";
  // Only links that came from the docs, so it can't send people somewhere invented.
  const allowed = new Set([...docs.map((d) => d.url), ...pages.map((p) => p.url)]);
  const docsUrl = typeof parsed.docsUrl === "string" && allowed.has(parsed.docsUrl) ? parsed.docsUrl : null;
  for (const link of reply.match(/https?:\/\/\S+/g) ?? []) {
    if (!allowed.has(link.replace(/[).,]+$/, ""))) reply = reply.replace(link, "").trim();
  }
  if (!reply || reply.length > 600 || CLAIMS_HUMAN.test(reply)) return { category, reply: null, docsUrl };
  // In a private chat the brand may be named; the rest of the voice rules hold.
  if (toneProblem(reply.replace(/https?:\/\/\S+/g, ""), input.recent, `${text} ${input.brand}`)) return { category, reply: null, docsUrl };
  if (docsUrl && !reply.includes(docsUrl)) reply = `${reply} ${docsUrl}`;
  return { category, reply, docsUrl };
}
