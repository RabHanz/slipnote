/**
 * Everything one account brings to a reply, gathered once: what it knows
 * (sources), the procedures it follows (skills, the matching ones loaded) and
 * the tools it may ask for, with the harness that decides each request. The DM
 * worker, the test capability and the replay script all read it from here.
 */
import { prisma } from "@/lib/db/client";
import type { DmInput } from "@/lib/smart/dm-answer";
import { runToolCalls } from "@/lib/tools/run";
import { loadSkills, matchSkills } from "./skills";
import { loadKnowledge } from "./sources";

export async function accountBrain(
  account: { id: string; username: string; workspaceId: string },
  message: string,
  run: { personId: string | null; igsid: string | null; username: string | null; eventKey: string | null; dryRun: boolean }
): Promise<Pick<DmInput, "knowledge" | "skills" | "tools">> {
  const [knowledge, skills, tools] = await Promise.all([
    loadKnowledge(account.id).catch(() => null),
    loadSkills(account.id).catch(() => []),
    prisma.accountTool.findMany({ where: { instagramAccountId: account.id, enabled: true } }).catch(() => []),
  ]);
  return {
    knowledge,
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
