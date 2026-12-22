/**
 * The flow steps between a trigger and the DM: a condition on a tag or field,
 * an HTTP step whose answer fills a contact field, and {field.x} / {bot.x}
 * placeholders. Pure helpers first, then the one function the worker calls.
 */
import { prisma } from "@/lib/db/client";
import { issueSlip } from "@/lib/spine/slip";

/** `not` turns it round: the people who do NOT match get the DM (e.g. everyone who was not sent it before). */
export type Condition = { type: "tag" | "field"; key: string; value?: string; not?: boolean };
type Fields = Record<string, string>;

export function meetsCondition(
  condition: unknown,
  contact: { tags: string[]; fields: Fields } | null
): boolean {
  const c = condition as Condition | null;
  if (!c?.key) return true;
  return matchesCondition(c, contact) !== Boolean(c.not);
}

function matchesCondition(c: Condition, contact: { tags: string[]; fields: Fields } | null): boolean {
  if (c.type === "tag") return Boolean(contact?.tags.includes(c.key.toLowerCase()));
  const have = contact?.fields?.[c.key];
  return c.value ? have?.toLowerCase() === c.value.toLowerCase() : Boolean(have);
}

export function fillPlaceholders(text: string, fields: Fields, bot: Fields): string {
  return text
    .replace(/\{field\.([\w-]+)\}/g, (_, k: string) => fields[k] ?? "")
    .replace(/\{bot\.([\w-]+)\}/g, (_, k: string) => bot[k] ?? "");
}

/** POST the contact to the campaign's URL; its JSON "value" (or plain text) comes back. */
export async function runHttpStep(url: string, payload: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Slipnote-Flow/1" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const text = (await res.text()).trim();
    try {
      const json = JSON.parse(text) as { value?: unknown };
      return json.value === undefined || json.value === null ? null : String(json.value).slice(0, 500);
    } catch {
      return text.slice(0, 500) || null;
    }
  } catch {
    return null;
  }
}

type Steppable = {
  id: string;
  name: string;
  workspaceId: string;
  instagramAccountId: string;
  dmMessage: string;
  condition?: unknown;
  conditionElseMessage?: string | null;
  httpStepUrl?: string | null;
  httpStepField?: string | null;
  trackedLinks: unknown[];
  dmAttachments?: unknown;
  dmCards?: unknown;
};

/**
 * Apply the steps for one person. Returns the campaign to send (its DM filled
 * in, or swapped for the "else" message without links or files), or null when
 * the condition fails and there is nothing else to say.
 */
export async function prepareForContact<T extends Steppable>(automation: T, igsid: string): Promise<T | null> {
  const prepared = await applySteps(automation, igsid);
  if (!prepared) return null;
  // Every link this person gets carries their slip, so a click is theirs and not just the campaign's.
  return (await issueSlip(prepared as T & { trackedLinks: Array<{ slug: string }> }, igsid)) as T;
}

async function applySteps<T extends Steppable>(automation: T, igsid: string): Promise<T | null> {
  const needsContact =
    Boolean(automation.condition) || Boolean(automation.httpStepUrl) || /\{(field|bot)\./.test(automation.dmMessage);
  if (!needsContact) return automation;
  const where = { instagramAccountId_igsid: { instagramAccountId: automation.instagramAccountId, igsid } };
  const contact = await prisma.contact.findUnique({ where, select: { tags: true, fields: true, username: true } });
  const fields: Fields = { ...((contact?.fields as Fields | null) ?? {}) };
  const ws = await prisma.workspace.findUnique({ where: { id: automation.workspaceId }, select: { botFields: true } });
  const bot = (ws?.botFields as Fields | null) ?? {};

  if (!meetsCondition(automation.condition, contact ? { tags: contact.tags, fields } : null)) {
    const other = automation.conditionElseMessage?.trim();
    if (!other) return null;
    return { ...automation, dmMessage: fillPlaceholders(other, fields, bot), trackedLinks: [], dmAttachments: [], dmCards: [] };
  }

  if (automation.httpStepUrl && automation.httpStepField) {
    const value = await runHttpStep(automation.httpStepUrl, {
      campaignId: automation.id,
      campaignName: automation.name,
      contactId: igsid,
      username: contact?.username ?? null,
      tags: contact?.tags ?? [],
      fields,
    });
    if (value !== null) {
      fields[automation.httpStepField] = value;
      await prisma.contact.upsert({
        where,
        create: { instagramAccountId: automation.instagramAccountId, igsid, fields },
        update: { fields },
      });
    }
  }
  return { ...automation, dmMessage: fillPlaceholders(automation.dmMessage, fields, bot) };
}
