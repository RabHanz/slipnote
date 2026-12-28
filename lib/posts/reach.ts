import { prisma } from "@/lib/db/client";
import { getMediaInsights } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";

/** What Instagram says of a post itself. A number it did not give is null. */
export type PostReach = { reach: number | null; saved: number | null; shares: number | null };

/** Metrics every post type takes; `views` is refused on some. */
const METRICS = ["reach", "saved", "shares"];
/** One call to Instagram per post, so only the top of the list is asked for, a few at a time. */
const POSTS_MAX = 50;
const AT_ONCE = 8;

/**
 * Reach, saves and shares per post, read from Instagram now (Slipnote keeps no
 * copy). A post Instagram won't answer for, or whose account is gone or lacks
 * the insights permission, is left out.
 */
export async function reachOfPosts(workspaceId: string, posts: Array<{ mediaId: string; accountId: string | null }>): Promise<Map<string, PostReach>> {
  const asked = posts.filter((p) => p.accountId).slice(0, POSTS_MAX);
  const accounts = await prisma.instagramAccount.findMany({
    where: { workspaceId, id: { in: [...new Set(asked.map((p) => p.accountId as string))] } },
    select: { id: true, accessToken: true },
  });
  const tokens = new Map(accounts.map((a) => [a.id, a.accessToken]));
  const found = new Map<string, PostReach>();
  for (let i = 0; i < asked.length; i += AT_ONCE) {
    await Promise.all(
      asked.slice(i, i + AT_ONCE).map(async ({ mediaId, accountId }) => {
        const token = tokens.get(accountId as string);
        if (!token) return;
        try {
          const { reach = null, saved = null, shares = null } = await getMediaInsights(decryptToken(token), mediaId, METRICS);
          found.set(mediaId, { reach, saved, shares });
        } catch {
          // No answer for this post: its row shows no numbers.
        }
      })
    );
  }
  return found;
}
