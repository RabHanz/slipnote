"use client";

/**
 * One post and what Slipnote understood of it: the post on the left, each
 * thing it read on the right, every one of them open to correction. What the
 * owner writes here is what replies use, and it stays when the post is read again.
 */

import { useCallback, useEffect, useState } from "react";
import type { PostBriefView } from "@/lib/capabilities/defs/posts";
import { BRIEF_FIELDS, FIELD_LABELS, type BriefField } from "@/lib/posts/brief";

const field = "field-sizing-content min-h-11 w-full resize-y rounded border border-border bg-surface px-3 py-2 text-sm text-foreground focus:border-accent/40 focus:outline-none";
const primary = "min-h-11 rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50";
const quiet = "min-h-11 rounded border border-border px-4 py-2 text-sm text-muted hover:text-foreground disabled:opacity-50";

type Drafts = Partial<Record<BriefField, string>>;
type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; post: PostBriefView };

async function call(url: string, init?: RequestInit): Promise<PostBriefView> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const body = await res.json().catch(() => null);
  if (!body?.success) throw new Error(typeof body?.error === "string" ? body.error : "That did not work. Try again.");
  return body.data;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "That did not work. Try again.");

export function PostBrief({ mediaId, accountId }: { mediaId: string; accountId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [drafts, setDrafts] = useState<Drafts>({});
  const [busy, setBusy] = useState<"save" | "read" | null>(null);
  const [notice, setNotice] = useState<{ at: "save" | "read"; ok: boolean; text: string } | null>(null);
  const query = `?instagramAccountId=${encodeURIComponent(accountId)}`;

  const load = useCallback(
    () =>
      call(`/api/posts/${mediaId}/brief${query}`)
        .then((post) => setState({ status: "ready", post }))
        .catch((error) => setState({ status: "error", message: messageOf(error) })),
    [mediaId, query]
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (state.status === "loading") return <div className="panel h-64 rounded" aria-busy="true" />;
  if (state.status === "error") {
    return (
      <div className="panel rounded p-8 text-center">
        <p className="text-sm text-muted">{state.message}</p>
      </div>
    );
  }
  const { post } = state;
  const changed = BRIEF_FIELDS.filter((f) => drafts[f] !== undefined && drafts[f] !== post.brief?.[f]);

  /** Keeps the pictures already on screen: only the first load fetches them. */
  async function change(kind: "save" | "read", done: string, work: () => Promise<PostBriefView>) {
    setBusy(kind);
    setNotice(null);
    try {
      const next = await work();
      setState({ status: "ready", post: { ...next, slides: post.slides } });
      if (kind === "save") setDrafts({});
      setNotice({ at: kind, ok: true, text: done });
    } catch (error) {
      setNotice({ at: kind, ok: false, text: messageOf(error) });
    }
    setBusy(null);
  }

  const patch = (edit: Partial<Record<BriefField, string | null>>) =>
    call(`/api/posts/${mediaId}/brief`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instagramAccountId: accountId, ...edit }),
    });
  const save = () => change("save", "Saved. Replies use it from now on.", () => patch(Object.fromEntries(changed.map((f) => [f, drafts[f]!]))));
  const undo = (f: BriefField) =>
    change("save", "Back to what was read.", () => patch({ [f]: null }));
  const readAgain = () =>
    change("read", "Read again. Your corrections are kept.", () =>
      call(`/api/posts/${mediaId}/brief/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instagramAccountId: accountId }),
      })
    );

  // Shown beside the button that was pressed: the two are a screen apart on a phone.
  const line = notice && (
    <p className={`mt-2 text-sm ${notice.ok ? "text-success" : "text-error"}`} role={notice.ok ? "status" : "alert"}>
      {notice.text}
    </p>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,340px)_1fr]">
      <PostItself post={post} />

      <div className="panel min-w-0 rounded p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-2xl">What this post is about</h2>
            <p className="mt-1 max-w-prose text-sm text-muted">
              Replies to comments and DMs use this to know the post. Fix anything that is wrong.
            </p>
          </div>
          <button type="button" className={quiet} disabled={busy !== null} onClick={() => void readAgain()}>
            {busy === "read" ? "Reading…" : post.brief ? "Read it again" : "Read it now"}
          </button>
        </div>

        <p className="mt-3 text-xs text-muted" role="status">
          {busy === "read" ? "Looking at the post. This can take a minute." : readingLine(post)}
        </p>
        {notice?.at === "read" && line}

        {post.brief && (
          <form
            className="mt-6 space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {BRIEF_FIELDS.map((f) => {
              const value = drafts[f] ?? post.brief![f];
              const corrected = post.corrected_fields.includes(f);
              return (
                <div key={f}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <label htmlFor={`brief-${f}`} className="text-sm font-medium text-foreground">
                      {FIELD_LABELS[f].label}
                    </label>
                    {corrected && (
                      <span className="text-xs text-accent">
                        Your words.{" "}
                        <button type="button" className="min-h-6 underline underline-offset-2 disabled:opacity-50" disabled={busy !== null} onClick={() => void undo(f)}>
                          Use what was read
                        </button>
                      </span>
                    )}
                  </div>
                  <textarea
                    id={`brief-${f}`}
                    className={`${field} mt-1`}
                    rows={Math.min(8, Math.max(2, Math.ceil(value.length / 80)))}
                    maxLength={4000}
                    value={value}
                    placeholder={f === "said" ? "Nothing is said aloud" : "Nothing found"}
                    onChange={(e) => setDrafts({ ...drafts, [f]: e.target.value })}
                  />
                </div>
              );
            })}
            <button type="submit" className={primary} disabled={busy !== null || changed.length === 0}>
              {busy === "save" ? "Saving…" : "Save corrections"}
            </button>
            {notice?.at === "save" && line}
          </form>
        )}
      </div>
    </div>
  );
}

/** Pure: one line on how far the reading got. */
export function readingLine(post: Pick<PostBriefView, "status" | "version" | "coverage" | "read_at" | "last_error">): string {
  const when = post.read_at ? new Date(post.read_at).toLocaleString() : "";
  if (post.status === "error") {
    const why = `The last try failed: ${post.last_error ?? "no reason given"}. It is tried again by itself.`;
    return post.version > 0 ? `Read from ${post.coverage} on ${when}. ${why}` : `${why} Until then replies use the caption only.`;
  }
  if (post.version > 0) return `Read from ${post.coverage} on ${when}.`;
  return "Not read yet. New posts are read within a few minutes; until then replies use the caption only.";
}

function PostItself({ post }: { post: PostBriefView }) {
  const [at, setAt] = useState(0);
  const slide = post.slides[at];
  return (
    <aside className="space-y-3 lg:sticky lg:top-6 lg:self-start" aria-label="The post">
      {slide?.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a signed Instagram address that expires
        <img src={slide.url} alt={post.slides.length > 1 ? `Slide ${at + 1} of ${post.slides.length}` : "The post"} className="max-h-72 rounded border border-border lg:max-h-none lg:w-full" />
      ) : (
        <div className="grid h-48 place-items-center rounded border border-border bg-surface text-sm text-muted">No picture from Instagram</div>
      )}
      {post.slides.length > 1 && (
        <div className="flex items-center justify-between gap-2">
          <button type="button" className={quiet} disabled={at === 0} onClick={() => setAt(at - 1)}>
            Previous
          </button>
          <span className="text-xs text-muted">
            {at + 1} of {post.slides.length}
          </span>
          <button type="button" className={quiet} disabled={at === post.slides.length - 1} onClick={() => setAt(at + 1)}>
            Next
          </button>
        </div>
      )}
      {slide?.type === "video" && slide.url && <p className="text-xs text-muted">The cover of the video.</p>}
      {post.caption && <p className="max-h-32 overflow-y-auto whitespace-pre-wrap lg:max-h-72 break-words text-sm text-foreground">{post.caption}</p>}
      {post.permalink && (
        <a href={post.permalink} target="_blank" rel="noopener noreferrer" className="inline-block text-sm text-accent hover:underline">
          Open on Instagram
        </a>
      )}
    </aside>
  );
}
