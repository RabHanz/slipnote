/**
 * Knowledge sources: read, re-chunk when changed, and load for the assembler.
 *
 * A refresh asks the source whether it changed (ETag or Last-Modified when the
 * server gives them, else the content hash) and, when it did, replaces the
 * chunks and bumps the version. The cron calls refreshDue() every five minutes;
 * a "change" source is looked at hourly, a "schedule" one every everyHours,
 * a "manual" one only when someone asks (knowledge.refresh).
 */
import type { KnowledgeSource } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { getUserMedia } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { fetchPublic } from "@/lib/net/public-url";
import { mergeBrief, postPassage } from "@/lib/posts/brief";
import { pdfToText } from "@/lib/smart/llm";
import { postSections } from "@/lib/smart/dm-answer";
import { publishEvent } from "@/lib/webhooks";
import { chunkText, formatOf, sha256, sitemapUrls, type Chunk, type Page } from "./chunk";

export const SOURCE_KINDS = ["url", "git", "file", "posts"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
const CHANGE_CHECK_MS = 60 * 60_000;
const MAX_BYTES = 10 * 1024 * 1024;

/** A file in a repository, read raw: github.com/<o>/<r>/blob/<ref>/<path> → raw.githubusercontent.com. */
export function rawGitUrl(url: string): string {
  const gh = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
  if (gh) return `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[3]}`;
  const gl = url.match(/^(https:\/\/gitlab\.com\/.+?)\/-\/blob\/(.+)$/);
  if (gl) return `${gl[1]}/-/raw/${gl[2]}`;
  return url;
}

type Read = { unchanged: true } | { unchanged: false; text: string; hashInput: string; chunks: Chunk[]; pages: Page[]; etag: string | null; lastModified: string | null };

async function readUrl(source: Pick<KnowledgeSource, "url" | "kind" | "title" | "etag" | "lastModified" | "contentHash">): Promise<Read> {
  const url = source.kind === "git" ? rawGitUrl(source.url!) : source.url!;
  const headers: Record<string, string> = { "User-Agent": "Slipnote-knowledge/1", Accept: "text/markdown, text/plain, text/html, application/json, text/csv, application/xml, application/pdf, */*;q=0.5" };
  if (source.etag) headers["If-None-Match"] = source.etag;
  if (source.lastModified) headers["If-Modified-Since"] = source.lastModified;
  const res = await fetchPublic(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (res.status === 304) return { unchanged: true };
  if (!res.ok) throw new Error(`The source answered ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error("The source is larger than 10 MB");
  const etag = res.headers.get("etag");
  const lastModified = res.headers.get("last-modified");
  const contentType = res.headers.get("content-type");
  const head = bytes.subarray(0, 600).toString("utf8");
  const format = formatOf(url, contentType, head);
  // Same bytes as last time: nothing to re-chunk, even without an ETag.
  const hashInput = format === "pdf" ? bytes.toString("base64") : bytes.toString("utf8");
  if (source.contentHash && sha256(hashInput) === source.contentHash) return { unchanged: true };
  if (format === "pdf") {
    const text = await pdfToText(bytes);
    return { unchanged: false, text, hashInput, ...chunkText(text, "markdown", source.title, url), etag, lastModified };
  }
  if (format === "sitemap") {
    // A sitemap is the list of pages: read each (up to 30) as HTML, one after another, gently.
    const chunks: Chunk[] = [];
    const pages: Page[] = [];
    for (const page of sitemapUrls(hashInput)) {
      try {
        const r = await fetchPublic(page, { headers: { "User-Agent": headers["User-Agent"] }, signal: AbortSignal.timeout(15_000) });
        if (!r.ok) continue;
        const html = await r.text();
        const title = html.match(/<title[^>]*>([^<]{1,120})<\/title>/i)?.[1]?.trim() ?? page;
        const out = chunkText(html, "html", title, page);
        chunks.push(...out.chunks.map((c) => ({ ...c, url: page })));
        pages.push({ title, url: page });
      } catch {
        // One page that fails does not fail the source.
      }
    }
    return { unchanged: false, text: hashInput, hashInput, chunks, pages, etag, lastModified };
  }
  return { unchanged: false, text: hashInput, hashInput, ...chunkText(hashInput, format, source.title, url), etag, lastModified };
}

async function readFile(source: KnowledgeSource): Promise<Read> {
  const file = await prisma.mediaFile.findFirst({ where: { token: source.mediaToken ?? "", workspaceId: source.workspaceId }, select: { name: true, mimeType: true, data: true } });
  if (!file) throw new Error("The uploaded file is gone");
  const bytes = Buffer.from(file.data);
  const format = formatOf(file.name, file.mimeType, bytes.subarray(0, 600).toString("utf8"));
  const hashInput = format === "pdf" ? bytes.toString("base64") : bytes.toString("utf8");
  if (source.contentHash && sha256(hashInput) === source.contentHash) return { unchanged: true };
  const text = format === "pdf" ? await pdfToText(bytes) : hashInput;
  const fmt = format === "pdf" || format === "sitemap" ? "markdown" : format;
  return { unchanged: false, text, hashInput, ...chunkText(text, fmt, source.title, source.url), etag: null, lastModified: null };
}

async function readPosts(source: KnowledgeSource): Promise<Read> {
  const account = await prisma.instagramAccount.findUnique({ where: { id: source.instagramAccountId }, select: { instagramId: true, accessToken: true } });
  if (!account?.accessToken) throw new Error("The account is not connected");
  const media = await getUserMedia(decryptToken(account.accessToken), 25, account.instagramId);
  const briefs = await prisma.postBrief.findMany({
    where: { instagramAccountId: source.instagramAccountId, mediaId: { in: media.map((m) => m.id) } },
    select: { mediaId: true, read: true, corrected: true },
  });
  const briefOf = new Map(briefs.map((b) => [b.mediaId, mergeBrief(b.read, b.corrected)]));
  const sections = postSections(media.map((m) => ({ ...m, caption: postPassage(m.caption ?? "", briefOf.get(m.id) ?? null) })));
  const hashInput = JSON.stringify(sections);
  if (source.contentHash && sha256(hashInput) === source.contentHash) return { unchanged: true };
  return { unchanged: false, text: hashInput, hashInput, chunks: sections, pages: [], etag: null, lastModified: null };
}

/** Read one source without writing anything: for checks, tests and setup drafts. */
export async function probeSource(source: Pick<KnowledgeSource, "kind" | "url" | "title"> & Partial<KnowledgeSource>) {
  const started = Date.now();
  try {
    // A probe reads the content whatever was stored, so it always reports what is there now.
    const fresh = { ...source, contentHash: null, etag: null, lastModified: null } as KnowledgeSource;
    const read =
      source.kind === "posts"
        ? await readPosts(fresh)
        : source.kind === "file"
          ? await readFile(fresh)
          : await readUrl({ url: source.url ?? null, kind: source.kind, title: source.title, etag: null, lastModified: null, contentHash: null });
    if (read.unchanged) return { ok: true as const, chunks: 0, pages: 0, contentHash: null, ms: Date.now() - started, sample: [] as Chunk[] };
    return { ok: true as const, chunks: read.chunks.length, pages: read.pages.length, contentHash: sha256(read.hashInput), ms: Date.now() - started, sample: read.chunks.slice(0, 3) };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : String(error), ms: Date.now() - started };
  }
}

/** Read a source and, when its content changed, replace its chunks and bump its version. */
export async function refreshSource(id: string): Promise<{ id: string; changed: boolean; version: number; status: string; error?: string }> {
  const source = await prisma.knowledgeSource.findUniqueOrThrow({ where: { id } });
  const now = new Date();
  try {
    const read = source.kind === "posts" ? await readPosts(source) : source.kind === "file" ? await readFile(source) : await readUrl(source);
    if (read.unchanged) {
      await prisma.knowledgeSource.update({ where: { id }, data: { checkedAt: now, status: "ok", lastError: null } });
      return { id, changed: false, version: source.version, status: "ok" };
    }
    const version = source.version + 1;
    const contentHash = sha256(read.hashInput);
    await prisma.$transaction([
      prisma.knowledgeChunk.deleteMany({ where: { sourceId: id } }),
      prisma.knowledgeChunk.createMany({
        data: read.chunks.map((c, ord) => ({ sourceId: id, instagramAccountId: source.instagramAccountId, version, ord, title: c.title.slice(0, 300), body: c.body, url: c.url })),
      }),
      prisma.knowledgeSource.update({
        where: { id },
        data: { version, contentHash, etag: read.etag, lastModified: read.lastModified, pages: read.pages, chunkCount: read.chunks.length, checkedAt: now, changedAt: now, status: "ok", lastError: null },
      }),
    ]);
    await publishEvent(source.workspaceId, "knowledge.changed", {
      source_id: id,
      instagram_account_id: source.instagramAccountId,
      kind: source.kind,
      title: source.title,
      url: source.url,
      version,
      content_hash: contentHash,
      chunks: read.chunks.length,
      changed_at: now.toISOString(),
    });
    return { id, changed: true, version, status: "ok" };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    // A source that fails keeps its last good chunks: an answer never loses knowledge to a flaky host.
    await prisma.knowledgeSource.update({ where: { id }, data: { checkedAt: now, status: "error", lastError: message } });
    return { id, changed: false, version: source.version, status: "error", error: message };
  }
}

/** Pure: is this source due for a look? */
export function isDue(s: Pick<KnowledgeSource, "refresh" | "everyHours" | "checkedAt" | "version" | "enabled">, now = Date.now()): boolean {
  if (!s.enabled) return false;
  if (!s.checkedAt || s.version === 0) return true;
  const age = now - s.checkedAt.getTime();
  if (s.refresh === "manual") return false;
  if (s.refresh === "schedule") return age >= s.everyHours * 3600_000;
  return age >= CHANGE_CHECK_MS;
}

/** Every account has its own posts as a source; the cron makes sure of it, then refreshes what is due. */
export async function refreshDue(limit = 20) {
  const accounts = await prisma.instagramAccount.findMany({ where: { knowledgeSources: { none: { kind: "posts" } } }, select: { id: true, workspaceId: true } });
  for (const a of accounts) {
    await prisma.knowledgeSource.create({
      data: { workspaceId: a.workspaceId, instagramAccountId: a.id, kind: "posts", title: "Your recent posts", refresh: "schedule", everyHours: 1, addedBy: [{ kind: "system", ref: "slipnote:knowledge", verified: "none" }] },
    });
  }
  const candidates = await prisma.knowledgeSource.findMany({ where: { enabled: true }, orderBy: { checkedAt: { sort: "asc", nulls: "first" } }, take: 500 });
  const due = candidates.filter((s) => isDue(s)).slice(0, limit);
  const results = [];
  for (const s of due) results.push(await refreshSource(s.id));
  return { checked: results.length, changed: results.filter((r) => r.changed).length, failed: results.filter((r) => r.status === "error").length, results };
}

export type KnowledgeChunkRow = Chunk & { id: string; sourceId: string; version: number };
export type LoadedKnowledge = { chunks: KnowledgeChunkRow[]; pages: Page[]; sources: Map<string, { title: string; kind: string; version: number; contentHash: string | null }> };

/** Everything one account knows, for the assembler's knowledge slot. Never another account's rows. */
export async function loadKnowledge(instagramAccountId: string): Promise<LoadedKnowledge> {
  const sources = await prisma.knowledgeSource.findMany({
    where: { instagramAccountId, enabled: true, version: { gt: 0 } },
    select: { id: true, title: true, kind: true, version: true, contentHash: true, pages: true },
  });
  const chunks = sources.length
    ? await prisma.knowledgeChunk.findMany({
        where: { instagramAccountId, sourceId: { in: sources.map((s) => s.id) } },
        select: { id: true, sourceId: true, version: true, title: true, body: true, url: true },
        orderBy: [{ sourceId: "asc" }, { ord: "asc" }],
      })
    : [];
  const pages = sources.flatMap((s) => (Array.isArray(s.pages) ? (s.pages as Page[]) : []));
  return { chunks, pages, sources: new Map(sources.map((s) => [s.id, { title: s.title, kind: s.kind, version: s.version, contentHash: s.contentHash }])) };
}

/**
 * The single knowledgeUrl accounts had before sources, kept as a door onto the
 * account's oldest URL source so existing callers of update_account keep working.
 */
export async function legacyKnowledgeUrl(instagramAccountId: string): Promise<string | null> {
  const first = await prisma.knowledgeSource.findFirst({ where: { instagramAccountId, kind: "url" }, orderBy: { createdAt: "asc" }, select: { url: true } });
  return first?.url ?? null;
}

export async function setLegacyKnowledgeUrl(workspaceId: string, instagramAccountId: string, url: string | null, addedBy: unknown[]): Promise<void> {
  const first = await prisma.knowledgeSource.findFirst({ where: { instagramAccountId, kind: "url" }, orderBy: { createdAt: "asc" }, select: { id: true, url: true } });
  if (!url) {
    if (first) await prisma.knowledgeSource.delete({ where: { id: first.id } });
    return;
  }
  if (first?.url === url) return;
  const row = first
    ? await prisma.knowledgeSource.update({ where: { id: first.id }, data: { url, etag: null, lastModified: null, contentHash: null, status: "pending" } })
    : await prisma.knowledgeSource.create({ data: { workspaceId, instagramAccountId, kind: "url", title: "Docs", url, addedBy: addedBy as never } });
  void refreshSource(row.id).catch(() => undefined);
}
