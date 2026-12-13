"use client";

/**
 * What an account knows, the procedures it follows and the tools it may use,
 * with a box to ask it a question as a dry run and a one-step setup draft.
 * Every button here calls the same capability an agent calls.
 */

import { useCallback, useEffect, useState } from "react";

type Source = { id: string; kind: string; title: string; url: string | null; refresh: string; every_hours: number; status: string; last_error: string | null; version: number; chunks: number; checked_at: string | null };
type Skill = { id: string; name: string; description: string; status: string; version: number; source_url: string | null; pending: { description?: string } | null; last_error: string | null };
type Tool = { id: string; name: string; description: string; kind: string; method: string; url: string; effect: string; risk_class: string; enabled: boolean; has_credential: boolean; allowed_tools: { name: string; effect: string }[] };
type Draft = {
  evidence: { posts: number; owner_replies: number; campaigns: number };
  voice: { current: string | null; draft: string; kept_rulings: string[] };
  sources: { title: string; url: string | null; check: { ok: boolean; chunks?: number; error?: string } }[];
  skills: string[];
  escalation: { current: string; proposed: string; why: string };
  notes: string[];
};

const field = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none";
const primary = "rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50";
const quiet = "rounded-lg border border-border px-3 py-1.5 text-xs text-muted hover:text-foreground disabled:opacity-50";

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: "no-store", ...init });
  const data = await res.json().catch(() => null);
  if (!data?.success) throw new Error(typeof data?.error === "string" ? data.error : "That did not work. Try again.");
  return data.data;
}
const post = (url: string, body: unknown) => call(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const KIND: Record<string, string> = { url: "Web page or llms.txt", git: "Repository file", file: "Uploaded file", posts: "Your posts" };

export default function AccountBrainPanel({ accountId }: { accountId: string }) {
  const base = `/api/instagram/accounts/${accountId}`;
  const [sources, setSources] = useState<Source[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newSource, setNewSource] = useState({ kind: "url", url: "", title: "" });
  const [newSkill, setNewSkill] = useState("");
  const [newTool, setNewTool] = useState({ kind: "http", name: "", description: "", method: "GET", url: "", credential: "", allowed: "" });
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<unknown>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const load = useCallback(async () => {
    const [s, k, t] = await Promise.all([call(`${base}/knowledge`), call(`${base}/skills`), call(`${base}/tools`)]).catch(() => [[], [], []]);
    setSources(s);
    setSkills(k);
    setTools(t);
  }, [base]);

  useEffect(() => {
    // Loader; setState happens after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function run(key: string, work: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await work();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.");
    }
    setBusy(null);
  }

  async function upload(file: File) {
    const form = new FormData();
    form.set("kind", "file");
    form.set("file", file);
    await run("upload", () => call(`${base}/knowledge`, { method: "POST", body: form }));
  }

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-error">{error}</p>}

      <section className="space-y-2" aria-labelledby="knowledge-h">
        <h3 id="knowledge-h" className="label-mono !text-foreground">What it knows</h3>
        <p className="text-xs text-muted">Answers come from these, with the page they came from. Each is read again when it changes, so editing your docs is enough.</p>
        {sources.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
            <span className="font-medium text-foreground">{s.title}</span>
            <span className="text-xs text-muted">{KIND[s.kind] ?? s.kind}</span>
            <span className={`text-xs ${s.status === "error" ? "text-error" : "text-muted"}`}>
              {s.status === "error" ? `could not read: ${s.last_error}` : s.version ? `version ${s.version}, ${s.chunks} passages` : "not read yet"}
            </span>
            <span className="ml-auto flex gap-2">
              <button type="button" className={quiet} disabled={busy === s.id} onClick={() => void run(s.id, () => post(`/api/knowledge/${s.id}/refresh`, {}))}>Read again</button>
              <button type="button" className={quiet} disabled={busy === s.id} onClick={() => void run(s.id, () => call(`/api/knowledge/${s.id}`, { method: "DELETE" }))}>Remove</button>
            </span>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <select value={newSource.kind} onChange={(e) => setNewSource({ ...newSource, kind: e.target.value })} className={`${field} sm:w-48`} aria-label="Kind of source">
            <option value="url">Web page, llms.txt or sitemap</option>
            <option value="git">Repository file</option>
          </select>
          <input value={newSource.url} onChange={(e) => setNewSource({ ...newSource, url: e.target.value })} placeholder="https://" className={`${field} flex-1`} aria-label="Source address" />
          <input value={newSource.title} onChange={(e) => setNewSource({ ...newSource, title: e.target.value })} placeholder="Name (optional)" className={`${field} sm:w-40`} aria-label="Source name" />
          <button
            type="button"
            className={primary}
            disabled={busy === "source" || !newSource.url.trim()}
            onClick={() =>
              void run("source", async () => {
                await post(`${base}/knowledge`, { kind: newSource.kind, url: newSource.url.trim(), title: newSource.title.trim() || undefined });
                setNewSource({ kind: "url", url: "", title: "" });
              })
            }
          >
            Add
          </button>
        </div>
        <label className="block text-xs text-muted">
          Or upload a file (Markdown, text, CSV, JSON or PDF, up to 10 MB)
          <input type="file" accept=".md,.markdown,.txt,.csv,.json,.pdf" disabled={busy === "upload"} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} className="mt-1 block text-sm" />
        </label>
      </section>

      <section id="skills" className="space-y-2" aria-labelledby="skills-h">
        <h3 id="skills-h" className="label-mono !text-foreground">How it handles things</h3>
        <p className="text-xs text-muted">Skills are short procedures in the SKILL.md format. One is used only when a message is what its description says, so you can have many.</p>
        {skills.map((s) => (
          <div key={s.id} className="space-y-1 rounded-lg border border-border px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">{s.name}</span>
              <span className="text-xs text-muted">version {s.version}{s.status === "pending" ? ", waiting for you" : s.status === "off" ? ", off" : ""}</span>
              <span className="ml-auto flex gap-2">
                {(s.pending || s.status === "pending") && (
                  <button type="button" className={quiet} disabled={busy === s.id} onClick={() => void run(s.id, () => post(`/api/skills/${s.id}/accept`, {}))}>
                    {s.pending ? "Use the new version" : "Turn on"}
                  </button>
                )}
                <button type="button" className={quiet} disabled={busy === s.id} onClick={() => void run(s.id, () => call(`/api/skills/${s.id}`, { method: "DELETE" }))}>Remove</button>
              </span>
            </div>
            <p className="text-xs text-muted">{s.description}</p>
            {s.pending && <p className="text-xs text-foreground">A newer version is at its source: {s.pending.description}</p>}
          </div>
        ))}
        <textarea
          value={newSkill}
          onChange={(e) => setNewSkill(e.target.value)}
          rows={5}
          placeholder={"---\nname: stuck-on-the-guide\ndescription: Use when someone who got the guide says it is not working.\n---\n1. Ask which step they reached.\n2. …\n\nOr paste the https:// address of a SKILL.md."}
          className={`${field} resize-y font-mono text-xs`}
          aria-label="New skill"
        />
        <button
          type="button"
          className={primary}
          disabled={busy === "skill" || !newSkill.trim()}
          onClick={() =>
            void run("skill", async () => {
              const text = newSkill.trim();
              await post(`${base}/skills`, /^https:\/\/\S+$/.test(text) ? { url: text } : { content: text });
              setNewSkill("");
            })
          }
        >
          Add skill
        </button>
      </section>

      <section className="space-y-2" aria-labelledby="tools-h">
        <h3 id="tools-h" className="label-mono !text-foreground">What it can look up</h3>
        <p className="text-xs text-muted">A tool that only reads can run while it answers. A tool that changes or sends anything never runs from a DM: it waits for your yes under Settings, Agents.</p>
        {tools.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
            <span className="font-medium text-foreground">{t.name}</span>
            <span className="text-xs text-muted">
              {t.kind === "mcp" ? `MCP: ${t.allowed_tools.map((a) => `${a.name} (${a.effect === "read" ? "reads" : "waits for you"})`).join(", ")}` : `${t.method}, ${t.effect === "read" ? "reads" : "waits for you"}`}
              {t.has_credential ? ", with a key" : ""}
            </span>
            <span className="ml-auto flex gap-2">
              <button type="button" className={quiet} disabled={busy === t.id} onClick={() => void run(t.id, () => post(`/api/tools/${t.id}/enable`, { enabled: !t.enabled }))}>{t.enabled ? "Turn off" : "Turn on"}</button>
              <button type="button" className={quiet} disabled={busy === t.id} onClick={() => void run(t.id, () => call(`/api/tools/${t.id}`, { method: "DELETE" }))}>Remove</button>
            </span>
          </div>
        ))}
        <div className="grid gap-2 sm:grid-cols-2">
          <select value={newTool.kind} onChange={(e) => setNewTool({ ...newTool, kind: e.target.value })} className={field} aria-label="Kind of tool">
            <option value="http">A web address (HTTP)</option>
            <option value="mcp">An MCP server</option>
          </select>
          <input value={newTool.name} onChange={(e) => setNewTool({ ...newTool, name: e.target.value })} placeholder="name, e.g. order_status" className={field} aria-label="Tool name" />
          <input value={newTool.description} onChange={(e) => setNewTool({ ...newTool, description: e.target.value })} placeholder="What it is for" className={`${field} sm:col-span-2`} aria-label="What the tool is for" />
          {newTool.kind === "http" && (
            <select value={newTool.method} onChange={(e) => setNewTool({ ...newTool, method: e.target.value })} className={field} aria-label="Method">
              {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          )}
          <input
            value={newTool.url}
            onChange={(e) => setNewTool({ ...newTool, url: e.target.value })}
            placeholder={newTool.kind === "http" ? "https://api.example.com/orders?user={person.username}" : "https://mcp.example.com/mcp"}
            className={field}
            aria-label="Tool address"
          />
          {newTool.kind === "mcp" && <input value={newTool.allowed} onChange={(e) => setNewTool({ ...newTool, allowed: e.target.value })} placeholder="Tools it may use, comma separated" className={field} aria-label="Allowed MCP tools" />}
          <input type="password" value={newTool.credential} onChange={(e) => setNewTool({ ...newTool, credential: e.target.value })} placeholder="Key (optional, stored encrypted)" className={field} aria-label="Tool key" autoComplete="off" />
        </div>
        <button
          type="button"
          className={primary}
          disabled={busy === "tool" || !newTool.name.trim() || !newTool.url.trim()}
          onClick={() =>
            void run("tool", async () => {
              await post(`${base}/tools`, {
                kind: newTool.kind,
                name: newTool.name.trim(),
                description: newTool.description.trim(),
                method: newTool.method,
                url: newTool.url.trim(),
                credential: newTool.credential || undefined,
                allowed_tools: newTool.kind === "mcp" ? newTool.allowed.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
              });
              setNewTool({ kind: "http", name: "", description: "", method: "GET", url: "", credential: "", allowed: "" });
            })
          }
        >
          Add tool
        </button>
      </section>

      <section className="space-y-2" aria-labelledby="test-h">
        <h3 id="test-h" className="label-mono !text-foreground">Ask it something</h3>
        <p className="text-xs text-muted">A dry run: nothing is sent or remembered. You see the answer and what it stood on.</p>
        <div className="flex gap-2">
          <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="A question someone might DM you" className={`${field} flex-1`} aria-label="Test question" />
          <button type="button" className={primary} disabled={busy === "test" || !question.trim()} onClick={() => void run("test", async () => setAnswer(await post(`${base}/test-answer`, { question })))}>Ask</button>
        </div>
        {answer !== null && <pre className="max-h-80 overflow-auto rounded-lg bg-surface p-3 text-xs text-foreground">{JSON.stringify(answer, null, 2)}</pre>}
      </section>

      <section className="space-y-2" aria-labelledby="setup-h">
        <h3 id="setup-h" className="label-mono !text-foreground">Draft my setup</h3>
        <p className="text-xs text-muted">Reads your recent posts and the replies you typed yourself, then drafts your voice, checks every source and suggests skills. Nothing changes until you choose.</p>
        <button type="button" className={primary} disabled={busy === "setup"} onClick={() => void run("setup", async () => setDraft(await post(`${base}/setup`, {})))}>
          {busy === "setup" ? "Reading…" : "Draft it"}
        </button>
        {draft && (
          <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
            <p className="text-xs text-muted">From {draft.evidence.posts} posts, {draft.evidence.owner_replies} of your own replies and {draft.evidence.campaigns} campaigns.</p>
            <label className="block text-xs text-muted">
              Voice draft
              <textarea readOnly value={draft.voice.draft} rows={8} className={`${field} mt-1 resize-y`} />
            </label>
            <button
              type="button"
              className={quiet}
              disabled={busy === "voice"}
              onClick={() => void run("voice", () => call(base, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ brandVoice: draft.voice.draft }) }))}
            >
              Use this voice
            </button>
            <ul className="space-y-1 text-xs text-muted">
              {draft.sources.map((s, i) => (
                <li key={i}>{s.title}: {s.check.ok ? `reads, ${s.check.chunks ?? 0} passages` : `does not read (${s.check.error})`}</li>
              ))}
            </ul>
            {draft.skills.map((md, i) => (
              <div key={i} className="space-y-1">
                <pre className="overflow-auto rounded-lg bg-surface p-2 text-xs text-foreground">{md}</pre>
                <button type="button" className={quiet} disabled={busy === `skill${i}`} onClick={() => void run(`skill${i}`, () => post(`${base}/skills`, { content: md }))}>Add this skill</button>
              </div>
            ))}
            <p className="text-xs text-muted">Escalation: {draft.escalation.proposed} ({draft.escalation.why})</p>
            {draft.notes.map((n) => (
              <p key={n} className="text-xs text-error">{n}</p>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
