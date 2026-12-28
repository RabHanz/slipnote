/**
 * The spine against a real Postgres: one person's whole journey, written
 * through the same functions the app uses, then read back through the funnel
 * and the journey. The unit tests cannot prove the funnel's SQL; this does.
 *
 *   DATABASE_URL=postgresql://...scratch... npm run spine:check
 *
 * Point it at a scratch database: it creates a workspace of its own and
 * deletes it again, and refuses to run where real accounts exist.
 */
import assert from "node:assert/strict";
import { prisma } from "@/lib/db/client";
import { recordConversion, refundConversion } from "@/lib/spine/conversions";
import { funnelReport } from "@/lib/spine/funnel";
import { journeyOf, provenanceOf } from "@/lib/spine/provenance";
import { projectDmLog, recordEvent } from "@/lib/spine/record";

// Nothing leaves this check: no endpoint and no account webhook exists in the scratch workspace.
async function main() {
  assert.equal(await prisma.instagramAccount.count(), 0, "refusing to run: this database has real accounts in it");
  const user = await prisma.user.create({ data: { email: `spine-check-${Date.now()}@example.com` } });
  const ws = await prisma.workspace.create({ data: { name: "spine check", ownerId: user.id } });
  const w = ws.id;
  const at = (m: number) => new Date(Date.now() - (120 - m) * 60_000);
  try {
    const comment = (id: string, igsid: string, username: string, media: string, minute: number) =>
      recordEvent({
        workspaceId: w,
        type: "comment.received",
        key: `comment:${id}`,
        occurredAt: at(minute),
        actor: "person",
        origin: "meta.webhook",
        instagramAccountId: "acct",
        igsid,
        username,
        mediaId: media,
        mediaKind: "reel",
        mediaPermalink: `https://www.instagram.com/reel/${media}/`,
        data: { comment_id: id },
      });
    const log = (id: string, igsid: string, username: string, commentId: string, keyword: string, campaign: string, minute: number) =>
      projectDmLog({
        id,
        workspaceId: w,
        automationId: campaign,
        instagramAccountId: "acct",
        commenterId: igsid,
        commenterName: username,
        commentText: keyword,
        commentId,
        matchedKeyword: keyword,
        status: "SENT",
        attempts: 1,
        dmSentAt: at(minute + 1),
        errorMessage: null,
        publicReplySentAt: at(minute + 1),
        publicReplyText: "Sent, check your DMs.",
        variant: 0,
        createdAt: at(minute),
        updatedAt: at(minute + 1),
      });
    const slip = (campaign: string, igsid: string, ref: string, minute: number) =>
      recordEvent({
        workspaceId: w,
        type: "slip.issued",
        key: `slip:${campaign}:${igsid}`,
        occurredAt: at(minute),
        actor: "system",
        origin: "worker",
        instagramAccountId: "acct",
        automationId: campaign,
        igsid,
        slip: ref,
        standalone: true,
      });
    const click = (id: string, campaign: string, igsid: string, minute: number) =>
      recordEvent({
        workspaceId: w,
        type: "link.clicked",
        key: `click:${id}`,
        occurredAt: at(minute),
        actor: "person",
        origin: "redirect",
        parentKey: `slip:${campaign}:${igsid}`,
        utmContent: campaign,
      });

    // Sam comments BUILD on reel A twice, clicks, gives an email on the site, then buys.
    await comment("c1", "ig_sam", "sam.builds", "reelA", 0);
    await comment("c1b", "ig_sam", "sam.builds", "reelA", 1);
    await slip("pb_build", "ig_sam", "SamSlip0000001", 0);
    await log("log1", "ig_sam", "sam.builds", "c1", "BUILD", "pb_build", 0);
    await click("k1", "pb_build", "ig_sam", 5);
    await click("k2", "pb_build", "ig_sam", 6);
    // Ana comments START on reel B and never clicks. Lee comments on reel A with no keyword.
    await comment("c2", "ig_ana", "ana", "reelB", 10);
    await slip("pb_start", "ig_ana", "AnaSlip0000001", 10);
    await log("log2", "ig_ana", "ana", "c2", "START", "pb_start", 10);
    await comment("c3", "ig_lee", "lee", "reelA", 12);

    const email = await recordConversion(w, { kind: "email", source: "check", external_id: "sub_1", ref: "SamSlip0000001", email: "sam@example.com" }, "external:check");
    const sale = { kind: "purchase" as const, source: "check", external_id: "order_1", email: "sam@example.com", value_cents: 150000, currency: "usd" };
    const first = await recordConversion(w, sale, "external:check");
    const again = await recordConversion(w, sale, "external:check");
    assert.deepEqual([email.matched_by, first.matched_by, first.recorded, again.recorded], ["slip", "email", true, false], "conversions: slip, then email, once");

    const since = new Date(Date.now() - 86_400_000);
    const byPost = await funnelReport({ workspaceId: w, by: "post", since });
    const reelA = byPost.rows.find((r) => r.key === "reelA");
    assert.deepEqual(
      reelA && [reelA.comments, reelA.matched, reelA.replies, reelA.dms, reelA.clicks, reelA.emails, reelA.customers, reelA.revenue_cents],
      [2, 1, 1, 1, 1, 1, 1, 150000],
      "reel A: two people commented, one matched, one clicked (twice is once), one sale"
    );
    assert.equal(reelA?.label, "https://www.instagram.com/reel/reelA/");
    assert.equal(byPost.rows[0].key, "reelA", "the post that made money comes first");
    const reelB = byPost.rows.find((r) => r.key === "reelB");
    assert.deepEqual(reelB && [reelB.comments, reelB.dms, reelB.clicks, reelB.revenue_cents], [1, 1, 0, 0], "reel B: a DM, no click");

    const byKeyword = await funnelReport({ workspaceId: w, by: "keyword", since });
    assert.deepEqual(
      byKeyword.rows.map((r) => [r.key, r.dms, r.clicks, r.revenue_cents]),
      [
        ["BUILD", 1, 1, 150000],
        ["START", 1, 0, 0],
      ],
      "by keyword"
    );
    assert.equal(byKeyword.totals.revenue_cents, 150000);

    // Ana buys two things in another currency; Sam gets a part back, twice reported.
    await recordConversion(w, { kind: "purchase", source: "check", external_id: "order_2", ref: "AnaSlip0000001", value_cents: 9000, currency: "eur", name: "Guide, Notebook", products: ["Guide", "Notebook"] }, "external:check");
    const part = { source: "check", external_id: "order_1", refund_id: "r1", value_cents: 50000 };
    const refunds = [await refundConversion(w, part, "external:check"), await refundConversion(w, part, "external:check")];
    assert.deepEqual(refunds.map((r) => [r.refunded, r.left_cents]), [[true, 100000], [false, 100000]], "a part refund, once");
    const money = await funnelReport({ workspaceId: w, by: "post", since });
    assert.deepEqual(
      money.rows.map((r) => [r.key, r.revenue, r.bought.map((b) => b.name), r.keywords]),
      [
        ["reelB", [{ currency: "EUR", cents: 9000 }], ["Guide", "Notebook"], ["START"]],
        ["reelA", [{ currency: "USD", cents: 100000 }], [], ["BUILD"]],
      ],
      "each currency on its own, the refund off its sale, products and keywords by post"
    );
    assert.equal(money.totals.revenue_cents, null, "mixed currencies have no single total");
    await refundConversion(w, { source: "check", external_id: "order_1" }, "external:check");
    const after = (await funnelReport({ workspaceId: w, by: "keyword", since })).rows.find((r) => r.key === "BUILD");
    assert.deepEqual([after?.customers, after?.revenue], [0, []], "refunded in full: no sale, no customer");

    const saleEvent = await prisma.journeyEvent.findFirstOrThrow({ where: { workspaceId: w, key: "conv:check:order_1" } });
    assert.deepEqual([saleEvent.mediaId, saleEvent.keyword, saleEvent.automationId], ["reelA", "BUILD", "pb_build"], "the sale knows its post, keyword and campaign");
    const provenance = await provenanceOf(saleEvent.id);
    assert.deepEqual(provenance?.chain.map((c) => c.type), [
      "comment.received",
      "comment.matched",
      "reply.sent",
      "dm.sent",
      "link.clicked",
      "link.clicked",
      "conversion.recorded",
      "conversion.recorded",
      "conversion.refunded",
      "conversion.refunded",
    ]);
    const journey = await journeyOf(w, saleEvent.personId as string);
    assert.deepEqual(journey.identities.map((i) => i.kind).sort(), ["email", "igsid", "username"], "one person, three names");
    assert.equal(await prisma.person.count({ where: { workspaceId: w, mergedIntoId: null } }), 3, "three people, no duplicates");

    console.log("[spine-check] ok: funnel by post and keyword, conversions by slip and by email, idempotency, provenance chain, one person per human.");
  } finally {
    await prisma.workspace.delete({ where: { id: w } });
    await prisma.user.delete({ where: { id: user.id } });
  }
}

main()
  .catch((error) => {
    console.error("[spine-check] FAILED:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
