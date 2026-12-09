/**
 * "Thanks for following", on the official API.
 *
 * Meta sends no webhook when someone follows a professional account. The one
 * follow event that exists (ManyChat's "Follow to DM") is a closed Meta beta that
 * Meta grants account by account; no public field, no application form. See
 * docs/research/slipnote-gap-register-2026-12-09.md, part 1.
 *
 * What the public API does allow: for a person in an open conversation, the
 * profile API answers is_user_follow_business. So for everyone the account is
 * already talking to (24-hour window open), this sweep asks Instagram whether
 * they follow, remembers the answer, and when a "no" turns into a "yes" sends the
 * account's thank-you once. This is the moment the "follow me and comment X"
 * call to action pays off, without the person having to tap anything.
 *
 * Guard rails: only accounts that switched it on, only people whose window is
 * open, never someone paused for a human, once per person ever, at most
 * MAX_CHECKS_PER_ACCOUNT profile reads per sweep, and each person re-asked no
 * sooner than RECHECK_MS.
 */

import { prisma } from "@/lib/db/client";
import { getUserFollowStatus, sendDirectMessage } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { recordEvent } from "@/lib/spine/record";

/** A little under Meta's 24 h, so a send never races the window closing. */
export const WINDOW_MS = 23 * 60 * 60 * 1000;
export const RECHECK_MS = 10 * 60 * 1000;
export const MAX_CHECKS_PER_ACCOUNT = 25;

export type FollowState = boolean | null;

/**
 * The decision, kept pure so it can be tested: thank only on a seen change from
 * "does not follow" to "follows". A first answer of "follows" is not a new
 * follow (they followed before we ever asked), and an unknown answer is no news.
 */
export function isNewFollow(before: FollowState, now: FollowState): boolean {
  return before === false && now === true;
}

export type SweepResult = { checked: number; thanked: number; errors: number };

export async function sweepFollowThanks(nowMs: number = Date.now()): Promise<SweepResult> {
  const result: SweepResult = { checked: 0, thanked: 0, errors: 0 };
  const accounts = await prisma.instagramAccount.findMany({
    where: { followThanksEnabled: true, followThanksMessage: { not: null } },
    select: { id: true, workspaceId: true, instagramId: true, accessToken: true, followThanksMessage: true },
  });

  for (const account of accounts) {
    const message = account.followThanksMessage?.trim();
    if (!message) continue;
    let token: string;
    try {
      token = decryptToken(account.accessToken);
    } catch {
      result.errors++;
      continue;
    }

    const contacts = await prisma.contact.findMany({
      where: {
        instagramAccountId: account.id,
        automationPaused: false,
        followThankedAt: null,
        lastInboundAt: { gte: new Date(nowMs - WINDOW_MS) },
        AND: [
          // Already known to follow: nothing left to learn. (NOT { true } would also drop the nulls.)
          { OR: [{ followsBusiness: null }, { followsBusiness: false }] },
          { OR: [{ followCheckedAt: null }, { followCheckedAt: { lt: new Date(nowMs - RECHECK_MS) } }] },
        ],
      },
      orderBy: { lastInboundAt: "desc" },
      take: MAX_CHECKS_PER_ACCOUNT,
      select: { id: true, igsid: true, username: true, followsBusiness: true },
    });

    for (const contact of contacts) {
      result.checked++;
      const now = await getUserFollowStatus(token, contact.igsid);
      const thank = isNewFollow(contact.followsBusiness, now);
      await prisma.contact.update({
        where: { id: contact.id },
        data: {
          followCheckedAt: new Date(nowMs),
          ...(now === null ? {} : { followsBusiness: now }),
        },
      });
      if (!thank) continue;

      try {
        await sendDirectMessage(token, account.instagramId, contact.igsid, message);
        await prisma.contact.update({ where: { id: contact.id }, data: { followThankedAt: new Date(nowMs) } });
        result.thanked++;
        await recordEvent({
          workspaceId: account.workspaceId,
          type: "follow.confirmed",
          key: `follow-new:${account.id}:${contact.igsid}`,
          occurredAt: new Date(nowMs),
          actor: "person",
          origin: "meta.poll",
          instagramAccountId: account.id,
          igsid: contact.igsid,
          username: contact.username,
          data: { detected: "new", thanked: true },
        });
      } catch (error) {
        result.errors++;
        console.log("[follow-thanks] not sent:", error instanceof Error ? error.message : "unknown error");
      }
    }
  }
  return result;
}
