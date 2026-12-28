import * as z from "zod";
import { prisma } from "@/lib/db/client";
import { conversionInput, recordConversion, refundConversion, refundInput } from "@/lib/spine/conversions";
import { FUNNEL_BY, funnelReport } from "@/lib/spine/funnel";
import { accountHealth } from "@/lib/spine/health";
import { identitiesOf } from "@/lib/spine/person";
import { journeyOf } from "@/lib/spine/provenance";
import { EVENT_TYPES } from "@/lib/spine/types";
import { needsYou, weekSentence, type TodayInput } from "@/lib/today";
import { CapabilityError, READ, UPDATE, defineCapability, json, q, type CapabilityContext } from "../core";
import * as stats from "../handlers/dashboard-stats";

/** The numbers and trails: what happened, to whom, from which post and keyword, and what it was worth. */

const DAY_MS = 86_400_000;
const daysBack = (days: number) => new Date(Date.now() - days * DAY_MS);

/** "all" means every account, the same as none given. */
const oneAccount = (id: string | undefined) => (id === "all" ? null : id);

/** The Today page's to-do list, led by agent proposals still waiting on a confirm. */
async function needsTheOwner(ctx: CapabilityContext, today: TodayInput) {
  const waiting = await prisma.heldAction.count({
    where: { workspaceId: ctx.workspaceId, status: "pending", expiresAt: { gt: new Date() } },
  });
  const needs = needsYou(today);
  if (waiting === 0) return needs;
  const proposal = {
    figure: String(waiting),
    text: `${waiting === 1 ? "agent proposal waits" : "agent proposals wait"} for a confirm.`,
    action: "Review",
    href: "/settings/agents",
  };
  return [proposal, ...needs];
}

/** The person to show, by their id or any name they are known by here; null when nobody matches. */
async function personFor(ctx: CapabilityContext, who: { person_id?: string; username?: string; email?: string; contact_id?: string; instagramAccountId?: string }) {
  if (who.person_id) return who.person_id;
  const names = identitiesOf({ username: who.username, email: who.email, igsid: who.contact_id, instagramAccountId: who.instagramAccountId });
  if (names.length === 0) throw new CapabilityError("invalid_input", "Give person_id, username, email, or contact_id with instagramAccountId.");
  const known = await prisma.personIdentity.findFirst({
    where: { workspaceId: ctx.workspaceId, OR: names.map(({ kind, value }) => ({ kind, value })) },
    select: { personId: true },
  });
  return known?.personId ?? null;
}

export const insightCapabilities = [
  defineCapability({
    name: "stats.get",
    tool: "get_stats",
    area: "Insights",
    title: "Dashboard numbers",
    description: "The numbers behind the Today page, from the event spine: week totals, 14 days of sends, top keywords, and the latest activity as threads (the comment or message that started each, with the reply, DMs, taps, follow checks, clicks and emails under it).",
    scope: "read",
    rest: { method: "GET", path: "/stats" },
    input: z.object({
      instagramAccountId: q().describe("An account id, or 'all'"),
      only: z.enum(["comments"]).optional().describe("'comments' for the plain list of comments, without the steps under each"),
    }),
    annotations: READ,
    handler: stats.GET,
  }),
  defineCapability({
    name: "summary.today",
    tool: "get_summary",
    area: "Insights",
    title: "What happened",
    description:
      "The Today page as data: one sentence for the week, the week's funnel numbers, and the list of things that need the owner (including agent proposals waiting on a confirm).",
    scope: "read",
    rest: { method: "GET", path: "/summary" },
    input: z.object({ instagramAccountId: q() }),
    annotations: READ,
    handler: async (ctx, input) => {
      const result = await stats.GET(ctx, input);
      if (result.kind !== "json" || result.status !== 200) return result;
      const today = (result.body as { data: TodayInput }).data;
      return json({
        success: true,
        data: {
          sentence: weekSentence(today),
          week: today.week,
          needs_you: await needsTheOwner(ctx, today),
          active_campaigns: today.activeAutomations,
        },
      });
    },
  }),
  defineCapability({
    name: "keywords.list",
    tool: "list_keywords",
    area: "Insights",
    title: "List keywords",
    description: "Every keyword that is listening, which campaign owns it, whether it is on, and its comments and notes in the last 30 days.",
    scope: "read",
    rest: { method: "GET", path: "/keywords" },
    input: z.object({ instagramAccountId: q() }),
    annotations: READ,
    handler: async (ctx, { instagramAccountId }) => {
      const [campaigns, lastMonth] = await Promise.all([
        prisma.automation.findMany({
          where: { workspaceId: ctx.workspaceId, deletedAt: null, ...(instagramAccountId ? { instagramAccountId } : {}) },
          select: { id: true, name: true, keywords: true, isActive: true, matchAnyPost: true, postUrl: true },
        }),
        funnelReport({ workspaceId: ctx.workspaceId, by: "keyword", since: daysBack(30), instagramAccountId }),
      ]);
      // The funnel groups keywords without regard to case.
      const countsFor = new Map(lastMonth.rows.map((row) => [row.key.toLowerCase(), row]));
      const keywords = campaigns.flatMap((campaign) =>
        campaign.keywords.map((keyword) => {
          const counts = countsFor.get(keyword.toLowerCase());
          return {
            keyword,
            campaign_id: campaign.id,
            campaign: campaign.name,
            active: campaign.isActive,
            post: campaign.matchAnyPost ? "any post" : campaign.postUrl,
            comments_30d: counts?.matched ?? 0,
            notes_sent_30d: counts?.dms ?? 0,
          };
        })
      );
      return json({ success: true, data: keywords });
    },
  }),
  defineCapability({
    name: "funnel.get",
    tool: "get_funnel",
    area: "Insights",
    title: "Funnel by post, keyword, campaign, partner or link",
    description:
      "How many people reached each step, and what they were worth: comments, matched, public replies, DMs, link clicks, emails, leads, customers, revenue and the products bought. Grouped by post, keyword, campaign, partner or utm_content. Counts are people, not rows; link previews fetched by Instagram are not clicks. Leads, customers and revenue come from record_conversion, less refund_conversion. revenue holds one amount per currency, never converted; revenue_cents is null when currencies are mixed. By post, each row also names its keywords, and reach=true adds the post's own reach, saves and shares, read from Instagram now (the first 50 posts).",
    scope: "read",
    rest: { method: "GET", path: "/funnel" },
    input: z.object({
      by: z.enum(FUNNEL_BY).default("keyword"),
      days: z.coerce.number().int().min(1).max(365).default(30),
      instagramAccountId: q(),
      reach: z.enum(["true", "false"]).optional(),
    }),
    annotations: { ...READ, openWorldHint: true },
    handler: async (ctx, { by, days, instagramAccountId, reach }) => {
      const report = await funnelReport({
        workspaceId: ctx.workspaceId,
        by,
        since: daysBack(days),
        instagramAccountId: oneAccount(instagramAccountId),
        ...(reach === "true" ? { reach: true } : {}),
      });
      return json({ success: true, data: report });
    },
  }),
  defineCapability({
    name: "journey.get",
    tool: "get_journey",
    area: "Insights",
    title: "One person's journey",
    description:
      "Everything one person did and got, newest first, with the post, keyword, campaign, partner and tags behind each step. Find them by person_id, username, email, or contact_id with instagramAccountId.",
    scope: "read",
    rest: { method: "GET", path: "/journey" },
    input: z.object({ person_id: q(), username: q(), email: q(), contact_id: q(), instagramAccountId: q() }),
    annotations: READ,
    handler: async (ctx, input) => {
      const personId = await personFor(ctx, input);
      if (!personId) throw new CapabilityError("not_found", "Nobody by that name has commented, written or converted yet.");
      return json({ success: true, data: await journeyOf(ctx.workspaceId, personId) });
    },
  }),
  defineCapability({
    name: "events.list",
    tool: "list_events",
    area: "Insights",
    title: "The event trail",
    description: `Every recorded event, newest first: who did it, how we learned it, and what it came from. Types: ${EVENT_TYPES.join(", ")}.`,
    scope: "read",
    rest: { method: "GET", path: "/events" },
    input: z.object({
      type: z.enum(EVENT_TYPES).optional(),
      campaign_id: q(),
      post_id: q(),
      instagramAccountId: q(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
    }),
    annotations: READ,
    handler: async (ctx, input) => {
      const account = oneAccount(input.instagramAccountId);
      const events = await prisma.journeyEvent.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          ...(input.type ? { type: input.type } : {}),
          ...(input.campaign_id ? { automationId: input.campaign_id } : {}),
          ...(input.post_id ? { mediaId: input.post_id } : {}),
          ...(account ? { instagramAccountId: account } : {}),
        },
        orderBy: { occurredAt: "desc" },
        take: input.limit,
      });
      return json({ success: true, data: events });
    },
  }),
  defineCapability({
    name: "conversions.record",
    tool: "record_conversion",
    area: "Insights",
    title: "Report a conversion",
    description:
      "Tell Slipnote what happened after the click: an email signup, a lead, a booking or a purchase. Pass the sn_ref the visitor arrived with as ref (or their email), your own id for the fact as external_id, and for a purchase value_cents, currency and what was bought (name, or products for several). The same source and external_id twice is recorded once. This is what puts leads and revenue on a post and a keyword.",
    scope: "write",
    rest: { method: "POST", path: "/conversions" },
    input: conversionInput,
    annotations: UPDATE,
    handler: async (ctx, input) => {
      const reporter = ctx.actor.kind === "agent" ? (`agent:${ctx.actor.agent}` as const) : "owner";
      return json({ success: true, data: await recordConversion(ctx.workspaceId, input, reporter) });
    },
  }),
  defineCapability({
    name: "conversions.refund",
    tool: "refund_conversion",
    area: "Insights",
    title: "Report a refund",
    description:
      "Lower a purchase reported with record_conversion, by the same source and external_id. Leave value_cents out to refund all that is left of it, or give the part paid back with your own refund_id. The same refund twice is recorded once, and refunds can never be more than the sale. The sale stays in the trail; the funnel shows it less its refunds, and a fully refunded buyer no longer counts as a customer. Moves no money.",
    scope: "write",
    rest: { method: "POST", path: "/conversions/refund" },
    input: refundInput,
    annotations: UPDATE,
    handler: async (ctx, input) => {
      const reporter = ctx.actor.kind === "agent" ? (`agent:${ctx.actor.agent}` as const) : "owner";
      return json({ success: true, data: await refundConversion(ctx.workspaceId, input, reporter) });
    },
  }),
  defineCapability({
    name: "accounts.health",
    tool: "check_connection",
    area: "Accounts",
    title: "Is this account really connected?",
    description:
      "Asks Instagram now whether it accepts our sign-in and will send this account's comments and messages, and reports the last event that actually arrived. proven, unproven (never received anything since connecting) or broken, with the next step.",
    scope: "read",
    rest: { method: "GET", path: "/accounts/{id}/health" },
    input: z.object({ id: z.string().min(1) }),
    annotations: { ...READ, openWorldHint: true },
    handler: async (ctx, { id }) => {
      const health = await accountHealth(ctx.workspaceId, id);
      if (!health) throw new CapabilityError("not_found", "No such account in this workspace.");
      return json({ success: true, data: health });
    },
  }),
];
