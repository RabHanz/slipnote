import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";

/**
 * The funnel, read from the spine: for each post, keyword, campaign, partner
 * or utm_content, how many PEOPLE reached each step and what they were worth.
 * People, not rows: someone who comments three times is one commenter, and a
 * link fetched by Instagram's preview is nobody.
 */
export const FUNNEL_BY = ["post", "keyword", "campaign", "partner", "utm_content"] as const;
export type FunnelBy = (typeof FUNNEL_BY)[number];

const COLUMN: Record<FunnelBy, string> = {
  post: "mediaId",
  keyword: "keyword",
  campaign: "automationId",
  partner: "partner",
  utm_content: "utmContent",
};

export type FunnelRow = {
  key: string;
  label: string | null;
  comments: number;
  matched: number;
  replies: number;
  dms: number;
  clicks: number;
  emails: number;
  leads: number;
  customers: number;
  revenue_cents: number;
};

export type FunnelLine = FunnelRow & {
  reply_rate_pct: number | null;
  dm_rate_pct: number | null;
  click_rate_pct: number | null;
  email_rate_pct: number | null;
  lead_rate_pct: number | null;
  revenue_per_comment_cents: number | null;
};

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** Pure: rates and order. Each rate is against the step before it; money first, then volume. */
export function shapeFunnel(rows: FunnelRow[]): { rows: FunnelLine[]; totals: FunnelLine } {
  const line = (r: FunnelRow): FunnelLine => {
    const entered = Math.max(r.comments, r.matched);
    return {
      ...r,
      reply_rate_pct: pct(r.replies, r.matched),
      dm_rate_pct: pct(r.dms, r.matched),
      click_rate_pct: pct(r.clicks, r.dms),
      email_rate_pct: pct(r.emails, r.dms),
      lead_rate_pct: pct(r.leads, r.clicks),
      revenue_per_comment_cents: entered > 0 ? Math.round(r.revenue_cents / entered) : null,
    };
  };
  const sum = (k: keyof FunnelRow) => rows.reduce((t, r) => t + (r[k] as number), 0);
  const totals = line({
    key: "all",
    label: null,
    comments: sum("comments"),
    matched: sum("matched"),
    replies: sum("replies"),
    dms: sum("dms"),
    clicks: sum("clicks"),
    emails: sum("emails"),
    leads: sum("leads"),
    customers: sum("customers"),
    revenue_cents: sum("revenue_cents"),
  });
  return {
    rows: rows.map(line).sort((a, b) => b.revenue_cents - a.revenue_cents || b.leads - a.leads || b.dms - a.dms || b.comments - a.comments),
    totals,
  };
}

export async function funnelReport(opts: { workspaceId: string; by: FunnelBy; since: Date; until?: Date; instagramAccountId?: string | null }) {
  const col = Prisma.raw(`"${COLUMN[opts.by]}"`); // from the fixed map above, never from input
  const who = Prisma.sql`COALESCE("personId", id)`;
  const raw = await prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    SELECT ${col} AS key,
      MAX("mediaPermalink") AS permalink,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'comment.received') AS comments,
      COUNT(DISTINCT ${who}) FILTER (WHERE type IN ('comment.matched', 'message.matched')) AS matched,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'reply.sent') AS replies,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'dm.sent') AS dms,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'link.clicked') AS clicks,
      COUNT(DISTINCT ${who}) FILTER (WHERE (type = 'lead.captured' AND data->>'kind' = 'email')
                                        OR (type = 'conversion.recorded' AND data->>'kind' = 'email')) AS emails,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'conversion.recorded' AND data->>'kind' = 'lead') AS leads,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'conversion.recorded' AND data->>'kind' = 'purchase') AS customers,
      COALESCE(SUM("valueCents") FILTER (WHERE type = 'conversion.recorded' AND data->>'kind' = 'purchase'), 0) AS revenue_cents
    FROM "JourneyEvent"
    WHERE "workspaceId" = ${opts.workspaceId}
      AND "occurredAt" >= ${opts.since}
      AND "occurredAt" < ${opts.until ?? new Date(Date.now() + 60_000)}
      AND ${col} IS NOT NULL
      ${opts.instagramAccountId ? Prisma.sql`AND "instagramAccountId" = ${opts.instagramAccountId}` : Prisma.empty}
    GROUP BY 1`);

  const n = (v: unknown) => Number(v ?? 0);
  let names = new Map<string, string>();
  if (opts.by === "campaign" && raw.length > 0) {
    const campaigns = await prisma.automation.findMany({
      where: { workspaceId: opts.workspaceId, id: { in: raw.map((r) => String(r.key)) } },
      select: { id: true, name: true },
    });
    names = new Map(campaigns.map((c) => [c.id, c.name]));
  }
  const rows: FunnelRow[] = raw.map((r) => ({
    key: String(r.key),
    label: opts.by === "post" ? ((r.permalink as string | null) ?? null) : opts.by === "campaign" ? (names.get(String(r.key)) ?? null) : null,
    comments: n(r.comments),
    matched: n(r.matched),
    replies: n(r.replies),
    dms: n(r.dms),
    clicks: n(r.clicks),
    emails: n(r.emails),
    leads: n(r.leads),
    customers: n(r.customers),
    revenue_cents: n(r.revenue_cents),
  }));
  return { by: opts.by, since: opts.since.toISOString(), ...shapeFunnel(rows) };
}
