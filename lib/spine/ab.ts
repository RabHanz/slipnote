/**
 * A/B of the DM, judged by people who clicked, not by messages sent.
 *
 * Each dm.sent on the spine carries data.variant (0 = the main DM), and each
 * link.clicked carries the person (through their slip). So per campaign and
 * version: how many different people got it, and how many of them clicked a
 * link of that campaign afterwards. The winner is called only when the
 * difference would be unlikely by chance (two-proportion z-test, 95%) and each
 * version reached MIN_PEOPLE people; otherwise "not yet".
 */

import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";

export const MIN_PEOPLE = 30;
const Z_95 = 1.96;

export type VariantResult = { variant: number; people: number; clicked: number };
export type Winner = { variant: number; rate: number; runnerUpRate: number; lift: number } | null;

/** Pure: the best version, if it beats the runner-up by more than chance. */
export function callWinner(rows: VariantResult[]): Winner {
  const ranked = rows
    .filter((r) => r.people > 0)
    .map((r) => ({ ...r, rate: r.clicked / r.people }))
    .sort((a, b) => b.rate - a.rate);
  if (ranked.length < 2) return null;
  const [best, next] = ranked;
  if (best.people < MIN_PEOPLE || next.people < MIN_PEOPLE) return null;
  const pooled = (best.clicked + next.clicked) / (best.people + next.people);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / best.people + 1 / next.people));
  if (se === 0) return null;
  if ((best.rate - next.rate) / se < Z_95) return null;
  return {
    variant: best.variant,
    rate: best.rate,
    runnerUpRate: next.rate,
    lift: next.rate > 0 ? best.rate / next.rate - 1 : Infinity,
  };
}

/** People reached and people who clicked, per campaign and version, for one workspace. */
export async function variantResults(workspaceId: string): Promise<Map<string, VariantResult[]>> {
  const rows = await prisma.$queryRaw<Array<{ automationId: string; variant: number; people: bigint; clicked: bigint }>>(Prisma.sql`
    -- One row per person per campaign. Only the link DM varies, the other DMs carry 0, so MAX is the version they saw.
    WITH sent AS (
      SELECT "automationId", "personId",
        MAX(COALESCE((data->>'variant')::int, 0)) AS variant, MIN("occurredAt") AS "occurredAt"
      FROM "JourneyEvent"
      WHERE "workspaceId" = ${workspaceId} AND type = 'dm.sent' AND "automationId" IS NOT NULL
        AND "personId" IS NOT NULL AND data ? 'variant'
      GROUP BY 1, 2
    )
    SELECT s."automationId", s.variant,
      COUNT(*) AS people,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM "JourneyEvent" c
        WHERE c."workspaceId" = ${workspaceId} AND c.type = 'link.clicked'
          AND c."automationId" = s."automationId" AND c."personId" = s."personId"
          AND c."occurredAt" >= s."occurredAt"
      )) AS clicked
    FROM sent s
    GROUP BY 1, 2`);
  const out = new Map<string, VariantResult[]>();
  for (const r of rows) {
    const list = out.get(r.automationId) ?? [];
    list.push({ variant: Number(r.variant), people: Number(r.people), clicked: Number(r.clicked) });
    out.set(r.automationId, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.variant - b.variant);
  return out;
}
