/**
 * The one Redis connection and the one job queue ("dm-processing") that the
 * web app fills and the worker drains. Everything a campaign does in reply to
 * Instagram (a comment, a DM, a button tap, a timed follow-up) is a job here.
 */
import { Queue } from "bullmq";
import Redis from "ioredis";
import type { WebhookTouchEvent } from "@/lib/meta/webhook";

let redis: Redis | null = null;
let dmQueue: Queue<DmQueueJob> | null = null;

export function getRedisConnection(): Redis {
  // BullMQ needs maxRetriesPerRequest: null so its blocking commands never time out.
  redis ??= new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
  return redis;
}

export function getDMQueue(): Queue<DmQueueJob> {
  dmQueue ??= new Queue<DmQueueJob>("dm-processing", {
    connection: getRedisConnection(),
    defaultJobOptions: {
      removeOnComplete: { count: 1000 },
      // Comment job ids are fixed (comment_<account>_<comment>), so a failed
      // job kept in Redis would stop the polling sweep from ever queueing that
      // comment again. Dropping it after five minutes lets a later sweep retry
      // once a passing failure (say, Instagram's rate limit) is over; DmLog
      // keeps the failure itself.
      removeOnFail: { age: 300, count: 2000 },
      attempts: 3,
      backoff: { type: "custom" }, // the worker's backoffStrategy decides the wait
    },
  });
  return dmQueue;
}

// ─── Jobs ─────────────────────────────────────────────────────────────────────
// Comment jobs are added as "process-comment"; the other three kinds use the
// names at the end. Optional fields marked "older jobs" can be missing on jobs queued
// before the field existed.

export type CommentSource = "WEBHOOK" | "POLLING";

/** A comment on a post, reel or Live that may trigger a campaign. */
export interface ProcessCommentJob {
  instagramAccountId: string;
  commentId: string;
  commentText: string;
  commenterId: string;
  commenterName?: string;
  mediaId: string;
  /** On an ad's comment: the organic post the ad was made from, which is what campaigns are bound to. */
  originalMediaId?: string;
  /** On a reply inside a thread: the comment it answers. */
  parentId?: string;
  requeueAttempt?: number;
  /** Which path found the comment; kept in the shared dedup store so the sweep can tell them apart. */
  source?: CommentSource;
  /** A comment during an Instagram Live (webhook field live_comments). */
  live?: boolean;
  /** Smart replies waiting for an AI key: this retry's number, and when the comment was first seen (retries stop about 6 hours later). */
  smartRetry?: number;
  firstSeenAt?: string;
}

/** Someone tapped the button on an opening DM; the payload says what to reveal. */
export interface ProcessPostbackJob {
  instagramAccountId: string;
  userId: string;
  payload: string;
  mid?: string;
  fallback?: boolean;
}

/** A follow-up after the link went out, queued with the campaign's delay. */
export interface ProcessFollowUpJob {
  instagramAccountId: string;
  userId: string;
  automationId: string;
  commenterName?: string | null;
  /** 0 is the campaign's first follow-up, 1.. its followUpSteps. Older jobs: 0. */
  step?: number;
  /** When the previous message went out; a reply after this ends the sequence. */
  sentAfter?: string;
}

/** A DM to the account; campaigns with DM triggers whose keywords match reply to the sender. */
export interface ProcessMessageJob {
  instagramAccountId: string;
  messageId: string;
  messageText: string;
  senderId: string;
  /** Older jobs: a plain DM. */
  kind?: "dm" | "story_reply" | "story_mention" | "referral" | "ad";
  quickReplyPayload?: string;
  /** The ref of an ig.me/m/<username>?ref=<ref> link or of an ad; adId on a Click-to-Instagram-Direct ad. */
  ref?: string;
  adId?: string;
}

export type DmQueueJob = ProcessCommentJob | ProcessPostbackJob | ProcessFollowUpJob | ProcessMessageJob | WebhookTouchEvent;

export const POSTBACK_JOB_NAME = "process-postback";
export const FOLLOWUP_JOB_NAME = "process-followup";
export const MESSAGE_JOB_NAME = "process-message";
export const TOUCH_JOB_NAME = "record-touch";
