import { prisma } from "@/lib/db/client";
import { tagContact } from "@/lib/contacts";
import { withCampaignEntitlements } from "@/lib/entitlements";
import { applyFreeWindow, hasFreeWindow, type FreeWindowCampaign } from "@/lib/free-window";
import { formatError, LOG, postInfo, readToken, type PostInfo } from "./shared";

/** Smart replies on every comment, no keywords: talks in public, never DMs. */
export function isEngagement(c: { keywords: string[]; smartRepliesEnabled: boolean; matchAnyWord: boolean }): boolean {
  return c.keywords.length === 0 && c.smartRepliesEnabled && !c.matchAnyWord;
}

type ArmedAhead = { postsAfter?: Date | null; captionMustHaveKeyword?: boolean | null; keywords: string[] };

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A campaign armed ahead of its post: the post must be newer than postsAfter
 * and, when asked, carry one of the keywords in its caption. Unknown post: no.
 */
export function postFits(campaign: ArmedAhead, post: Pick<PostInfo, "caption" | "timestamp">): boolean {
  if (campaign.postsAfter) {
    const postedAt = Date.parse(post.timestamp);
    if (Number.isNaN(postedAt) || postedAt < campaign.postsAfter.getTime()) return false;
  }
  if (campaign.captionMustHaveKeyword) {
    const caption = post.caption.toLowerCase();
    const inCaption = campaign.keywords.some((k) => new RegExp(`\\b${escapeRegExp(k.toLowerCase())}\\b`).test(caption));
    if (!inCaption) return false;
  }
  return true;
}

/** postFits for a comment's post, read only when the campaign is armed ahead; an unreadable token never fits. */
export async function postFitsCampaign(
  campaign: ArmedAhead & { instagramAccount: { accessToken: string } },
  mediaId: string
): Promise<boolean> {
  if (!campaign.postsAfter && !campaign.captionMustHaveKeyword) return true;
  const token = readToken(campaign.instagramAccount.accessToken);
  if (token === null) return false;
  return postFits(campaign, await postInfo(token, mediaId));
}

/** The campaign's DM as of now: free (with {{left}}/{{deadline}} filled) or, once the window closed, the paid one. */
async function withFreeWindow<T extends FreeWindowCampaign & { id: string }>(campaign: T): Promise<T> {
  if (!hasFreeWindow(campaign)) return campaign;
  // shortcut: counts every sent DM of the campaign (opening DMs too), so a cap can close one claim early.
  const sent =
    campaign.freeClaimsCap == null ? 0 : await prisma.dmLog.count({ where: { automationId: campaign.id, status: "SENT" } });
  return applyFreeWindow(campaign, sent);
}

/** A/B: the main DM or one of its versions, at random. Variant 0 is the main one. */
export function pickVariant<T extends { dmMessage: string; dmMessageVariants?: string[] | null }>(
  automation: T,
  random: () => number = Math.random
): { automation: T; variant: number } {
  const versions = [automation.dmMessage, ...(automation.dmMessageVariants ?? []).filter((v) => v.trim())];
  const variant = Math.min(versions.length - 1, Math.floor(random() * versions.length));
  return { automation: { ...automation, dmMessage: versions[variant] }, variant };
}

type Runnable = FreeWindowCampaign & {
  id: string;
  workspaceId: string;
  smartRepliesEnabled: boolean;
  smartPublicReplyEnabled?: boolean | null;
  dmMessage: string;
  dmMessageVariants?: string[] | null;
};

/**
 * The version of a campaign this send uses: its free-window DM, with the
 * features the plan lacks switched off, then one A/B version picked.
 */
export async function versionToSend<T extends Runnable>(campaign: T): Promise<{ automation: T; variant: number }> {
  return pickVariant(await withCampaignEntitlements(await withFreeWindow(campaign)));
}

/** After a DM went: tag the person. Never throws. */
export async function afterSent(
  campaign: { instagramAccountId: string; addTags?: string[] | null; removeTags?: string[] | null },
  igsid: string
): Promise<void> {
  // dm_sent is published by the event spine when the delivery log records the send (lib/spine/publish.ts).
  if (!campaign.addTags?.length && !campaign.removeTags?.length) return;
  try {
    await tagContact(campaign.instagramAccountId, igsid, campaign.addTags ?? [], undefined, campaign.removeTags ?? []);
  } catch (error) {
    console.log(`${LOG} Tags not saved:`, formatError(error));
  }
}
