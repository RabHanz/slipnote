import { createHmac } from "node:crypto";

/**
 * A slip is one person's handle on one campaign's links. Every link in a DM
 * carries it (`/r/<slug>?s=<slip>`), so a click belongs to a person and to the
 * comment that started it, not just to a campaign. The same slip rides on to
 * the destination as `sn_ref`, which is how a sale on another site is joined
 * back to the comment.
 *
 * Deterministic on purpose: the same person and campaign always get the same
 * slip, so a retried job never mints a second one and nothing has to be stored
 * before a link can be built.
 */
export function slipRef(secret: string, automationId: string, igsid: string): string {
  return createHmac("sha256", secret).update(`slip:${automationId}:${igsid}`).digest("base64url").replace(/[-_]/g, "").slice(0, 14);
}

export const SLIP_PARAM = "s";
export const REF_PARAM = "sn_ref";
const SLIP_SHAPE = /^[A-Za-z0-9]{8,32}$/;

export function isSlip(value: string | null | undefined): value is string {
  return typeof value === "string" && SLIP_SHAPE.test(value);
}

/** Put the slip on each tracked link's slug, so every place that builds `/r/<slug>` carries it. */
export function withSlip<T extends { slug: string }>(links: T[], slip: string): T[] {
  return links.map((link) => ({ ...link, slug: `${link.slug.split("?")[0]}?${SLIP_PARAM}=${slip}` }));
}

export type Utm = { source?: string | null; medium?: string | null; campaign?: string | null; content?: string | null; term?: string | null };
const UTM_KEYS = ["source", "medium", "campaign", "content", "term"] as const;

export function utmOf(url: string): Utm {
  try {
    const p = new URL(url).searchParams;
    return Object.fromEntries(UTM_KEYS.map((k) => [k, p.get(`utm_${k}`)])) as Utm;
  } catch {
    return {};
  }
}

export function utmSlug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

/**
 * The tags a campaign's links get when the link itself carries none. The
 * campaign's own utm_campaign / utm_content win; otherwise the keyword and the
 * campaign id. Pure.
 */
export function campaignUtmDefaults(c: {
  id: string;
  name: string;
  keywords: string[];
  utmCampaign?: string | null;
  utmContent?: string | null;
}): Utm {
  const keyword = c.keywords[0] ?? null;
  return {
    source: "instagram",
    medium: "dm",
    campaign: c.utmCampaign?.trim() || utmSlug(keyword ?? c.name),
    content: c.utmContent?.trim() || c.id,
    term: keyword ? utmSlug(keyword) : null,
  };
}

/**
 * Where a click is sent. Tags the owner already put on the link always win; a
 * missing utm field is filled from the campaign, so no link leaves untagged.
 * mailto:, tel: and anything that is not http(s) are returned untouched.
 */
export function decorateDestination(url: string, opts: { slip?: string | null; defaults?: Utm }): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return url;
  for (const key of UTM_KEYS) {
    const value = opts.defaults?.[key];
    if (value && !u.searchParams.get(`utm_${key}`)) u.searchParams.set(`utm_${key}`, value);
  }
  if (opts.slip && !u.searchParams.get(REF_PARAM)) u.searchParams.set(REF_PARAM, opts.slip);
  return u.toString();
}

/**
 * Instagram and Facebook fetch every link in a DM to draw its preview, and
 * scanners follow links before a person does. Counted as clicks they make
 * every sent note look opened. Known fetchers and HEAD requests are previews.
 */
const PREVIEW_AGENTS =
  /facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|instagram.*preview|whatsapp|twitterbot|slackbot|telegrambot|discordbot|linkedinbot|googlebot|bingbot|bot\b|crawler|spider|preview|headlesschrome|python-requests|curl\/|wget\/|go-http-client|okhttp/i;

export function isPreviewFetch(method: string, userAgent: string | null | undefined): boolean {
  if (method.toUpperCase() === "HEAD") return true;
  if (!userAgent || userAgent.trim() === "") return true;
  return PREVIEW_AGENTS.test(userAgent);
}
