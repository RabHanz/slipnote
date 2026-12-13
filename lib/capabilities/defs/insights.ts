import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { needsYou, weekSentence, type TodayInput } from "@/lib/today";
import { conversionInput, recordConversion } from "@/lib/spine/conversions";
import { EVENT_TYPES } from "@/lib/spine/types";
import { FUNNEL_BY, funnelReport } from "@/lib/spine/funnel";
import { accountHealth } from "@/lib/spine/health";
import { identitiesOf } from "@/lib/spine/person";
import { journeyOf } from "@/lib/spine/provenance";
import { CapabilityError, READ, UPDATE, defineCapability, json, q } from "../core";
import * as stats from "../handlers/dashboard-stats";

const DAY = 86_400_000;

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
      const data = (result.body as { data: TodayInput }).data;
      const holds = await prisma.heldAction.count({
        where: { workspaceId: ctx.workspaceId, status: "pending", expiresAt: { gt: new Date() } },
      });
      const needs = needsYou(data);
      if (holds > 0) {
        needs.unshift({
          figure: String(holds),
          text: `${holds === 1 ? "agent proposal waits" : "agent proposals wait"} for a confirm.`,
          action: "Review",
          href: "/settings/agents",
        });
      }
      return json({
        success: true,
        data: { sentence: weekSentence(data), week: data.week, needs_you: needs, active_campaigns: data.activeAutomations },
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
    handler: async (ctx, input) => {
      const [campaigns, f] = await Promise.all([
        prisma.automation.findMany({
          where: { workspaceId: ctx.workspaceId, deletedAt: null, ...(input.instagramAccountId ? { instagramAccountId: input.instagramAccountId } : {}) },
          select: { id: true, name: true, keywords: true, isActive: true, matchAnyPost: true, postUrl: true },
        }),
        funnelReport({ workspaceId: ctx.workspaceId, by: "keyword", since: new Date(Date.now() - 30 * DAY), instagramAccountId: input.instagramAccountId }),
      ]);
      const counts = new Map(f.rows.map((k) => [k.key.toLowerCase(), k]));
      const rows = campaigns.flatMap((c) =>
        c.keywords.map((word) => ({
          keyword: word,
          campaign_id: c.id,
          campaign: c.name,
          active: c.isActive,
          post: c.matchAnyPost ? "any post" : c.postUrl,
          comments_30d: counts.get(word.toLowerCase())?.matched ?? 0,
          notes_sent_30d: counts.get(word.toLowerCase())?.dms ?? 0,
        }))
      );
      return json({ success: true, data: rows });
    },
  }),
  defineCapability({
    name: "funnel.get",
    tool: "get_funnel",
    area: "Insights",
    title: "Funnel by post, keyword, campaign, partner or link",
    description:
      "How many people reached each step, and what they were worth: comments, matched, public replies, DMs, link clicks, emails, leads, customers, revenue. Grouped by post, keyword, campaign, partner or utm_content. Counts are people, not rows; link previews fetched by Instagram are not clicks. Leads, customers and revenue come from record_conversion.",
    scope: "read",
    rest: { method: "GET", path: "/funnel" },
    input: z.object({
      by: z.enum(FUNNEL_BY).default("keyword"),
      days: z.coerce.number().int().min(1).max(365).default(30),
      instagramAccountId: q(),
    }),
    annotations: READ,
    handler: async (ctx, input) =>
      json({
        success: true,
        data: await funnelReport({
          workspaceId: ctx.workspaceId,
          by: input.by,
          since: new Date(Date.now() - input.days * DAY),
          instagramAccountId: input.instagramAccountId === "all" ? null : input.instagramAccountId,
        }),
      }),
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
      let personId = input.person_id ?? null;
      if (!personId) {
        const ids = identitiesOf({ username: input.username, email: input.email, igsid: input.contact_id, instagramAccountId: input.instagramAccountId });
        if (ids.length === 0) throw new CapabilityError("invalid_input", "Give person_id, username, email, or contact_id with instagramAccountId.");
        const held = await prisma.personIdentity.findFirst({
          where: { workspaceId: ctx.workspaceId, OR: ids.map((i) => ({ kind: i.kind, value: i.value })) },
          select: { personId: true },
        });
        personId = held?.personId ?? null;
      }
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
    handler: async (ctx, input) =>
      json({
        success: true,
        data: await prisma.journeyEvent.findMany({
          where: {
            workspaceId: ctx.workspaceId,
            ...(input.type ? { type: input.type } : {}),
            ...(input.campaign_id ? { automationId: input.campaign_id } : {}),
            ...(input.post_id ? { mediaId: input.post_id } : {}),
            ...(input.instagramAccountId && input.instagramAccountId !== "all" ? { instagramAccountId: input.instagramAccountId } : {}),
          },
          orderBy: { occurredAt: "desc" },
          take: input.limit,
        }),
      }),
  }),
  defineCapability({
    name: "conversions.record",
    tool: "record_conversion",
    area: "Insights",
    title: "Report a conversion",
    description:
      "Tell Slipnote what happened after the click: an email signup, a lead, a booking or a purchase. Pass the sn_ref the visitor arrived with as ref (or their email), your own id for the fact as external_id, and value_cents for a purchase. The same source and external_id twice is recorded once. This is what puts leads and revenue on a post and a keyword.",
    scope: "write",
    rest: { method: "POST", path: "/conversions" },
    input: conversionInput,
    annotations: UPDATE,
    handler: async (ctx, input) =>
      json({
        success: true,
        data: await recordConversion(ctx.workspaceId, input, ctx.actor.kind === "agent" ? `agent:${ctx.actor.agent}` : "owner"),
      }),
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
    handler: async (ctx, input) => {
      const health = await accountHealth(ctx.workspaceId, input.id);
      if (!health) throw new CapabilityError("not_found", "No such account in this workspace.");
      return json({ success: true, data: health });
    },
  }),
];
