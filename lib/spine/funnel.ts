import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { reachOfPosts, type PostReach } from "@/lib/posts/reach";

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
  /** One amount per currency, never converted or added together. Sales less their refunds. */
  revenue: Money[];
  /** The products they bought, most bought first. */
  bought: Array<{ name: string; sales: number }>;
  /** By post only: the keywords that worked on it, and what Instagram says of the post itself. */
  keywords?: string[];
  reach?: PostReach | null;
};

export type Money = { currency: string; cents: number };

export type FunnelLine = FunnelRow & {
  reply_rate_pct: number | null;
  dm_rate_pct: number | null;
  click_rate_pct: number | null;
  email_rate_pct: number | null;
  lead_rate_pct: number | null;
  /** The revenue when it is all in one currency, 0 when there is none, null when currencies are mixed: read `revenue` then. */
  revenue_cents: number | null;
  revenue_per_comment_cents: number | null;
};

/** A recorded purchase, with what was refunded on it since. */
export type Sale = {
  key: string;
  who: string;
  currency: string | null;
  valueCents: number | null;
  refundedCents: number;
  refundedInFull: boolean;
  data: unknown;
};

/** Pure: who bought, what and for how much, per group. A purchase refunded in full is no longer a sale. */
export function salesByKey(sales: Sale[]): Map<string, Pick<FunnelRow, "customers" | "revenue" | "bought">> {
  const groups = new Map<string, { buyers: Set<string>; money: Map<string, number>; items: Map<string, number> }>();
  for (const sale of sales) {
    if (sale.refundedInFull) continue;
    const group = groups.get(sale.key) ?? { buyers: new Set(), money: new Map(), items: new Map() };
    groups.set(sale.key, group);
    group.buyers.add(sale.who);
    const currency = sale.currency ?? "USD";
    group.money.set(currency, (group.money.get(currency) ?? 0) + (sale.valueCents ?? 0) - sale.refundedCents);
    const { name, products } = (sale.data ?? {}) as { name?: string | null; products?: string[] };
    for (const item of products?.length ? new Set(products) : name ? [name] : []) group.items.set(item, (group.items.get(item) ?? 0) + 1);
  }
  return new Map([...groups].map(([key, g]) => [key, { customers: g.buyers.size, revenue: moneyList(g.money), bought: itemList(g.items) }]));
}

const moneyList = (money: Map<string, number>): Money[] =>
  [...money].filter(([, cents]) => cents !== 0).map(([currency, cents]) => ({ currency, cents })).sort((a, b) => a.currency.localeCompare(b.currency));
const itemList = (items: Map<string, number>) =>
  [...items].map(([name, sales]) => ({ name, sales })).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/**
 * Pure: rates and order. Each rate is against the step before it; money first,
 * then volume. Amounts in different currencies cannot be ranked against each
 * other, so rows go by the currency most of them sold in, then other money.
 */
export function shapeFunnel(rows: FunnelRow[]): { rows: FunnelLine[]; totals: FunnelLine } {
  const line = (r: FunnelRow): FunnelLine => {
    const entered = Math.max(r.comments, r.matched);
    const revenue = r.revenue.length === 0 ? 0 : r.revenue.length === 1 ? r.revenue[0].cents : null;
    return {
      ...r,
      reply_rate_pct: pct(r.replies, r.matched),
      dm_rate_pct: pct(r.dms, r.matched),
      click_rate_pct: pct(r.clicks, r.dms),
      email_rate_pct: pct(r.emails, r.dms),
      lead_rate_pct: pct(r.leads, r.clicks),
      revenue_cents: revenue,
      revenue_per_comment_cents: entered > 0 && revenue !== null ? Math.round(revenue / entered) : null,
    };
  };
  const sum = (k: keyof FunnelRow) => rows.reduce((t, r) => t + (r[k] as number), 0);
  const money = new Map<string, number>();
  const soldIn = new Map<string, number>();
  const items = new Map<string, number>();
  for (const r of rows) {
    for (const m of r.revenue) {
      money.set(m.currency, (money.get(m.currency) ?? 0) + m.cents);
      soldIn.set(m.currency, (soldIn.get(m.currency) ?? 0) + 1);
    }
    for (const b of r.bought) items.set(b.name, (items.get(b.name) ?? 0) + b.sales);
  }
  const main = [...soldIn].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const inMain = (r: FunnelRow) => r.revenue.find((m) => m.currency === main)?.cents ?? 0;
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
    revenue: moneyList(money),
    bought: itemList(items),
  });
  return {
    rows: rows.map(line).sort((a, b) => inMain(b) - inMain(a) || b.revenue.length - a.revenue.length || b.leads - a.leads || b.dms - a.dms || b.comments - a.comments),
    totals,
  };
}

export async function funnelReport(opts: { workspaceId: string; by: FunnelBy; since: Date; until?: Date; instagramAccountId?: string | null; /** By post: ask Instagram for each post's reach, saves and shares. */ reach?: boolean }) {
  const col = Prisma.raw(`"${COLUMN[opts.by]}"`); // from the fixed map above, never from input
  const who = Prisma.sql`COALESCE("personId", id)`;
  const inView = Prisma.sql`e."workspaceId" = ${opts.workspaceId}
      AND e."occurredAt" >= ${opts.since}
      AND e."occurredAt" < ${opts.until ?? new Date(Date.now() + 60_000)}
      AND e.${col} IS NOT NULL
      ${opts.instagramAccountId ? Prisma.sql`AND e."instagramAccountId" = ${opts.instagramAccountId}` : Prisma.empty}`;
  const rawQuery = prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    SELECT ${col} AS key,
      MAX("mediaPermalink") AS permalink,
      MAX("instagramAccountId") AS account,
      ARRAY_AGG(DISTINCT UPPER(keyword)) FILTER (WHERE keyword IS NOT NULL) AS keywords,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'comment.received') AS comments,
      COUNT(DISTINCT ${who}) FILTER (WHERE type IN ('comment.matched', 'message.matched')) AS matched,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'reply.sent') AS replies,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'dm.sent') AS dms,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'link.clicked') AS clicks,
      COUNT(DISTINCT ${who}) FILTER (WHERE (type = 'lead.captured' AND data->>'kind' = 'email')
                                        OR (type = 'conversion.recorded' AND data->>'kind' = 'email')) AS emails,
      COUNT(DISTINCT ${who}) FILTER (WHERE type = 'conversion.recorded' AND data->>'kind' = 'lead') AS leads
    FROM "JourneyEvent" e
    WHERE ${inView}
    GROUP BY 1`);
  // A refund counts against the sale it belongs to, whenever it was made.
  // shortcut: every sale in the range is read, one row each; group it in SQL if a workspace ever records tens of thousands.
  const salesQuery = prisma.$queryRaw<Sale[]>(Prisma.sql`
    SELECT e.${col} AS key, COALESCE(e."personId", e.id) AS who, e.currency, e."valueCents", e.data,
      COALESCE(r.cents, 0)::int AS "refundedCents", COALESCE(r.full, false) AS "refundedInFull"
    FROM "JourneyEvent" e
    LEFT JOIN LATERAL (
      SELECT SUM(x."valueCents") AS cents, BOOL_OR(x.data->>'full' = 'true') AS full
      FROM "JourneyEvent" x
      WHERE x."workspaceId" = e."workspaceId" AND x.type = 'conversion.refunded' AND x."parentId" = e.id
    ) r ON true
    WHERE ${inView} AND e.type = 'conversion.recorded' AND e.data->>'kind' = 'purchase'`);
  const [raw, sales] = await Promise.all([rawQuery, salesQuery]);
  const sold = salesByKey(sales);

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
    ...(sold.get(String(r.key)) ?? { customers: 0, revenue: [], bought: [] }),
    ...(opts.by === "post" ? { keywords: (r.keywords as string[] | null) ?? [] } : {}),
  }));
  const shaped = shapeFunnel(rows);
  if (opts.by === "post" && opts.reach) {
    const accounts = new Map(raw.map((r) => [String(r.key), r.account as string | null]));
    const reach = await reachOfPosts(opts.workspaceId, shaped.rows.map((r) => ({ mediaId: r.key, accountId: accounts.get(r.key) ?? null })));
    for (const row of shaped.rows) row.reach = reach.get(row.key) ?? null;
  }
  return { by: opts.by, since: opts.since.toISOString(), ...shaped };
}
