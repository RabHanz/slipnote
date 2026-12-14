import type { Job } from "bullmq";
import { prisma } from "@/lib/db/client";
import { sendDirectMessage } from "@/lib/meta/client";
import { getLastInbound, isAutomationPaused } from "@/lib/contacts";
import { msUntilAllowed, sendHoursOf } from "@/lib/messaging/send-hours";
import { windowFromLastInbound } from "@/lib/messaging/window";
import { renderMessageWithoutLink } from "@/lib/tracking/message";
import { FOLLOWUP_JOB_NAME, getDMQueue, type ProcessFollowUpJob } from "../client";
import { sendFiles } from "./messages";
import { formatError, LOG, readToken } from "./shared";

/** One message of a campaign's sequence after the first follow-up (`followUpSteps`). */
type FollowUpStep = { delayMinutes: number; message: string; attachments?: unknown };

const minutes = (n: number) => Math.max(0, n) * 60_000;

/**
 * Start a campaign's follow-up sequence for someone who just got its link:
 * step 0 is the campaign's first follow-up, after its own delay. The job id is
 * deterministic, so repeat taps make one sequence per person, not several.
 */
export async function startFollowUps(
  campaign: {
    id: string;
    followUpEnabled: boolean;
    followUpMessage: string | null;
    followUpDelayMinutes: number;
    instagramAccount: { instagramId: string };
  },
  userId: string,
  commenterName: string | null
): Promise<void> {
  if (!campaign.followUpEnabled || !campaign.followUpMessage?.trim()) return;
  const job: ProcessFollowUpJob = {
    instagramAccountId: campaign.instagramAccount.instagramId,
    userId,
    automationId: campaign.id,
    commenterName,
    step: 0,
    sentAfter: new Date().toISOString(),
  };
  await getDMQueue().add(FOLLOWUP_JOB_NAME, job, {
    delay: minutes(campaign.followUpDelayMinutes ?? 0),
    jobId: `followup_${campaign.id}_${userId}`,
  });
}

/**
 * Send one scheduled follow-up, then schedule the next step. Stops when the
 * person has written since the previous message (if the campaign says so) and
 * never sends outside Instagram's 24-hour window.
 */
export async function processFollowUp(job: Job<ProcessFollowUpJob>): Promise<void> {
  const { instagramAccountId, userId, automationId, commenterName, sentAfter } = job.data;
  const step = job.data.step ?? 0;

  if (await isAutomationPaused(instagramAccountId, userId)) return;

  const campaign = await prisma.automation.findFirst({
    where: { id: automationId, isActive: true },
    include: { instagramAccount: true },
  });
  if (
    !campaign ||
    !campaign.followUpEnabled ||
    !campaign.followUpMessage?.trim() ||
    campaign.instagramAccount.instagramId !== instagramAccountId ||
    !campaign.instagramAccount.accessToken
  ) {
    return;
  }

  const steps = (campaign.followUpSteps as FollowUpStep[] | null) ?? [];
  const current = step === 0 ? { message: campaign.followUpMessage, attachments: campaign.followUpAttachments } : steps[step - 1];
  if (!current?.message?.trim()) return;

  const lastInbound = await getLastInbound(instagramAccountId, userId);
  if (campaign.followUpStopOnReply && sentAfter && lastInbound && lastInbound > new Date(sentAfter)) {
    return; // They wrote back: the sequence is over.
  }
  // Jobs from before contacts were recorded have no lastInbound; the old
  // single follow-up still goes, and Meta enforces the window itself.
  if (lastInbound && !windowFromLastInbound(lastInbound).open) {
    console.log(`${LOG} Follow-up skipped: the 24-hour window has closed`);
    return;
  }
  if (await waitForSendHours(job, campaign, lastInbound)) return;

  const accessToken = readToken(campaign.instagramAccount.accessToken);
  if (accessToken === null) return;
  const igId = campaign.instagramAccount.instagramId;

  try {
    const text = renderMessageWithoutLink({ message: current.message, commenterName: commenterName ?? null });
    await sendDirectMessage(accessToken, igId, userId, text);
  } catch (error) {
    // The window or the person's settings refused it; the rest of the sequence would be refused too.
    console.log(`${LOG} Failed to send follow-up message:`, formatError(error));
    return;
  }
  await sendFiles(accessToken, igId, userId, current.attachments, "follow-up");

  const next = steps[step];
  if (!next) return;
  await getDMQueue().add(
    FOLLOWUP_JOB_NAME,
    { ...job.data, step: step + 1, sentAfter: new Date().toISOString() },
    { delay: minutes(next.delayMinutes), jobId: `followup_${campaign.id}_${userId}_${step + 1}` }
  );
}

/**
 * Outside the campaign's send hours the follow-up waits for them: it is queued
 * again for when they open, or dropped when they open only after the 24-hour
 * window has closed. True when the job must stop here.
 */
async function waitForSendHours(
  job: Job<ProcessFollowUpJob>,
  campaign: Parameters<typeof sendHoursOf>[0] & { id: string },
  lastInbound: Date | null
): Promise<boolean> {
  const hours = sendHoursOf(campaign);
  const now = Date.now();
  const waitMs = hours ? msUntilAllowed(hours, now) : 0;
  if (waitMs === 0) return false;
  if (lastInbound && !windowFromLastInbound(lastInbound, now + waitMs).open) {
    console.log(`${LOG} Follow-up skipped: the send hours open after the 24-hour window closes`);
    return true;
  }
  const { userId, step = 0 } = job.data;
  await getDMQueue().add(FOLLOWUP_JOB_NAME, job.data, {
    delay: waitMs,
    // Unique per wait: BullMQ keeps finished jobs, and a repeated id would swallow the next wait.
    jobId: `followup_${campaign.id}_${userId}_${step}_hours_${now}`,
  });
  return true;
}
