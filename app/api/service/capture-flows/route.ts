/**
 * POST /api/service/capture-flows — arm one capture flow with a service token.
 *
 * The route this fork exists to add. Specified by
 * `docs/operations/SLIPNOTE-SERVICE-TOKEN.md` in the VentureOS repository and
 * called by `packages/integrations-core/src/dm-capture/slipnote.ts` there.
 * `docs/venture-os-service-token.md` in this repository is the fork-side half.
 *
 *   POST /api/service/capture-flows
 *   Authorization: Bearer <SERVICE_TOKEN>
 *   Idempotency-Key: <derived by the caller from the flow's identity>
 *   Content-Type: application/json
 *
 * It is a NEW path rather than a second auth branch on `/api/automations`, so
 * the session check on the route a human uses is untouched and a rebase onto
 * upstream leaves both alone. The mapping onto a campaign lives in
 * `lib/service/capture-flow.ts`; the token comparison lives in
 * `lib/service-auth.ts`; this file is the IO between them.
 *
 * ## Status codes, and why 404 is not used
 *
 * The caller treats a 404 as "this route is not deployed" and says so in the
 * refusal it hands its operator — it is the one status that means the fork was
 * never patched. So nothing here answers 404 for a missing workspace or a
 * missing Instagram account: those are 400 with a named error code, and 404 is
 * left to mean exactly one thing.
 *
 *   401  bad, missing, or unconfigured service token. No detail, ever.
 *   400  malformed request, unknown workspace, or unconnected Instagram account.
 *   409  another live campaign already answers this word on this account.
 *   201  flow armed.
 *   200  flow already existed under this idempotency key and was updated.
 *
 * The caller retries 408/425/429/5xx and nothing else, so 400 and 409 are
 * terminal by design: repeating either verbatim cannot change the answer, and
 * both need a person.
 *
 * ## Idempotency
 *
 * `Idempotency-Key` identifies the FLOW, not the request. The caller derives it
 * from (portfolio, account, mechanic, keyword, destination), so a second call
 * under the same key must update the message and destination of the flow it
 * already armed and must never arm a second trigger on the same word. That is a
 * unique index on `(workspaceId, serviceIdempotencyKey)` plus the collision
 * check for the case the key cannot cover — a caller whose destination changed
 * derives a DIFFERENT key, and would otherwise arm a second live flow on the
 * same keyword.
 */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { serviceAuthLogLine, verifyServiceToken } from "@/lib/service-auth";
import {
  ENFORCED_HOURLY_REPLY_CEILING,
  captureFlowBodySchema,
  findKeywordCollision,
  toAutomationData,
  type RivalAutomation,
} from "@/lib/service/capture-flow";
import { generateTrackedLinkSlug } from "@/lib/tracking/server";
import { buildTrackedUrl } from "@/lib/tracking/message";
import { generateReportShareSlug } from "@/lib/reports/share";

export const runtime = "nodejs";
// Arming a flow is a write whose result must be read back immediately by the
// caller; nothing about it may be cached at the route or CDN layer.
export const dynamic = "force-dynamic";

/** Upstream's own cap on an idempotency key is nothing, so this route sets one. */
const IDEMPOTENCY_KEY_MAX = 200;

/**
 * Prisma's unique-constraint error, recognised without importing the generated
 * error classes — the generated client lives under `app/generated/prisma` and
 * its runtime export surface moves between Prisma majors, while `code` on the
 * thrown object has been `P2002` throughout.
 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002"
  );
}

function fail(code: string, status: number, detail?: unknown) {
  return NextResponse.json(
    { success: false, error: code, ...(detail === undefined ? {} : { detail }) },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: NextRequest) {
  const auth = verifyServiceToken(request.headers.get("authorization"));
  if (!auth.ok) {
    const line = serviceAuthLogLine(auth.reason);
    if (line) console.error(line);
    // No detail. The caller learns that it failed and nothing else.
    return NextResponse.json(
      { success: false, error: "unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  const idempotencyKey = (request.headers.get("idempotency-key") ?? "").trim();
  if (idempotencyKey.length === 0) {
    return fail("missing_idempotency_key", 400);
  }
  if (idempotencyKey.length > IDEMPOTENCY_KEY_MAX) {
    return fail("idempotency_key_too_long", 400, { max: IDEMPOTENCY_KEY_MAX });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return fail("invalid_json", 400);
  }

  const parsed = captureFlowBodySchema.safeParse(raw);
  if (!parsed.success) {
    return fail("invalid_body", 400, parsed.error.flatten());
  }
  const body = parsed.data;

  const workspace = await prisma.workspace.findUnique({
    where: { id: body.workspace_id },
    select: { id: true },
  });
  if (!workspace) {
    // 400, not 404 — see the header. A workspace id that does not exist is a
    // configuration mistake on the caller's side, and it is terminal.
    return fail("workspace_not_found", 400);
  }

  // The wire carries Instagram's own opaque account id (VentureOS stores it as
  // `social_accounts.external_account_ref`). Upstream keys campaigns off its
  // own row id instead, so both are accepted and resolved here; a caller that
  // learned the row id from the dashboard should not have to care which it has.
  const account = await prisma.instagramAccount.findFirst({
    where: {
      workspaceId: workspace.id,
      OR: [
        { instagramId: body.instagram_account_id },
        { id: body.instagram_account_id },
      ],
    },
    select: { id: true, instagramId: true, username: true },
  });
  if (!account) {
    return fail("instagram_account_not_connected", 400);
  }

  const data = toAutomationData(body, idempotencyKey);

  const existing = await prisma.automation.findFirst({
    where: { workspaceId: workspace.id, serviceIdempotencyKey: idempotencyKey },
    select: { id: true },
  });

  const rivals: RivalAutomation[] = await prisma.automation.findMany({
    where: { instagramAccountId: account.id, isActive: true },
    select: {
      id: true,
      name: true,
      keywords: true,
      matchAnyWord: true,
      dmTriggerEnabled: true,
      matchAnyPost: true,
      pendingNextReel: true,
      postId: true,
    },
  });

  const collision = findKeywordCollision(rivals, {
    keyword: body.keyword,
    trigger: body.trigger,
    selfId: existing?.id,
  });
  if (collision) {
    return fail("keyword_already_armed", 409, {
      campaign_id: collision.id,
      campaign_name: collision.name,
      account: account.username,
    });
  }

  const armFlow = () =>
    prisma.$transaction(async (tx) => {
      if (existing) {
        const updated = await tx.automation.update({
          where: { id: existing.id },
          data: { ...data, instagramAccountId: account.id },
          select: { id: true },
        });

        // The primary tracked link is the campaign's first link by creation
        // order — the same convention `/api/automations` PATCH uses, so a flow
        // armed here and edited in the dashboard cannot end up with two
        // "primary" links.
        const primary = await tx.trackedLink.findFirst({
          where: { automationId: updated.id },
          orderBy: { createdAt: "asc" },
          select: { id: true, slug: true },
        });
        if (primary) {
          await tx.trackedLink.update({
            where: { id: primary.id },
            data: { destinationUrl: body.link_url },
          });
          return { id: updated.id, slug: primary.slug, created: false };
        }

        const replacementSlug = generateTrackedLinkSlug();
        await tx.trackedLink.create({
          data: {
            workspaceId: workspace.id,
            automationId: updated.id,
            slug: replacementSlug,
            label: "Primary campaign link",
            destinationUrl: body.link_url,
          },
        });
        return { id: updated.id, slug: replacementSlug, created: false };
      }

      const slug = generateTrackedLinkSlug();
      const created = await tx.automation.create({
        data: {
          ...data,
          workspaceId: workspace.id,
          instagramAccountId: account.id,
          reportShareSlug: generateReportShareSlug(),
          trackedLinks: {
            create: [
              {
                workspaceId: workspace.id,
                slug,
                label: "Primary campaign link",
                destinationUrl: body.link_url,
              },
            ],
          },
        },
        select: { id: true },
      });
      return { id: created.id, slug, created: true };
    });

  let result: { id: string; slug: string; created: boolean };
  try {
    result = await armFlow();
  } catch (error) {
    // Two calls under the same key, close enough together that both read "no
    // such flow" before either wrote one. The unique index on
    // `(workspaceId, serviceIdempotencyKey)` is what makes that safe: exactly
    // one create survives, and this reads back the flow the other one armed
    // rather than handing the caller a 500 for a request that succeeded.
    if (!isUniqueViolation(error)) throw error;

    const raced = await prisma.automation.findFirst({
      where: { workspaceId: workspace.id, serviceIdempotencyKey: idempotencyKey },
      select: {
        id: true,
        trackedLinks: {
          orderBy: { createdAt: "asc" },
          take: 1,
          select: { slug: true },
        },
      },
    });
    if (!raced?.trackedLinks[0]) throw error;
    result = { id: raced.id, slug: raced.trackedLinks[0].slug, created: false };
  }

  return NextResponse.json(
    {
      success: true,
      id: result.id,
      // What this instance will really apply, not what was asked for. The two
      // differ whenever the caller asks for less than Meta's own cap, because
      // upstream's throttle is per account and global — see
      // `lib/service/capture-flow.ts`.
      hourly_reply_ceiling: ENFORCED_HOURLY_REPLY_CEILING,
      requested_hourly_reply_ceiling: body.hourly_reply_ceiling,
      flow_key: body.flow_key,
      tracked_url: buildTrackedUrl(result.slug),
    },
    {
      status: result.created ? 201 : 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
