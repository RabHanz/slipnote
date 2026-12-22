import { prisma } from "@/lib/db/client";
import { modelChain, PROMPT_VERSION } from "./actor";
import { settleMemory, writeMemory } from "./door";
import type { Learned } from "@/lib/smart/learn";

/**
 * What one exchange adds to memory, from a comment or a DM alike. The model
 * proposes it beside its reply (lib/smart/learn.ts); the write door (door.ts)
 * decides, so both channels remember the same way.
 */

/** Where the words came from. A public comment may be spoken of in public again; a DM never is (context.ts). */
export type Heard = { channel: "public-comment" | "customer-message"; eventKey: string | null; text: string };

export async function remember(
  who: { workspaceId: string; instagramAccountId: string; personId: string },
  heard: Heard,
  facts: Learned["facts"],
  settledIds: string[] = [],
  otherReads: Array<{ kind: string; ref: string }> = []
): Promise<void> {
  if (facts.length === 0 && settledIds.length === 0) return;
  try {
    const chain = modelChain(who.instagramAccountId);
    const evidence = heard.eventKey
      ? await prisma.journeyEvent.findUnique({ where: { workspaceId_key: { workspaceId: who.workspaceId, key: heard.eventKey } }, select: { id: true } })
      : null;
    const stored: string[] = [];
    for (const fact of facts) {
      const out = await writeMemory({
        ...who,
        ...fact,
        sourceText: heard.text,
        actorChain: chain,
        principal: { kind: "person", ref: who.personId },
        producer: { provider: "slipnote", model: null, promptVersion: PROMPT_VERSION },
        chainOfRead: [{ kind: heard.channel, ref: heard.eventKey ?? "unknown" }, ...otherReads],
        evidenceRefs: evidence ? [evidence.id] : [],
      });
      if ("id" in out && out.hold === "none") stored.push(out.id);
    }
    // A row that was only said again is not settled by itself.
    const ids = settledIds.filter((id) => !stored.includes(id));
    if (ids.length) await settleMemory({ ...who, ids, by: stored[0] ?? null, actorChain: chain });
  } catch (error) {
    // The reply is what matters now; a memory that did not store is only logged.
    console.log("[memory] not written:", error instanceof Error ? error.message : error);
  }
}
