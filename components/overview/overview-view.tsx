import Link from "next/link";
import AccountSelect from "@/components/account-select";
import FollowerChart from "@/components/follower-chart";
import { InstallCard } from "@/components/pwa";
import StatCard from "@/components/stat-card";
import type { OverviewResponse } from "@/lib/capabilities/handlers/overview";
import { compactNumber } from "@/lib/utils/numbers";

/** The post ranges the overview can sum over. */
export const RANGE_OPTIONS = [
  { value: "25", label: "Last 25" },
  { value: "50", label: "Last 50" },
  { value: "100", label: "Last 100" },
  { value: "all", label: "All time" },
];

const METRICS = [
  { key: "views", label: "Views" },
  { key: "reach", label: "Reach" },
  { key: "likes", label: "Likes" },
  { key: "comments", label: "Comments" },
  { key: "saved", label: "Saved" },
  { key: "shares", label: "Shares" },
] as const;

const CONNECT_URL = "/api/instagram/connect";

/** A dash when Instagram gave no number. */
function statValue(n: number | null): string {
  return n === null ? "—" : compactNumber(n);
}

function postDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function OverviewLoading() {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
      {METRICS.map(({ key }) => (
        <div key={key} className="panel rounded p-4 h-24 sm:p-5">
          <div className="h-4 w-16 bg-zinc-200 rounded" />
          <div className="mt-3 h-6 w-20 bg-zinc-200/60 rounded" />
        </div>
      ))}
    </div>
  );
}

/** The error in Meta's or our words; when it is about connecting, the way to connect. */
export function OverviewError({ message }: { message: string }) {
  return (
    <div className="panel rounded p-8 text-center">
      <p className="text-sm text-error">{message}</p>
      {message.includes("connect") && (
        <a href={CONNECT_URL} className="mt-4 inline-block text-sm text-accent hover:underline">
          Connect Instagram
        </a>
      )}
    </div>
  );
}

export interface OverviewViewProps {
  data: OverviewResponse;
  accountId: string;
  count: string;
  onAccountChange: (accountId: string) => void;
  onCountChange: (count: string) => void;
}

/**
 * Reach and engagement summed over the picked range of posts, the account's
 * follower trend, and the posts one by one. Views, reach, saves and shares
 * need the insights permission; likes and comments are always there.
 */
export function OverviewView({ data, accountId, count, onAccountChange, onCountChange }: OverviewViewProps) {
  const { totals, posts, accounts, followers } = data;
  return (
    <div className="space-y-8">
      <InstallCard />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-foreground">Overview</h1>
          <p className="text-sm text-muted mt-1">
            {`${data.requestedCount === "all" ? "All-time" : "Recent"} — ${totals.posts} post${totals.posts === 1 ? "" : "s"} from @${data.account.username}`}
            {data.truncated ? ` (capped at ${totals.posts})` : ""}
          </p>
          {/* An account total, so it stays out of the tiles, which sum the picked posts. */}
          {followers !== null && <p className="mt-1 text-sm text-muted">{followers.toLocaleString()} followers</p>}
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <label className="flex flex-col gap-2 text-sm">
            <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Range</span>
            <select
              value={count}
              onChange={(event) => onCountChange(event.target.value)}
              className="border-0 bg-transparent py-2 pr-1 text-sm text-foreground outline-none"
            >
              {RANGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {accounts.length > 1 && (
            <AccountSelect
              accounts={accounts.map(({ id, username }) => ({ id, username, instagramId: id }))}
              value={accountId}
              onChange={onAccountChange}
            />
          )}
        </div>
      </div>

      {!data.insightsAvailable && <InsightsPermissionNotice />}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        {METRICS.map(({ key, label }) => (
          <StatCard key={key} label={label} value={statValue(totals[key])} />
        ))}
      </div>

      {/* Account-level, so it ignores the post range. */}
      <FollowerChart data={data.followerHistory} followers={followers} />

      <PostsTable posts={posts} accountId={data.account.id} />
    </div>
  );
}

function InsightsPermissionNotice() {
  return (
    <div className="panel rounded p-4 border border-border">
      <p className="text-sm text-foreground">
        Your account is connected. Views, reach, saves and shares need one more permission.
      </p>
      <p className="text-sm text-muted mt-1">
        Replies and DMs work without it. Likes and comments are shown in the meantime.
      </p>
      <a href={CONNECT_URL} className="mt-3 inline-block text-sm text-accent hover:underline">
        Grant the insights permission
      </a>
    </div>
  );
}

function PostsTable({ posts, accountId }: { posts: OverviewResponse["posts"]; accountId: string }) {
  return (
    <div className="panel rounded p-4 sm:p-6">
      <h2 className="label-mono !text-foreground mb-4">Posts</h2>
      {posts.length === 0 ? (
        <p className="text-sm text-muted py-8 text-center">No posts found</p>
      ) : (
        // Eight number columns can't fit a phone, so the table keeps its width and scrolls in the panel.
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-zinc-500 border-b border-border">
                <th className="py-2 pr-4 font-medium">Post</th>
                {METRICS.map(({ key, label }) => (
                  <th key={key} className="py-2 px-3 font-medium text-right">
                    {label}
                  </th>
                ))}
                <th className="py-2 pl-3 font-medium text-right">Date</th>
              </tr>
            </thead>
            <tbody>
              {posts.map((post) => {
                const title = post.caption || `${post.mediaType} post`;
                return (
                  <tr key={post.id} className="border-b border-border last:border-0">
                    <td className="py-3 pr-4 max-w-xs">
                      {post.permalink ? (
                        <a
                          href={post.permalink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-foreground hover:text-accent truncate block"
                        >
                          {title}
                        </a>
                      ) : (
                        <span className="text-foreground truncate block">{title}</span>
                      )}
                      <Link href={`/posts/${post.id}?account=${accountId}`} className="text-xs text-muted hover:text-accent hover:underline">
                        What replies know about it
                      </Link>
                    </td>
                    {METRICS.map(({ key }) => (
                      <td key={key} className="py-3 px-3 text-right text-muted">
                        {statValue(post[key])}
                      </td>
                    ))}
                    <td className="py-3 pl-3 text-right text-zinc-500">{postDay(post.timestamp)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
