"use client";

/**
 * One Instagram account's message setup, in plain words: how you sound (for
 * Smart replies), the welcome message, the ice-breaker questions people see
 * when they open a new chat, and how the resource email looks.
 */

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { Toggle } from "@/components/form-bits";
import AccountBrainPanel from "@/components/account-brain-panel";

interface IceBreaker {
  question: string;
  answer: string;
}

interface MenuItem {
  title: string;
  answer?: string;
  url?: string;
}

interface AccountSetup {
  id: string;
  username: string;
  brandVoice: string | null;
  smartProvider: "gemini" | "claude";
  smartDailyLimit: number;
  welcomeMessageEnabled: boolean;
  welcomeMessage: string | null;
  followThanksEnabled: boolean;
  followThanksMessage: string | null;
  unofficialFollowerFeedEnabled: boolean;
  iceBreakers: IceBreaker[];
  persistentMenu: MenuItem[];
  outgoingWebhookUrl: string | null;
  defaultReplyMessage: string | null;
  capiDatasetId: string | null;
  capiConnected: boolean;
  excludedPostCodes: string[];
  smartDmAnswersEnabled: boolean;
  escalationReply: "partial" | "hold" | "handoff";
  capiAccessToken?: string;
  leadEmailFromName: string | null;
  leadEmailLogoUrl: string | null;
  leadEmailColor: string | null;
  live: { question: string; payload: string }[] | null;
  liveError: string | null;
  smartModelReady: boolean;
  claudeAvailable: boolean;
}

const input =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none";

function Card({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section className="panel rounded p-4 sm:p-6">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mt-1 mb-4 text-xs text-muted">{hint}</p>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function SaveButton({
  section,
  busy,
  saved,
  onClick,
}: {
  section: string;
  busy: string | null;
  saved: string | null;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={onClick}
        disabled={busy !== null}
        className="rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
      >
        {busy === section ? "Saving…" : "Save"}
      </button>
      {saved === section && <span className="text-xs text-success">Saved</span>}
    </div>
  );
}

interface QueuedFollower {
  username: string;
  detectedAt: string;
  source: string;
}

/** New followers handed in by an outside collector, to welcome by hand. */
function NewFollowerQueue({ accountId }: { accountId: string }) {
  const [rows, setRows] = useState<QueuedFollower[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/instagram/accounts/${accountId}/new-followers`, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => (p.success ? setRows(p.data.queued) : setError(p.error ?? "Could not load the list")))
      .catch(() => setError("Could not load the list"));
  }, [accountId]);

  async function mark(username: string, status: "SENT" | "SKIPPED") {
    const res = await fetch(`/api/instagram/accounts/${accountId}/new-followers`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, status }),
    });
    const p = await res.json().catch(() => null);
    if (p?.success) setRows((r) => (r ?? []).filter((x) => x.username !== username));
    else setError(p?.error ?? "Could not save. Try again.");
  }

  if (error) return <p className="text-sm text-error">{error}</p>;
  if (!rows) return null;
  if (rows.length === 0) return <p className="text-xs text-muted">Nobody waiting.</p>;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {rows.map((r) => (
        <li key={r.username} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <a
            href={`https://ig.me/m/${r.username}`}
            target="_blank"
            rel="noreferrer"
            className="text-foreground underline-offset-2 hover:underline"
          >
            @{r.username}
          </a>
          <span className="flex gap-2">
            <button type="button" onClick={() => void mark(r.username, "SENT")} className="text-xs text-accent">
              welcomed
            </button>
            <button type="button" onClick={() => void mark(r.username, "SKIPPED")} className="text-xs text-muted">
              skip
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function AccountSetupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<AccountSetup | null>(null);
  const [draft, setDraft] = useState<AccountSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/instagram/accounts/${id}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => {
        if (!p.success) return setError(p.error ?? "Could not load this account");
        setData(p.data);
        setDraft(p.data);
      })
      .catch(() => setError("Could not load this account"));
  }, [id]);

  async function save(section: string, patch: Partial<AccountSetup>) {
    setBusy(section);
    setError(null);
    setSaved(null);
    const res = await fetch(`/api/instagram/accounts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const p = await res.json().catch(() => null);
    if (p?.success) {
      setData(p.data);
      setDraft((d) => ({ ...(d ?? p.data), ...p.data }));
      setSaved(section);
    } else {
      setError(p?.error ?? "Could not save. Try again.");
    }
    setBusy(null);
  }

  if (error && !draft) return <p className="text-sm text-error">{error}</p>;
  if (!draft || !data) return <div className="panel rounded p-8 h-64" />;

  const set = (patch: Partial<AccountSetup>) => setDraft({ ...draft, ...patch });
  const breakers = draft.iceBreakers;
  const setBreaker = (i: number, patch: Partial<IceBreaker>) =>
    set({ iceBreakers: breakers.map((b, idx) => (idx === i ? { ...b, ...patch } : b)) });
  const saveProps = (section: string) => ({ section, busy, saved });

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <div>
        <Link href="/settings" className="text-xs text-muted hover:text-foreground">
          ← Settings
        </Link>
        <h1 className="mt-2 text-lg font-semibold text-foreground">
          Messages for @{data.username}
        </h1>
      </div>
      {error && <p className="text-sm text-error">{error}</p>}

      <Card
        title="Welcome message"
        hint="Sent once, the first time someone writes to you and none of your campaigns answers."
      >
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
          <span className="text-sm text-foreground">send a welcome message</span>
          <Toggle
            on={draft.welcomeMessageEnabled}
            onToggle={() => set({ welcomeMessageEnabled: !draft.welcomeMessageEnabled })}
          />
        </div>
        <textarea
          value={draft.welcomeMessage ?? ""}
          onChange={(e) => set({ welcomeMessage: e.target.value })}
          placeholder="Hey, thanks for the message! Ask me anything and I'll get back to you soon."
          rows={3}
          maxLength={1000}
          className={`${input} resize-none`}
        />
        <SaveButton
          {...saveProps("welcome")}
          onClick={() =>
            void save("welcome", {
              welcomeMessageEnabled: draft.welcomeMessageEnabled,
              welcomeMessage: draft.welcomeMessage?.trim() || null,
            })
          }
        />
      </Card>

      <Card
        title="Thanks for following"
        hint="Instagram tells apps nothing when someone follows you. So while you are talking to someone (their 24-hour window is open), Slipnote asks Instagram every few minutes whether they follow you, and the moment a no turns into a yes it sends this, once per person."
      >
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
          <span className="text-sm text-foreground">thank people who follow while we talk</span>
          <Toggle
            on={draft.followThanksEnabled}
            onToggle={() => set({ followThanksEnabled: !draft.followThanksEnabled })}
          />
        </div>
        <textarea
          value={draft.followThanksMessage ?? ""}
          onChange={(e) => set({ followThanksMessage: e.target.value })}
          placeholder="Thanks for the follow! Here's something extra while you're here: ..."
          rows={3}
          maxLength={1000}
          className={`${input} resize-none`}
          aria-label="Thanks for following message"
        />
        <SaveButton
          {...saveProps("follow-thanks")}
          onClick={() =>
            void save("follow-thanks", {
              followThanksEnabled: draft.followThanksEnabled,
              followThanksMessage: draft.followThanksMessage?.trim() || null,
            })
          }
        />
      </Card>

      <Card
        title="New followers, from outside Slipnote (unofficial, off)"
        hint="Instagram's official API never says who followed you. Tools that do it log in as you or scrape your follower list, and Instagram can lock or ban an account for that. With this on, a collector you run elsewhere can hand Slipnote new usernames, and they wait below for a welcome you send by hand. Slipnote never messages them itself. Leave it off on any account Instagram has flagged."
      >
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
          <span className="text-sm text-foreground">accept new followers from an outside collector</span>
          <Toggle
            on={draft.unofficialFollowerFeedEnabled}
            onToggle={() => set({ unofficialFollowerFeedEnabled: !draft.unofficialFollowerFeedEnabled })}
          />
        </div>
        <SaveButton
          {...saveProps("follower-feed")}
          onClick={() =>
            void save("follower-feed", { unofficialFollowerFeedEnabled: draft.unofficialFollowerFeedEnabled })
          }
        />
        {data.unofficialFollowerFeedEnabled && <NewFollowerQueue accountId={id} />}
      </Card>

      <Card
        title="Default reply"
        hint="For people who wrote before: when a message matches no campaign, this goes out, at most once a day per person. Leave it empty to stay quiet."
      >
        <textarea
          value={draft.defaultReplyMessage ?? ""}
          onChange={(e) => set({ defaultReplyMessage: e.target.value })}
          placeholder="Thanks for the message! I read every one and will reply soon."
          rows={3}
          maxLength={1000}
          className={`${input} resize-none`}
          aria-label="Default reply"
        />
        <SaveButton
          {...saveProps("default")}
          onClick={() => void save("default", { defaultReplyMessage: draft.defaultReplyMessage?.trim() || null })}
        />
      </Card>

      <Card
        title="Answer the DMs no campaign answers"
        hint="Answers come from your docs, your posts and what you taught it, in your account's voice, knowing what each person already got and did. When your input is needed (money, access, privacy, legal, a deal, a complaint, someone stuck, or a question it can't answer), you get a push, an email and an entry under Needs you in the Inbox, and your answer is remembered for the next person who asks. Spam gets nothing. Every decision is logged on the Diagnostics page."
      >
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
          <span className="text-sm text-foreground">answer DMs</span>
          <Toggle
            on={draft.smartDmAnswersEnabled}
            onToggle={() => set({ smartDmAnswersEnabled: !draft.smartDmAnswersEnabled })}
          />
        </div>
        <label className="flex flex-col gap-1.5 text-sm text-foreground">
          While you are asked, the person hears
          <select
            value={draft.escalationReply ?? "partial"}
            onChange={(e) => set({ escalationReply: e.target.value as AccountSetup["escalationReply"] })}
            className={input}
          >
            <option value="partial">the part it can answer, and one question (never &quot;someone will check&quot;)</option>
            <option value="hold">nothing until you answer</option>
            <option value="handoff">&quot;Thanks, I&apos;m getting a person on this.&quot; (a team answers)</option>
          </select>
        </label>
        <SaveButton
          {...saveProps("dmanswers")}
          onClick={() =>
            void save("dmanswers", {
              smartDmAnswersEnabled: draft.smartDmAnswersEnabled,
              escalationReply: draft.escalationReply,
            })
          }
        />
      </Card>

      <Card
        title="What it knows, how it handles things, what it can look up"
        hint="Every reply on this account (comment replies, DM openers and DM answers) uses these. They are this account's alone."
      >
        <AccountBrainPanel accountId={id} />
      </Card>

      <Card
        title="Ice breakers"
        hint="Up to 4 questions people can tap when they open a chat with you on the Instagram app. Each one gets the answer you write here."
      >
        {breakers.map((b, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-center gap-2">
              <input
                value={b.question}
                onChange={(e) => setBreaker(i, { question: e.target.value })}
                placeholder="What is this?"
                maxLength={80}
                className={input}
                aria-label={`Question ${i + 1}`}
              />
              <button
                type="button"
                onClick={() => set({ iceBreakers: breakers.filter((_, idx) => idx !== i) })}
                className="shrink-0 rounded px-2 py-1 text-xs text-muted hover:text-error"
              >
                Remove
              </button>
            </div>
            <textarea
              value={b.answer}
              onChange={(e) => setBreaker(i, { answer: e.target.value })}
              placeholder="The answer they get when they tap it"
              rows={2}
              maxLength={1000}
              className={`${input} resize-none`}
              aria-label={`Answer ${i + 1}`}
            />
          </div>
        ))}
        {breakers.length < 4 && (
          <button
            type="button"
            onClick={() => set({ iceBreakers: [...breakers, { question: "", answer: "" }] })}
            className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted hover:text-foreground"
          >
            + Add a question
          </button>
        )}
        <p className="text-xs text-muted" data-testid="ice-breakers-live">
          {data.liveError
            ? `Could not check Instagram: ${data.liveError}`
            : data.live && data.live.length > 0
              ? `On Instagram now: ${data.live.map((q) => `"${q.question}"`).join(", ")}`
              : "None on Instagram yet."}
        </p>
        <SaveButton
          {...saveProps("ice")}
          onClick={() =>
            void save("ice", {
              iceBreakers: breakers
                .map((b) => ({ question: b.question.trim(), answer: b.answer.trim() }))
                .filter((b) => b.question && b.answer),
            })
          }
        />
      </Card>

      <Card
        title="DM menu"
        hint="Up to 5 items in the menu beside the message box in a chat with you. Each one answers in the chat or opens a link. Instagram updates open chats when people refresh their inbox."
      >
        {draft.persistentMenu.map((m, i) => {
          const setItem = (patch: Partial<MenuItem>) =>
            set({ persistentMenu: draft.persistentMenu.map((x, idx) => (idx === i ? { ...x, ...patch } : x)) });
          return (
            <div key={i} className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center gap-2">
                <input
                  value={m.title}
                  onChange={(e) => setItem({ title: e.target.value })}
                  placeholder="Prices"
                  maxLength={30}
                  className={input}
                  aria-label={`Menu item ${i + 1}`}
                />
                <button
                  type="button"
                  onClick={() => set({ persistentMenu: draft.persistentMenu.filter((_, idx) => idx !== i) })}
                  className="shrink-0 rounded px-2 py-1 text-xs text-muted hover:text-error"
                >
                  Remove
                </button>
              </div>
              <input
                value={m.url ?? ""}
                onChange={(e) => setItem({ url: e.target.value })}
                placeholder="A link it opens (or leave empty and write an answer)"
                className={input}
                aria-label={`Menu link ${i + 1}`}
              />
              {!m.url && (
                <textarea
                  value={m.answer ?? ""}
                  onChange={(e) => setItem({ answer: e.target.value })}
                  placeholder="The answer they get when they tap it"
                  rows={2}
                  maxLength={1000}
                  className={`${input} resize-none`}
                  aria-label={`Menu answer ${i + 1}`}
                />
              )}
            </div>
          );
        })}
        {draft.persistentMenu.length < 5 && (
          <button
            type="button"
            onClick={() => set({ persistentMenu: [...draft.persistentMenu, { title: "", answer: "" }] })}
            className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted hover:text-foreground"
          >
            + Add a menu item
          </button>
        )}
        <SaveButton
          {...saveProps("menu")}
          onClick={() =>
            void save("menu", {
              persistentMenu: draft.persistentMenu
                .map((m): MenuItem => ({
                  title: m.title.trim(),
                  ...(m.url?.trim() ? { url: m.url.trim() } : { answer: m.answer?.trim() ?? "" }),
                }))
                .filter((m) => m.title && (m.url || m.answer)),
            })
          }
        />
      </Card>

      <Card
        title="Send events to your tools"
        hint="Each DM sent and each email or phone collected is posted as JSON to this address. Use a Zapier or Make webhook, n8n, or a Google Sheets script."
      >
        <input
          value={draft.outgoingWebhookUrl ?? ""}
          onChange={(e) => set({ outgoingWebhookUrl: e.target.value })}
          placeholder="https://hooks.zapier.com/hooks/catch/…"
          className={input}
          aria-label="Webhook address"
        />
        <SaveButton
          {...saveProps("webhook")}
          onClick={() => void save("webhook", { outgoingWebhookUrl: draft.outgoingWebhookUrl?.trim() ?? "" })}
        />
      </Card>

      <Card
        title="Posts you answer yourself"
        hint="No campaign replies to comments on these posts, even one set to any post. Paste the post's link or its code."
      >
        <input
          value={draft.excludedPostCodes.join(", ")}
          onChange={(e) => set({ excludedPostCodes: e.target.value.split(",") })}
          placeholder="https://www.instagram.com/p/Df7rN5HI2Ii/"
          className={input}
          aria-label="Posts you answer yourself"
        />
        <SaveButton
          {...saveProps("excluded")}
          onClick={() =>
            void save("excluded", {
              excludedPostCodes: draft.excludedPostCodes
                .map((v) => v.trim().match(/(?:\/(?:p|reel)\/)?([\w-]{5,20})\/?$/)?.[1] ?? "")
                .filter(Boolean),
            })
          }
        />
      </Card>

      <Card
        title="Conversions API"
        hint="Each email, phone or answer someone sends becomes a LeadSubmitted event in your Meta dataset, and POST /api/service/purchase sends a Purchase. Ads Manager can then see which conversations turned into leads and sales."
      >
        <input
          value={draft.capiDatasetId ?? ""}
          onChange={(e) => set({ capiDatasetId: e.target.value.replace(/\D/g, "") })}
          placeholder="Dataset (pixel) id from Events Manager"
          className={input}
          aria-label="Dataset id"
        />
        <input
          type="password"
          value={draft.capiAccessToken ?? ""}
          onChange={(e) => set({ capiAccessToken: e.target.value })}
          placeholder={data.capiConnected ? "Token saved. Paste a new one to replace it" : "Conversions API access token"}
          className={input}
          aria-label="Conversions API token"
        />
        <SaveButton
          {...saveProps("capi")}
          onClick={() =>
            void save("capi", {
              capiDatasetId: draft.capiDatasetId?.trim() ?? "",
              ...(draft.capiAccessToken?.trim() ? { capiAccessToken: draft.capiAccessToken.trim() } : {}),
            })
          }
        />
      </Card>

      <Card
        title="How you sound"
        hint="Every reply uses this: comments, DM openers and DM answers. Who you are, how you talk, and your rulings on what a reply may and may not say. Example replies written as &quot;their comment&quot; -> &quot;your reply&quot; are never posted word for word, and &quot;US English&quot; switches on a spelling check."
      >
        <textarea
          value={draft.brandVoice ?? ""}
          onChange={(e) => set({ brandVoice: e.target.value })}
          placeholder="We make a calm planner for busy families. Warm, short, a little playful. No hype."
          rows={4}
          maxLength={4000}
          className={`${input} resize-none`}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">
            Assistant
            <select
              value={draft.smartProvider}
              onChange={(e) => set({ smartProvider: e.target.value as "gemini" | "claude" })}
              className={`${input} mt-1`}
            >
              <option value="gemini">Gemini Flash (free)</option>
              <option value="claude" disabled={!data.claudeAvailable}>
                Claude{data.claudeAvailable ? "" : " (needs a key on this server)"}
              </option>
            </select>
          </label>
          <label className="text-xs text-muted">
            Most smart replies per day
            <input
              type="number"
              min={0}
              max={10000}
              value={draft.smartDailyLimit}
              onChange={(e) =>
                set({ smartDailyLimit: Math.max(0, Math.floor(Number(e.target.value) || 0)) })
              }
              className={`${input} mt-1`}
            />
          </label>
        </div>
        {!data.smartModelReady && (
          <p className="text-xs text-warning">
            No assistant key is set on this server yet, so comments get your normal
            messages.
          </p>
        )}
        <SaveButton
          {...saveProps("voice")}
          onClick={() =>
            void save("voice", {
              brandVoice: draft.brandVoice?.trim() || null,
              smartProvider: draft.smartProvider,
              smartDailyLimit: draft.smartDailyLimit,
            })
          }
        />
      </Card>

      <Card
        title="Email to new leads"
        hint="When a campaign asks for an email address, the link also goes to their inbox. This is how that email looks."
      >
        <label className="block text-xs text-muted">
          From name
          <input
            value={draft.leadEmailFromName ?? ""}
            onChange={(e) => set({ leadEmailFromName: e.target.value })}
            placeholder={`@${data.username}`}
            maxLength={80}
            className={`${input} mt-1`}
          />
        </label>
        <label className="block text-xs text-muted">
          Logo address (a link to a PNG or JPG)
          <input
            value={draft.leadEmailLogoUrl ?? ""}
            onChange={(e) => set({ leadEmailLogoUrl: e.target.value })}
            placeholder="https://…/logo.png"
            className={`${input} mt-1`}
          />
        </label>
        <label className="flex items-center gap-3 text-xs text-muted">
          Button colour
          <input
            type="color"
            value={draft.leadEmailColor || "#111111"}
            onChange={(e) => set({ leadEmailColor: e.target.value })}
            className="h-8 w-12 rounded border border-border bg-surface"
          />
        </label>
        <SaveButton
          {...saveProps("email")}
          onClick={() =>
            void save("email", {
              leadEmailFromName: draft.leadEmailFromName?.trim() || null,
              leadEmailLogoUrl: draft.leadEmailLogoUrl?.trim() || "",
              leadEmailColor: draft.leadEmailColor || "",
            })
          }
        />
      </Card>
    </div>
  );
}
