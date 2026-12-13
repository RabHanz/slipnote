/**
 * The campaign assistant: a few words in, a draft campaign out. The draft only
 * fills the editor; nothing goes live until the person reviews it and taps Go Live.
 */
import { z } from "zod";
import { callSmartModel, resolveProvider } from "@/lib/smart/llm";
import type { ImportRow } from "@/lib/import-queue";

export const DRAFT_SYSTEM = `You set up Instagram comment-to-DM campaigns. From the owner's description, write one campaign as JSON with these keys:
name (under 60 characters), keywords (1 to 3 short words people would comment, upper case),
dmMessage (the DM with the resource, under 400 characters, warm and plain, no hashtags; write {link} where the link goes if there is one),
publicReply (a short public reply to the comment, under 120 characters, no links),
openingDmMessage and openingDmButtonLabel (empty strings unless a button before the link helps),
trackedUrl (the link from the description, or an empty string; never invent one).
Answer with the JSON object only.`;

const DRAFT_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    keywords: { type: "array", items: { type: "string" } },
    dmMessage: { type: "string" },
    publicReply: { type: "string" },
    openingDmMessage: { type: "string" },
    openingDmButtonLabel: { type: "string" },
    trackedUrl: { type: "string" },
  },
  required: ["name", "keywords", "dmMessage"],
};

const DRAFT_GEMINI_SCHEMA = {
  type: "OBJECT",
  properties: {
    name: { type: "STRING" },
    keywords: { type: "ARRAY", items: { type: "STRING" } },
    dmMessage: { type: "STRING" },
    publicReply: { type: "STRING" },
    openingDmMessage: { type: "STRING" },
    openingDmButtonLabel: { type: "STRING" },
    trackedUrl: { type: "STRING" },
  },
  required: ["name", "keywords", "dmMessage"],
};

const draftShape = z.object({
  name: z.string().min(1),
  keywords: z.array(z.string()).min(1),
  dmMessage: z.string().min(1),
  publicReply: z.string().optional().default(""),
  openingDmMessage: z.string().optional().default(""),
  openingDmButtonLabel: z.string().optional().default(""),
  trackedUrl: z.string().optional().default(""),
});

/** Check and trim what the model wrote; a link it was not given is dropped. */
export function parseDraft(raw: string, description: string): ImportRow | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = draftShape.safeParse(json);
  if (!parsed.success) return null;
  const d = parsed.data;
  const url = d.trackedUrl.trim();
  return {
    name: d.name.trim().slice(0, 100),
    keywords: d.keywords.map((k) => k.trim().toUpperCase()).filter(Boolean).slice(0, 10),
    dmMessage: d.dmMessage.trim().slice(0, 1000),
    publicReply: d.publicReply.trim().slice(0, 1000),
    openingDmMessage: d.openingDmMessage.trim().slice(0, 1000),
    openingDmButtonLabel: d.openingDmButtonLabel.trim().slice(0, 64),
    trackedUrl: url && description.includes(url) ? url : "",
  };
}

export async function draftCampaign(description: string, call = callSmartModel): Promise<ImportRow | null> {
  const raw = await call({
    provider: resolveProvider(null),
    system: DRAFT_SYSTEM,
    user: description,
    schema: DRAFT_SCHEMA,
    geminiSchema: DRAFT_GEMINI_SCHEMA,
    timeoutMs: 20_000,
  });
  return parseDraft(raw, description);
}
