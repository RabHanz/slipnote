import Link from "next/link";
import { PostBrief } from "@/components/post-brief";

/** One post: what it is about, as replies under it understand it. Opened from Post reach. */
export default async function PostPage({ params, searchParams }: { params: Promise<{ mediaId: string }>; searchParams: Promise<{ account?: string }> }) {
  const { mediaId } = await params;
  const { account } = await searchParams;
  return (
    <div className="space-y-4">
      <Link href="/overview" className="block w-fit text-sm text-muted hover:text-foreground">
        &larr; Post reach
      </Link>
      {account ? (
        <PostBrief mediaId={mediaId} accountId={account} />
      ) : (
        <div className="panel rounded p-8 text-center text-sm text-muted">Open a post from Post reach.</div>
      )}
    </div>
  );
}
