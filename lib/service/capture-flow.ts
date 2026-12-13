/**
 * The VentureOS capture-flow contract, and how it maps onto a campaign.
 *
 * Everything here is pure: the schema, the field mapping, and the collision
 * check. The route (`app/api/service/capture-flows/route.ts`) does the IO. The
 * split exists so the mapping can be tested without a database, because the
 * mapping is where a mistake is expensive — an arming request that lands on the
 * wrong flags does not fail, it sends the wrong DM to a stranger.
 *
 * ## Whose field names are these
 *
 * The request field names are VentureOS's, from
 * `docs/operations/SLIPNOTE-SERVICE-TOKEN.md` in that repository, and the
 * matching TypeScript is `SlipnoteFlowBody` in
 * `packages/integrations-core/src/dm-capture/slipnote.ts`, whose test asserts
 * the exact bytes on the wire. The campaign field names are upstream's. This
 * file is the only place the two vocabularies meet, and the mapping below is
 * the whole of it — nothing here invents a capability upstream does not have.
 *
 * ## The mapping, decision by decision
 *
 * | wire                   | campaign                                        |
 * |------------------------|-------------------------------------------------|
 * | `flow_key`             | `name` — an operator finds it in the dashboard   |
 * | `keyword`              | `keywords: [keyword]`, `matchAnyWord: false`     |
 * | `reply_text`           | `dmMessage`                                      |
 * | `link_url`             | the campaign's primary `TrackedLink`             |
 * | `trigger: "comment"`   | `matchAnyPost: true`, `dmTriggerEnabled: false`  |
 * | `trigger: "dm"`        | `dmTriggerEnabled: true`, no post target         |
 * | `hourly_reply_ceiling` | validated, not stored — see below                |
 *
 * `trigger: "comment"` becomes `matchAnyPost` because the wire carries no post
 * reference. Upstream's own comment path selects campaigns by
 * `{ postId: mediaId } OR { matchAnyPost: true }` (`lib/queue/dm-worker.ts`),
 * so an any-post campaign is the only shape that can be armed without naming a
 * post. A caller that wants one post arms one post through the dashboard.
 *
 * `trigger: "dm"` leaves the post fields empty on purpose. Upstream's DM path
 * selects on `{ dmTriggerEnabled: true }` alone, and its comment path can never
 * match a row whose `postId` is null, so a DM flow armed this way answers DMs
 * and stays out of the comment stream. Upstream's *dashboard* schema would
 * reject a campaign with no post target; this route does not use that schema,
 * and the difference is deliberate rather than an oversight.
 *
 * ## The ceiling this instance actually applies
 *
 * `hourly_reply_ceiling` has no per-campaign home upstream. The throttle is
 * `RATE_LIMIT_MAX` in `lib/utils/rate-limiter.ts` — a module constant of 750,
 * counted in Redis per Instagram account and shared by every campaign on it.
 *
 * So this route validates the request against that ceiling and then reports the
 * ceiling that will really be applied, rather than echoing the number it was
 * asked for. Echoing 200 back would put "this flow sends at most 200/hour" into
 * a VentureOS policy record while the worker queued at 750, which is a false
 * statement about a live money-adjacent surface. Storing 200 and enforcing it
 * would mean changing the vendor's worker, which is a larger patch than the one
 * this route was scoped to and would drift from upstream on every rebase.
 * Reporting the truth costs nothing and is checkable.
 *
 * The caller's own number comes back as `requested_hourly_reply_ceiling` so the
 * gap is visible in the response rather than only in this comment.
 */
import { z } from "zod";
import { attachmentListSchema, type Attachment } from "@/lib/media";
import { foldDiacritics, stripSpecialCharacters } from "@/lib/utils/keyword-matcher";
import { RATE_LIMIT_MAX } from "@/lib/utils/rate-limiter";

/** Upstream's own cap on a campaign name; `flow_key` has to fit in it. */
const FLOW_KEY_MAX = 100;
/** VentureOS's cap on a keyword, tighter than upstream's 50. */
const KEYWORD_MAX = 40;
/** Upstream's own cap on `dmMessage`. */
const REPLY_TEXT_MAX = 1000;

/**
 * The wire body.
 *
 * `.strict()` on purpose. A field VentureOS adds and this route silently drops
 * would arm a flow that is not the flow the caller described, and the caller
 * would be told it worked. A 400 naming the unknown key is the cheaper failure,
 * and the two sides are versioned together in one repository each.
 */
export const captureFlowBodySchema = z
  .object({
    workspace_id: z.string().min(1).max(64),
    flow_key: z.string().min(1).max(FLOW_KEY_MAX),
    instagram_account_id: z.string().min(1).max(128),
    trigger: z.enum(["comment", "dm"]),
    keyword: z.string().trim().min(1).max(KEYWORD_MAX),
    reply_text: z.string().min(1).max(REPLY_TEXT_MAX),
    link_url: z.string().url(),
    hourly_reply_ceiling: z.number().int().min(1).max(RATE_LIMIT_MAX),
    // Files sent with the reply, by public URL. Upload bytes through
    // POST /api/service/attachments, which returns URLs on this instance.
    attachments: attachmentListSchema.optional(),
  })
  .strict();

export type CaptureFlowBody = z.infer<typeof captureFlowBodySchema>;

/**
 * The campaign fields this route writes.
 *
 * Deliberately narrow. Every upstream feature not named here — the follow gate,
 * the opening DM, the follow-up, the public reply, the second tracked link —
 * stays at its schema default, because the wire contract does not describe them
 * and a default is the only honest thing to write for a field nobody asked
 * about.
 */
export interface CaptureFlowAutomationData {
  readonly name: string;
  readonly keywords: string[];
  readonly matchAnyWord: false;
  readonly wholeWordMatch: true;
  readonly matchAnyPost: boolean;
  readonly pendingNextReel: false;
  readonly postId: null;
  readonly postUrl: null;
  readonly dmTriggerEnabled: boolean;
  readonly dmMessage: string;
  readonly isActive: true;
  readonly serviceIdempotencyKey: string;
  readonly dmAttachments?: Attachment[];
}

export function toAutomationData(
  body: CaptureFlowBody,
  idempotencyKey: string
): CaptureFlowAutomationData {
  const isComment = body.trigger === "comment";
  return {
    name: body.flow_key,
    keywords: [body.keyword],
    matchAnyWord: false,
    wholeWordMatch: true,
    // A comment flow names no post, so it has to be an any-post campaign; a DM
    // flow has no post at all. See the header for why each is the only shape
    // upstream's own selectors can serve.
    matchAnyPost: isComment,
    pendingNextReel: false,
    postId: null,
    postUrl: null,
    dmTriggerEnabled: !isComment,
    dmMessage: body.reply_text,
    isActive: true,
    serviceIdempotencyKey: idempotencyKey,
    // Absent leaves a re-armed flow's files as they are.
    ...(body.attachments ? { dmAttachments: body.attachments } : {}),
  };
}

/**
 * The ceiling this instance will really apply to the flow, whatever was asked
 * for. See the header.
 */
export const ENFORCED_HOURLY_REPLY_CEILING = RATE_LIMIT_MAX;

/** Normalise a keyword the way the worker's matcher does before comparing. */
export function normaliseKeyword(keyword: string): string {
  return foldDiacritics(stripSpecialCharacters(keyword)).toLowerCase();
}

/** The subset of a campaign the collision check needs. */
export interface RivalAutomation {
  readonly id: string;
  readonly name: string;
  readonly keywords: string[];
  readonly matchAnyWord: boolean;
  readonly dmTriggerEnabled: boolean;
  readonly matchAnyPost: boolean;
  readonly pendingNextReel: boolean;
  readonly postId: string | null;
}

/**
 * Would this campaign fire on the same trigger surface as the flow being armed?
 *
 * Comment side: any campaign that can match a comment on this account — bound
 * to a specific post, bound to any post, or waiting to be bound to the next
 * reel. A specific-post campaign still counts, because the flow being armed is
 * an any-post campaign and therefore covers that post too.
 *
 * DM side: `dmTriggerEnabled`, which is upstream's entire DM selector.
 */
function sharesTriggerSurface(
  rival: RivalAutomation,
  trigger: CaptureFlowBody["trigger"]
): boolean {
  if (trigger === "dm") return rival.dmTriggerEnabled;
  return rival.matchAnyPost || rival.pendingNextReel || rival.postId !== null;
}

/**
 * Find an already-armed campaign that would answer the same word on the same
 * account.
 *
 * This is the one guard the VentureOS specification asks for in prose rather
 * than in a field: "never arms a second trigger on the same word. Two flows on
 * one keyword is one stranger getting two DMs." Idempotency alone does not
 * deliver it — a caller whose destination URL changed derives a different key,
 * and would otherwise arm a second live flow on the same keyword.
 *
 * A campaign matching any word collides with everything, which is the honest
 * answer: it will DM the same commenter too.
 *
 * Pass the flow's own row as `selfId` when updating, so a flow never collides
 * with itself.
 */
export function findKeywordCollision(
  rivals: readonly RivalAutomation[],
  params: { keyword: string; trigger: CaptureFlowBody["trigger"]; selfId?: string }
): RivalAutomation | null {
  const target = normaliseKeyword(params.keyword);
  if (target.length === 0) return null;

  for (const rival of rivals) {
    if (params.selfId !== undefined && rival.id === params.selfId) continue;
    if (!sharesTriggerSurface(rival, params.trigger)) continue;
    if (rival.matchAnyWord) return rival;
    if (rival.keywords.some((word) => normaliseKeyword(word) === target)) {
      return rival;
    }
  }

  return null;
}
