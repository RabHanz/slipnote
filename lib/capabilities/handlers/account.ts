import { json, type CapabilityContext, type Input } from "@/lib/capabilities/core";
import { assertPublicUrl } from "@/lib/net/public-url";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getWorkspaceInstagramAccount } from "@/lib/instagram-accounts";
import {
  deleteIceBreakers,
  deletePersistentMenu,
  getIceBreakers,
  setPersistentMenu,
  MetaApiError,
  plainMetaError,
  setIceBreakers,
} from "@/lib/meta/client";
import { decryptToken, encryptToken } from "@/lib/meta/oauth";
import { legacyKnowledgeUrl, setLegacyKnowledgeUrl } from "@/lib/knowledge/sources";
import { ownerChain } from "@/lib/person/actor";
import { smartModelConfigured } from "@/lib/smart/llm";
import { PLAN_REQUIRED_STATUS, planRequiredBody, workspaceHas } from "@/lib/entitlements";



export const iceBreakerSchema = z.object({
  question: z.string().trim().min(1).max(80),
  answer: z.string().trim().min(1).max(1000),
});

// A menu item either answers in the chat or opens a link.
export const menuItemSchema = z
  .object({
    title: z.string().trim().min(1).max(30),
    answer: z.string().trim().max(1000).optional(),
    url: z.union([z.string().url(), z.literal("")]).optional(),
  })
  .refine((m) => Boolean(m.answer) !== Boolean(m.url), {
    message: "Each menu item needs either an answer or a link",
  });

export const patchSchema = z.object({
  persistentMenu: z.array(menuItemSchema).max(5).optional(),
  defaultReplyMessage: z.string().max(1000).nullable().optional(),
  smartDmAnswersEnabled: z.boolean().optional(),
  knowledgeUrl: z.union([z.string().url().startsWith("https://"), z.literal("")]).nullable().optional(),
  escalationReply: z.enum(["partial", "hold", "handoff"]).optional(),
  capiDatasetId: z.union([z.string().regex(/^\d{5,30}$/, "The dataset id is a number from Events Manager"), z.literal("")]).nullable().optional(),
  capiAccessToken: z.string().max(500).nullable().optional(),
  excludedPostCodes: z.array(z.string().trim().regex(/^[\w-]{5,20}$/, "Use the code from the post's link")).max(50).optional(),
  outgoingWebhookUrl: z.union([z.string().url().startsWith("https://"), z.literal("")]).nullable().optional(),
  brandVoice: z.string().max(4000).nullable().optional(),
  smartProvider: z.enum(["gemini", "claude"]).optional(),
  smartDailyLimit: z.number().int().min(0).max(10000).optional(),
  welcomeMessageEnabled: z.boolean().optional(),
  welcomeMessage: z.string().max(1000).nullable().optional(),
  followThanksEnabled: z.boolean().optional(),
  followThanksMessage: z.string().max(1000).nullable().optional(),
  /** Owner only: an agent key may never switch on the unofficial feed (account risk). */
  unofficialFollowerFeedEnabled: z.boolean().optional(),
  iceBreakers: z.array(iceBreakerSchema).max(4).optional(),
  leadEmailFromName: z.string().max(80).nullable().optional(),
  leadEmailLogoUrl: z.union([z.string().url(), z.literal("")]).nullable().optional(),
  leadEmailColor: z
    .union([z.string().regex(/^#[0-9a-f]{6}$/i), z.literal("")])
    .nullable()
    .optional(),
});

const SELECT = {
  id: true,
  username: true,
  instagramId: true,
  accessToken: true,
  brandVoice: true,
  smartProvider: true,
  smartDailyLimit: true,
  welcomeMessageEnabled: true,
  welcomeMessage: true,
  followThanksEnabled: true,
  followThanksMessage: true,
  unofficialFollowerFeedEnabled: true,
  iceBreakers: true,
  persistentMenu: true,
  outgoingWebhookUrl: true,
  defaultReplyMessage: true,
  capiDatasetId: true,
  capiAccessToken: true,
  excludedPostCodes: true,
  smartDmAnswersEnabled: true,
  escalationReply: true,
  leadEmailFromName: true,
  leadEmailLogoUrl: true,
  leadEmailColor: true,
} as const;

async function readLive(accessToken: string, igUserId: string) {
  try {
    return { live: await getIceBreakers(decryptToken(accessToken), igUserId), liveError: null };
  } catch (error) {
    return {
      live: null,
      liveError: plainMetaError(error, "Could not read from Instagram"),
    };
  }
}

async function load(workspaceId: string, id: string) {
  const owned = await getWorkspaceInstagramAccount(workspaceId, id);
  if (!owned || owned.id !== id) return null;
  return prisma.instagramAccount.findUnique({ where: { id }, select: SELECT });
}

function view(account: NonNullable<Awaited<ReturnType<typeof load>>>) {
  const { accessToken: _token, capiAccessToken, ...rest } = account;
  void _token;
  return {
    ...rest,
    capiConnected: Boolean(capiAccessToken),
    smartModelReady: smartModelConfigured(),
    claudeAvailable: Boolean(process.env.ANTHROPIC_API_KEY),
  };
}

// One account's message setup: voice, welcome message, ice breakers, lead email.
export async function GET(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;
  const { id } = input;
  const account = await load(workspaceId, id);
  if (!account) {
    return json({ success: false, error: "Not found" }, { status: 404 });
  }
  const live = await readLive(account.accessToken, account.instagramId);
  return json({ success: true, data: { ...view(account), knowledgeUrl: await legacyKnowledgeUrl(account.id), ...live } });
}

export async function PATCH(ctx: CapabilityContext, input: Input) {
  const workspaceId = ctx.workspaceId;
  const { id } = input;
  const account = await load(workspaceId, id);
  if (!account) {
    return json({ success: false, error: "Not found" }, { status: 404 });
  }
  const parsed = patchSchema.safeParse(input);
  if (!parsed.success) {
    return json(
      { success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }
  const { iceBreakers, persistentMenu, capiAccessToken, knowledgeUrl, ...fields } = parsed.data;
  if (fields.unofficialFollowerFeedEnabled === true && ctx.actor.kind !== "person") {
    return json(
      {
        success: false,
        error: "Only the account owner can switch on the unofficial follower feed, in Settings. It carries account risk.",
      },
      { status: 403 }
    );
  }

  if (persistentMenu) {
    try {
      const token = decryptToken(account.accessToken);
      if (persistentMenu.length === 0) await deletePersistentMenu(token, account.instagramId);
      else
        await setPersistentMenu(
          token,
          account.instagramId,
          persistentMenu.map((m, i) =>
            m.url
              ? { type: "web_url" as const, title: m.title, url: m.url }
              : { type: "postback" as const, title: m.title, payload: `menu:${i}` }
          )
        );
    } catch (error) {
      return json(
        {
          success: false,
          error: `Instagram did not accept the menu: ${plainMetaError(error, "unknown error")}`,
        },
        { status: 502 }
      );
    }
  }

  // Instagram first: if it refuses the questions, nothing is saved half-way.
  if (iceBreakers) {
    try {
      const token = decryptToken(account.accessToken);
      if (iceBreakers.length === 0) {
        await deleteIceBreakers(token, account.instagramId);
      } else {
        await setIceBreakers(
          token,
          account.instagramId,
          iceBreakers.map((b, i) => ({ question: b.question, payload: `icebreaker:${i}` }))
        );
      }
    } catch (error) {
      return json(
        {
          success: false,
          error:
            error instanceof MetaApiError
              ? `Instagram did not accept the questions: ${error.message}`
              : "Instagram did not accept the questions.",
        },
        { status: 502 }
      );
    }
  }

  if (fields.outgoingWebhookUrl && !(await workspaceHas(workspaceId, "integrations"))) {
    return json(planRequiredBody("integrations"), { status: PLAN_REQUIRED_STATUS });
  }
  if (fields.outgoingWebhookUrl) {
    const unsafe = await assertPublicUrl(fields.outgoingWebhookUrl).then(() => null, (e: Error) => e.message);
    if (unsafe) return json({ success: false, error: unsafe }, { status: 400 });
  }
  const updated = await prisma.instagramAccount.update({
    where: { id },
    data: {
      ...fields,
      ...(fields.leadEmailLogoUrl === "" ? { leadEmailLogoUrl: null } : {}),
      ...(fields.leadEmailColor === "" ? { leadEmailColor: null } : {}),
      ...(iceBreakers ? { iceBreakers } : {}),
      ...(persistentMenu ? { persistentMenu } : {}),
      ...(fields.outgoingWebhookUrl === "" ? { outgoingWebhookUrl: null } : {}),
      ...(fields.capiDatasetId === "" ? { capiDatasetId: null } : {}),
      // The token is write-only: stored encrypted, never sent back.
      ...(capiAccessToken !== undefined ? { capiAccessToken: capiAccessToken?.trim() ? encryptToken(capiAccessToken.trim()) : null } : {}),
    },
    select: SELECT,
  });
  if (knowledgeUrl !== undefined) {
    const unsafe = knowledgeUrl ? await assertPublicUrl(knowledgeUrl).then(() => null, (e: Error) => e.message) : null;
    if (unsafe) return json({ success: false, error: unsafe }, { status: 400 });
    await setLegacyKnowledgeUrl(workspaceId, id, knowledgeUrl || null, ownerChain(ctx.actor, ctx.userId));
  }
  const live = await readLive(updated.accessToken, updated.instagramId);
  return json({ success: true, data: { ...view(updated), knowledgeUrl: await legacyKnowledgeUrl(id), ...live } });
}
