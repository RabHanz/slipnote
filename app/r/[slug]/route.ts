import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { SLIP_PARAM, decorateDestination, isPreviewFetch, isSlip, utmOf, utmSlug } from "@/lib/spine/links";
import { recordEvent } from "@/lib/spine/record";
import { getRequestIp, hashClickIp } from "@/lib/tracking/server";

type RedirectRouteProps = {
  params: Promise<{ slug: string }>;
};

/**
 * A tracked link. A person's click is recorded against their slip (who they
 * are, and the comment that started it) and sent on with the campaign's tags
 * and `sn_ref`, so the destination can report a sale back. A fetch by
 * Instagram's link preview or another machine is recorded as a preview and
 * never counted as a click.
 */
async function handle(request: NextRequest, { params }: RedirectRouteProps) {
  const { slug } = await params;
  const trackedLink = await prisma.trackedLink.findUnique({
    where: { slug },
    select: {
      id: true,
      workspaceId: true,
      automationId: true,
      destinationUrl: true,
      automation: { select: { instagramAccountId: true, keywords: true, name: true } },
    },
  });

  if (!trackedLink) {
    return NextResponse.redirect(new URL("/", request.url), { status: 302 });
  }

  const raw = new URL(request.url).searchParams.get(SLIP_PARAM);
  const slip = isSlip(raw) ? raw : null;
  const base = {
    workspaceId: trackedLink.workspaceId,
    instagramAccountId: trackedLink.automation.instagramAccountId,
    automationId: trackedLink.automationId,
    occurredAt: new Date(),
    origin: "redirect" as const,
  };
  const slipEvent = slip
    ? await prisma.journeyEvent.findFirst({
        where: { workspaceId: trackedLink.workspaceId, type: "slip.issued", slip, automationId: trackedLink.automationId },
        select: { key: true, personId: true },
      })
    : null;
  // The click hangs off the slip: that is where the person comes from.
  const who = { parentKey: slipEvent?.key ?? null, personId: slipEvent?.personId ?? null, slip: slipEvent ? slip : null };

  const userAgent = request.headers.get("user-agent");
  if (isPreviewFetch(request.method, userAgent)) {
    await recordEvent({
      ...base,
      ...who,
      type: "link.previewed",
      // One per link, person and hour: previews repeat.
      key: `preview:${trackedLink.id}:${slip ?? "anon"}:${base.occurredAt.toISOString().slice(0, 13)}`,
      actor: "system",
      data: { link_id: trackedLink.id, user_agent: userAgent?.slice(0, 200) ?? null },
    });
    return NextResponse.redirect(trackedLink.destinationUrl, { status: 302 });
  }

  const click = await prisma.linkClick.create({
    data: {
      workspaceId: trackedLink.workspaceId,
      automationId: trackedLink.automationId,
      instagramAccountId: trackedLink.automation.instagramAccountId,
      trackedLinkId: trackedLink.id,
      ipHash: hashClickIp(getRequestIp(request)),
      userAgent,
      referrer: request.headers.get("referer"),
    },
  });
  const keyword = trackedLink.automation.keywords[0] ?? null;
  const destination = decorateDestination(trackedLink.destinationUrl, {
    slip: who.slip,
    defaults: {
      source: "instagram",
      medium: "dm",
      campaign: utmSlug(keyword ?? trackedLink.automation.name),
      content: trackedLink.automationId,
      term: keyword ? utmSlug(keyword) : null,
    },
  });
  const utm = utmOf(destination);
  // The spine publishes link.opened, with the chain, to every webhook that asked for it.
  await recordEvent({
    ...base,
    ...who,
    type: "link.clicked",
    key: `click:${click.id}`,
    actor: "person",
    utmSource: utm.source ?? null,
    utmMedium: utm.medium ?? null,
    utmCampaign: utm.campaign ?? null,
    utmContent: utm.content ?? null,
    utmTerm: utm.term ?? null,
    data: { click_id: click.id, link_id: trackedLink.id, destination_url: destination },
  });

  return NextResponse.redirect(destination, { status: 302 });
}

export const GET = handle;
export const HEAD = handle;
