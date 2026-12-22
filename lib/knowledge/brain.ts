/**
 * Everything one account brings to a reply, gathered once: what it knows
 * (sources), the procedures it follows (skills, the matching ones loaded) and
 * the tools it may ask for, with the harness that decides each request. The DM
 * worker, the test capability and the replay script all read it from here.
 */
import { prisma } from "@/lib/db/client";
import type { DmInput } from "@/lib/smart/dm-answer";
import type { SmartOffer } from "@/lib/smart/decide";
import { runToolCalls } from "@/lib/tools/run";
import { loadSkills, matchSkills } from "./skills";
import { loadKnowledge } from "./sources";

type OfferRow = { id: string; keywords: string[]; smartResourceDescription: string | null; dmMessage: string };

/** Pure. One campaign per word people comment: the one listening for the fewest others (a near-miss campaign lists many), the newest on a tie. */
export function offersOf(campaigns: OfferRow[]): SmartOffer[] {
  const byWord = new Map<string, OfferRow>();
  for (const c of campaigns) {
    const word = c.keywords[0].toUpperCase();
    const held = byWord.get(word);
    if (!held || c.keywords.length < held.keywords.length) byWord.set(word, c);
  }
  return [...byWord.values()].slice(0, 20).map((c) => ({ id: c.id, keywords: c.keywords, description: (c.smartResourceDescription?.trim() || c.dmMessage).slice(0, 300) }));
}

export async function accountBrain(
  account: { id: string; username: string; workspaceId: string },
  message: string,
  run: { personId: string | null; igsid: string | null; username: string | null; eventKey: string | null; dryRun: boolean }
): Promise<Pick<DmInput, "knowledge" | "skills" | "tools" | "offers">> {
  const [knowledge, skills, tools, campaigns] = await Promise.all([
    loadKnowledge(account.id).catch(() => null),
    loadSkills(account.id).catch(() => []),
    prisma.accountTool.findMany({ where: { instagramAccountId: account.id, enabled: true } }).catch(() => []),
    prisma.automation
      .findMany({ where: { instagramAccountId: account.id, isActive: true, keywords: { isEmpty: false } }, orderBy: { createdAt: "desc" }, select: { id: true, keywords: true, smartResourceDescription: true, dmMessage: true } })
      .catch(() => []),
  ]);
  return {
    knowledge,
    offers: offersOf(campaigns),
    skills: { all: skills, loaded: matchSkills(skills, message) },
    tools: tools.length
      ? {
          rows: tools,
          run: (requests) =>
            runToolCalls(requests, tools, {
              workspaceId: account.workspaceId,
              account: { id: account.id, username: account.username },
              person: { personId: run.personId, igsid: run.igsid, username: run.username },
              eventKey: run.eventKey,
              dryRun: run.dryRun,
            }),
        }
      : null,
  };
}
