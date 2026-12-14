import { prisma } from "@/lib/db/client";
import { sendDirectMessage } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { setAwaitingLead, tagContact, type AwaitingLead } from "@/lib/contacts";
import { sendLeadEmail } from "@/lib/email/lead-resource";
import { pushLead } from "@/lib/integrations";
import { extractLead, LEAD_RETRY, leadKindOf, type LeadKind } from "@/lib/leads";
import { recordEvent, settleSpine } from "@/lib/spine/record";
import { issueSlip } from "@/lib/spine/slip";
import { renderMessageWithoutLink } from "@/lib/tracking/message";
import { linkButtons } from "./messages";
import { afterReveal, sendReveal } from "./reveal";
import { CAMPAIGN_INCLUDE, formatError, knownName, type Campaign } from "./shared";

/**
 * They typed something while we wait for their email or phone. A miss gets
 * one more ask; a second miss still gets the link, so nobody is trapped.
 */
export async function handleLeadAnswer(
  instagramAccountId: string,
  senderId: string,
  text: string,
  awaiting: AwaitingLead
): Promise<void> {
  const campaign = await prisma.automation.findFirst({
    where: { id: awaiting.automationId, isActive: true },
    include: CAMPAIGN_INCLUDE,
  });
  if (!campaign?.instagramAccount.accessToken) return;
  const accessToken = decryptToken(campaign.instagramAccount.accessToken);
  const kind = leadKindOf(campaign.leadCaptureType);
  const commenterName = await knownName(campaign.id, senderId);
  const value = extractLead(kind, text);

  if (!value && awaiting.attempts < 1) {
    await sendDirectMessage(accessToken, instagramAccountId, senderId, LEAD_RETRY[kind]);
    await setAwaitingLead(campaign.instagramAccountId, senderId, campaign.id, awaiting.attempts + 1);
    return;
  }

  await setAwaitingLead(campaign.instagramAccountId, senderId, null);
  const leadId = value ? await storeLead(campaign, senderId, commenterName, kind, value) : null;

  const slipped = await issueSlip(campaign, senderId);
  await sendReveal(accessToken, slipped, senderId, commenterName, "lead capture");
  await afterReveal(accessToken, slipped, senderId, commenterName);

  // The same link by email, in the account's look (Director, 17 Nov 2026).
  if (value && kind === "email" && leadId && campaign.trackedLinks.length > 0) {
    await emailTheLink(campaign, value, leadId, commenterName);
  }
}

/** Save the lead, tag the person, push it to the owner's tools and record it once. Returns the lead's id. */
async function storeLead(
  campaign: Campaign,
  igsid: string,
  username: string | null,
  kind: LeadKind,
  value: string
): Promise<string> {
  const accountRowId = campaign.instagramAccountId;
  const lead = await prisma.lead.upsert({
    where: { instagramAccountId_igsid_kind_value: { instagramAccountId: accountRowId, igsid, kind, value } },
    create: { workspaceId: campaign.workspaceId, instagramAccountId: accountRowId, automationId: campaign.id, igsid, username, kind, value },
    update: {},
  });
  await tagContact(accountRowId, igsid, campaign.addTags ?? [], { [kind]: value }).catch(() => undefined);
  await pushLead({
    workspaceId: campaign.workspaceId,
    instagramAccountRowId: accountRowId,
    instagramUserId: campaign.instagramAccount.instagramId,
    igsid,
    username,
    kind,
    value,
    campaignName: campaign.name,
  });
  // Recorded once per lead; the spine publishes lead.captured and lead_captured with the whole chain behind it.
  await settleSpine();
  await recordEvent({
    workspaceId: campaign.workspaceId,
    type: "lead.captured",
    key: `lead:${lead.id}`,
    occurredAt: new Date(),
    actor: "person",
    origin: "worker",
    instagramAccountId: accountRowId,
    automationId: campaign.id,
    igsid,
    username,
    ...(kind === "email" ? { email: value } : { phone: value }),
    data: { kind, value, lead_id: lead.id },
  });
  return lead.id;
}

/** Email the campaign's links to the lead. A failure is an owner-facing warning, never a failed job: the DM already went. */
async function emailTheLink(campaign: Campaign, to: string, leadId: string, commenterName: string | null): Promise<void> {
  const account = campaign.instagramAccount;
  try {
    await sendLeadEmail({
      to,
      fromName: account.leadEmailFromName || `@${account.username}`,
      logoUrl: account.leadEmailLogoUrl,
      color: account.leadEmailColor,
      heading: "Here's what you asked for",
      body:
        renderMessageWithoutLink({ message: campaign.dmMessage, commenterName }) ||
        "Thanks for reaching out on Instagram. Here is your link.",
      links: linkButtons(campaign.trackedLinks, campaign.linkButtonLabel).map((b) => ({ label: b.title, url: b.url })),
      accountUsername: account.username,
    });
    await prisma.lead.update({ where: { id: leadId }, data: { emailSentAt: new Date() } });
  } catch (error) {
    await prisma.operationalEvent
      .create({
        data: {
          workspaceId: campaign.workspaceId,
          source: "WORKER",
          level: "WARNING",
          message: `Lead email not sent: ${formatError(error)}`,
        },
      })
      .catch(() => {});
  }
}
