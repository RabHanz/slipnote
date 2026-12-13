/**
 * Pure: turn what a knowledge source returned into passages, each with the link
 * it came from, so an answer cites a real page. Markdown and text split by
 * heading and paragraph (lib/smart/dm-answer.ts splitDocs); HTML is reduced to
 * that shape first; a sitemap is a list of pages; CSV is one passage per row;
 * JSON one per item. PDF text is extracted before it gets here.
 */
import { createHash } from "node:crypto";
import { docsPages, splitDocs } from "@/lib/smart/dm-answer";

export type Chunk = { title: string; body: string; url: string | null };
export type Page = { title: string; url: string };
export type Format = "markdown" | "html" | "sitemap" | "csv" | "json" | "pdf";

// A large llms-full.txt (The Margin's is about 2,300 passages) must fit whole; past this a source is cut.
export const MAX_CHUNKS = 10_000;

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** What a body is, from its name, its content type and its first bytes. */
export function formatOf(name: string, contentType: string | null, head: string): Format {
  const n = name.toLowerCase().split("?")[0];
  const t = (contentType ?? "").toLowerCase();
  if (n.endsWith(".pdf") || t.includes("application/pdf") || head.startsWith("%PDF")) return "pdf";
  if (n.endsWith(".csv") || t.includes("text/csv")) return "csv";
  if (n.endsWith(".json") || t.includes("application/json")) return "json";
  if (/<urlset[\s>]|<sitemapindex[\s>]/.test(head)) return "sitemap";
  if (t.includes("text/html") || /^\s*(<!doctype html|<html)/i.test(head)) return "html";
  return "markdown";
}

/** HTML to the markdown-ish text splitDocs reads: headings, paragraphs, list items and links kept. */
export function htmlToText(html: string, base: string): string {
  const abs = (href: string) => {
    try {
      return new URL(href, base).toString();
    } catch {
      return href;
    }
  };
  return html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n\n${"#".repeat(Math.max(2, Number(n)))} ${t}\n\n`)
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, t) => `[${t}](${abs(href)})`)
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|section|article|li|ul|ol|table|tr|br)>|<br\s*\/?>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

/** The page URLs a sitemap lists (first `max`). */
export function sitemapUrls(xml: string, max = 30): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]).slice(0, max);
}

/** One line of CSV into fields, with quoted fields and doubled quotes. */
function csvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((f) => f.trim());
}

/** Pure: passages and the pages they link, for one body of text in a known format. */
export function chunkText(text: string, format: Exclude<Format, "pdf" | "sitemap">, title: string, url: string | null): { chunks: Chunk[]; pages: Page[] } {
  if (format === "csv") {
    // shortcut: a newline inside a quoted field splits the row; fine for FAQ and price lists, upgrade to a streaming parser if a source needs it.
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const head = csvLine(lines[0] ?? "");
    const chunks = lines.slice(1, MAX_CHUNKS + 1).map((line, i) => {
      const cells = csvLine(line);
      return { title: `${title}, row ${i + 1}`, body: head.map((h, j) => `${h || `column ${j + 1}`}: ${cells[j] ?? ""}`).join("; ").slice(0, 2500), url };
    });
    return { chunks: chunks.filter((c) => c.body.replace(/[^a-z0-9]/gi, "").length > 3), pages: [] };
  }
  if (format === "json") {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { chunks: [], pages: [] };
    }
    const items: [string, unknown][] = Array.isArray(data) ? data.map((v, i) => [`item ${i + 1}`, v]) : data && typeof data === "object" ? Object.entries(data) : [["value", data]];
    return {
      chunks: items.slice(0, MAX_CHUNKS).map(([k, v]) => ({ title: `${title}: ${k}`, body: (typeof v === "string" ? v : JSON.stringify(v)).slice(0, 2500), url })),
      pages: [],
    };
  }
  const md = format === "html" ? htmlToText(text, url ?? "https://invalid.local/") : text;
  // A plain text without headings is still one section under the source's title.
  const sections = splitDocs(/^#{1,3} /m.test(md) ? md : `## ${title}\n${md}`, url ?? "");
  return { chunks: sections.slice(0, MAX_CHUNKS).map((s) => ({ title: s.title || title, body: s.body, url: s.url || url })), pages: docsPages(md) };
}
