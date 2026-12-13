import { prisma } from "@/lib/db/client";

export type Provenance = { agent: string; client: string; reason: string | null; capability: string; at: Date; label: string };

/** "Added by Claude through Claude Code: to test the launch keyword" */
export function provenanceLabel(p: { agent: string; client: string; reason: string | null; capability: string }) {
  const verb = p.capability.endsWith(".create") || p.capability.endsWith(".import") ? "Added" : "Changed";
  return `${verb} by ${p.agent} through ${p.client}${p.reason ? `: ${p.reason}` : ""}`;
}

/** The latest agent write per row, for the label the UI shows beside it. */
export async function provenanceFor(workspaceId: string, entityType: string, ids: string[]) {
  const map = new Map<string, Provenance>();
  if (ids.length === 0) return map;
  const rows = await prisma.agentAction.findMany({
    where: { workspaceId, entityType, entityId: { in: ids }, outcome: "ok" },
    orderBy: { createdAt: "desc" },
    select: { entityId: true, agent: true, client: true, reason: true, capability: true, createdAt: true },
  });
  for (const r of rows) {
    if (!r.entityId || map.has(r.entityId)) continue;
    map.set(r.entityId, { ...r, at: r.createdAt, label: provenanceLabel(r) });
  }
  return map;
}
