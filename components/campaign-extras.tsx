"use client";

/**
 * The campaign settings that go beyond comment-to-DM: Smart replies, story
 * triggers, quick-reply buttons, more follow-up steps and lead capture. Kept
 * apart from the main builder so each piece stays small and readable.
 */

import { useEffect, useState } from "react";
import { Section, Toggle } from "@/components/form-bits";
import AttachmentPicker from "@/components/attachment-picker";
import { attachmentsOf, type Attachment } from "@/lib/media";

export interface QuickReplyOption {
  title: string;
  reply: string;
  campaignId?: string;
}
export interface FollowUpStep {
  delayMinutes: number;
  message: string;
  attachments?: Attachment[];
}

export interface CampaignExtras {
  quickReplyQuestion: string;
  quickReplies: QuickReplyOption[];
  followUpSteps: FollowUpStep[];
  followUpStopOnReply: boolean;
  leadCaptureEnabled: boolean;
  leadCaptureType: "email" | "phone" | "answer";
  leadCapturePrompt: string;
  storyReplyTriggerEnabled: boolean;
  storyMentionTriggerEnabled: boolean;
  smartRepliesEnabled: boolean;
  smartResourceDescription: string;
  smartApprovalFirstN: number;
  dmAttachments: Attachment[];
  openingDmAttachments: Attachment[];
  followUpAttachments: Attachment[];
  attachmentButtonLabel: string;
  liveCommentsEnabled: boolean;
  refKey: string;
  adTriggerEnabled: boolean;
  adIds: string[];
  addTags: string[];
  removeTags: string[];
  dmMessageVariants: string[];
  dmCards: CardItem[];
  condition: { type: "tag" | "field"; key: string; value?: string; not?: boolean } | null;
  conditionElseMessage: string;
  // Free-to-paid window: freeUntil is a datetime-local value in the editor, ISO once cleaned.
  freeUntil: string | null;
  freeClaimsCap: number | null;
  paidDmMessage: string;
  // Attribution: utm_campaign / utm_content on every link this campaign sends.
  utmCampaign: string;
  utmContent: string;
  httpStepUrl: string;
  httpStepField: string;
  smartPublicReplyEnabled: boolean;
}

export interface CardItem {
  title: string;
  subtitle?: string;
  imageUrl?: string;
  url?: string;
  buttonLabel?: string;
}

export const DEFAULT_EXTRAS: CampaignExtras = {
  quickReplyQuestion: "",
  quickReplies: [],
  followUpSteps: [],
  followUpStopOnReply: true,
  leadCaptureEnabled: false,
  leadCaptureType: "email",
  leadCapturePrompt: "",
  storyReplyTriggerEnabled: false,
  storyMentionTriggerEnabled: false,
  smartRepliesEnabled: false,
  smartResourceDescription: "",
  smartApprovalFirstN: 10,
  dmAttachments: [],
  openingDmAttachments: [],
  followUpAttachments: [],
  attachmentButtonLabel: "",
  liveCommentsEnabled: false,
  refKey: "",
  adTriggerEnabled: false,
  adIds: [],
  addTags: [],
  removeTags: [],
  dmMessageVariants: [],
  dmCards: [],
  condition: null,
  conditionElseMessage: "",
  freeUntil: null,
  freeClaimsCap: null,
  paidDmMessage: "",
  utmCampaign: "",
  utmContent: "",
  httpStepUrl: "",
  httpStepField: "",
  smartPublicReplyEnabled: false,
};

export function extrasFromCampaign(c: Record<string, unknown>): CampaignExtras {
  return {
    quickReplyQuestion: (c.quickReplyQuestion as string | null) ?? "",
    quickReplies: Array.isArray(c.quickReplies) ? (c.quickReplies as QuickReplyOption[]) : [],
    followUpSteps: Array.isArray(c.followUpSteps) ? (c.followUpSteps as FollowUpStep[]) : [],
    followUpStopOnReply: c.followUpStopOnReply !== false,
    leadCaptureEnabled: Boolean(c.leadCaptureEnabled),
    leadCaptureType: c.leadCaptureType === "phone" || c.leadCaptureType === "answer" ? c.leadCaptureType : "email",
    leadCapturePrompt: (c.leadCapturePrompt as string | null) ?? "",
    storyReplyTriggerEnabled: Boolean(c.storyReplyTriggerEnabled),
    storyMentionTriggerEnabled: Boolean(c.storyMentionTriggerEnabled),
    smartRepliesEnabled: Boolean(c.smartRepliesEnabled),
    smartResourceDescription: (c.smartResourceDescription as string | null) ?? "",
    smartApprovalFirstN:
      typeof c.smartApprovalFirstN === "number" ? c.smartApprovalFirstN : 10,
    dmAttachments: attachmentsOf(c.dmAttachments),
    openingDmAttachments: attachmentsOf(c.openingDmAttachments),
    followUpAttachments: attachmentsOf(c.followUpAttachments),
    attachmentButtonLabel: (c.attachmentButtonLabel as string | null) ?? "",
    liveCommentsEnabled: Boolean(c.liveCommentsEnabled),
    refKey: (c.refKey as string | null) ?? "",
    adTriggerEnabled: Boolean(c.adTriggerEnabled),
    adIds: Array.isArray(c.adIds) ? (c.adIds as string[]) : [],
    addTags: Array.isArray(c.addTags) ? (c.addTags as string[]) : [],
    removeTags: Array.isArray(c.removeTags) ? (c.removeTags as string[]) : [],
    dmMessageVariants: Array.isArray(c.dmMessageVariants) ? (c.dmMessageVariants as string[]) : [],
    dmCards: Array.isArray(c.dmCards) ? (c.dmCards as CardItem[]) : [],
    condition: (c.condition as CampaignExtras["condition"]) ?? null,
    conditionElseMessage: (c.conditionElseMessage as string | null) ?? "",
    freeUntil: c.freeUntil ? toLocalInput(new Date(c.freeUntil as string)) : null,
    freeClaimsCap: typeof c.freeClaimsCap === "number" ? c.freeClaimsCap : null,
    paidDmMessage: (c.paidDmMessage as string | null) ?? "",
    utmCampaign: (c.utmCampaign as string | null) ?? "",
    utmContent: (c.utmContent as string | null) ?? "",
    httpStepUrl: (c.httpStepUrl as string | null) ?? "",
    httpStepField: (c.httpStepField as string | null) ?? "",
    smartPublicReplyEnabled: Boolean(c.smartPublicReplyEnabled),
  };
}

/** A Date as the value a datetime-local input takes, in the browser's own zone. */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const inputClass =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none";

function Row({
  label,
  on,
  onToggle,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
      <span className="text-sm text-foreground">{label}</span>
      <Toggle on={on} onToggle={onToggle} />
    </div>
  );
}

/** Strip half-filled rows before saving. */
export function cleanExtras(e: CampaignExtras): CampaignExtras {
  return {
    ...e,
    quickReplies: e.quickReplies
      .map((q) => ({ title: q.title.trim(), reply: q.reply.trim(), ...(q.campaignId ? { campaignId: q.campaignId } : {}) }))
      .filter((q) => q.title && q.reply),
    followUpSteps: e.followUpSteps
      .map((s) => ({ delayMinutes: s.delayMinutes, message: s.message.trim(), attachments: s.attachments ?? [] }))
      .filter((s) => s.message),
    refKey: e.refKey.trim(),
    adIds: e.adIds.map((a) => a.trim()).filter(Boolean),
    addTags: e.addTags.map((t) => t.trim().toLowerCase()).filter(Boolean),
    removeTags: e.removeTags.map((t) => t.trim().toLowerCase()).filter(Boolean),
    dmMessageVariants: e.dmMessageVariants.map((v) => v.trim()).filter(Boolean),
    dmCards: e.dmCards
      .map((c) => ({
        title: c.title.trim(),
        ...(c.subtitle?.trim() ? { subtitle: c.subtitle.trim() } : {}),
        ...(c.imageUrl?.trim() ? { imageUrl: c.imageUrl.trim() } : {}),
        ...(c.url?.trim() ? { url: c.url.trim() } : {}),
        ...(c.buttonLabel?.trim() ? { buttonLabel: c.buttonLabel.trim() } : {}),
      }))
      .filter((c) => c.title),
    condition: e.condition?.key.trim()
      ? { type: e.condition.type, key: e.condition.key.trim().toLowerCase(), ...(e.condition.value?.trim() ? { value: e.condition.value.trim() } : {}), ...(e.condition.not ? { not: true } : {}) }
      : null,
    conditionElseMessage: e.conditionElseMessage.trim(),
    freeUntil: e.freeUntil ? new Date(e.freeUntil).toISOString() : null,
    paidDmMessage: e.paidDmMessage.trim(),
    utmCampaign: e.utmCampaign.trim(),
    utmContent: e.utmContent.trim(),
    httpStepUrl: e.httpStepUrl.trim(),
    httpStepField: e.httpStepUrl.trim() ? e.httpStepField.trim() : "",
  };
}

/** Comma-separated list, kept raw while typing; cleanExtras trims it. */
const words = (text: string) => text.split(",");

export default function CampaignExtrasPanel({
  value,
  onChange,
  followUpEnabled,
  firstFollowUpDelay,
}: {
  value: CampaignExtras;
  onChange: (next: CampaignExtras) => void;
  followUpEnabled: boolean;
  firstFollowUpDelay: number;
}) {
  const set = (patch: Partial<CampaignExtras>) => onChange({ ...value, ...patch });
  // Other campaigns a quick-reply button can start.
  const [campaigns, setCampaigns] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    fetch("/api/automations", { cache: "no-store" })
      .then((r) => r.json())
      .then((p) => p.success && setCampaigns(p.data.map((c: { id: string; name: string }) => ({ id: c.id, name: c.name }))))
      .catch(() => setCampaigns([]));
  }, []);
  const totalMinutes =
    firstFollowUpDelay + value.followUpSteps.reduce((t, s) => t + s.delayMinutes, 0);
  const setStep = (i: number, patch: Partial<FollowUpStep>) =>
    set({ followUpSteps: value.followUpSteps.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) });
  const setQuick = (i: number, patch: Partial<QuickReplyOption>) =>
    set({ quickReplies: value.quickReplies.map((q, idx) => (idx === i ? { ...q, ...patch } : q)) });

  return (
    <>
      <Section title="Ask for their email, phone or an answer">
        <Row
          label="ask for it before sending the link"
          on={value.leadCaptureEnabled}
          onToggle={() => set({ leadCaptureEnabled: !value.leadCaptureEnabled })}
        />
        {value.leadCaptureEnabled && (
          <div className="space-y-2">
            <div className="flex gap-2">
              {(["email", "phone", "answer"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => set({ leadCaptureType: k })}
                  aria-pressed={value.leadCaptureType === k}
                  className={`rounded-lg border px-3 py-1.5 text-sm ${
                    value.leadCaptureType === k
                      ? "border-accent bg-accent/5 text-foreground"
                      : "border-border text-muted"
                  }`}
                >
                  {k === "email" ? "Email" : k === "phone" ? "Phone number" : "A question"}
                </button>
              ))}
            </div>
            <textarea
              value={value.leadCapturePrompt}
              onChange={(e) => set({ leadCapturePrompt: e.target.value })}
              placeholder={
                value.leadCaptureType === "email"
                  ? "Before I send it over, what's the best email for you? I'll send the link there too."
                  : value.leadCaptureType === "phone"
                    ? "Before I send it over, what's the best phone number for you?"
                    : "Before I send it over, one quick question: what brings you here?"
              }
              rows={2}
              maxLength={640}
              className={`${inputClass} resize-none`}
            />
            <p className="text-xs text-muted">
              {value.leadCaptureType === "answer" ? (
                "Whatever they answer is saved on the Leads page and in the contacts download, then they get the link."
              ) : (
                <>
                  We check what they type. If it isn&apos;t a real{" "}
                  {value.leadCaptureType === "email" ? "email" : "number"}, we ask once
                  more, then send the link anyway.
                  {value.leadCaptureType === "email" &&
                    " Emails also get the link by email. Find everyone on the Leads page."}
                </>
              )}
            </p>
          </div>
        )}
      </Section>

      <Section title="Quick-reply buttons">
        <p className="text-xs text-muted">
          A question with tap-to-answer buttons, sent right after the link. Each
          button gets its own reply. Up to 13 buttons, 20 characters each.
        </p>
        <input
          value={value.quickReplyQuestion}
          onChange={(e) => set({ quickReplyQuestion: e.target.value })}
          placeholder="Want the advanced version too?"
          maxLength={640}
          className={inputClass}
        />
        {value.quickReplies.map((q, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-border p-2">
            <input
              value={q.title}
              onChange={(e) => setQuick(i, { title: e.target.value })}
              placeholder="Button"
              maxLength={20}
              className={inputClass}
              aria-label={`Button ${i + 1}`}
            />
            <textarea
              rows={2}
              value={q.reply}
              onChange={(e) => setQuick(i, { reply: e.target.value })}
              placeholder="What they get when they tap it"
              maxLength={1000}
              className={`${inputClass} resize-none`}
              aria-label={`Reply ${i + 1}`}
            />
            {campaigns.length > 0 && (
              <select
                value={q.campaignId ?? ""}
                onChange={(e) => setQuick(i, { campaignId: e.target.value || undefined })}
                className={inputClass}
                aria-label={`Campaign button ${i + 1} starts`}
              >
                <option value="">Then nothing else</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    Then start: {c.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => set({ quickReplies: value.quickReplies.filter((_, idx) => idx !== i) })}
              className="shrink-0 rounded px-2 py-1 text-xs text-muted hover:text-error"
            >
              Remove
            </button>
          </div>
        ))}
        {value.quickReplies.length < 13 && (
          <button
            type="button"
            onClick={() => set({ quickReplies: [...value.quickReplies, { title: "", reply: "" }] })}
            className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted hover:text-foreground"
          >
            + Add a button
          </button>
        )}
      </Section>

      <Section title="More follow-ups">
        {!followUpEnabled ? (
          <p className="text-xs text-muted">
            Turn on the follow-up message above to add more.
          </p>
        ) : (
          <div className="space-y-2">
            {value.followUpSteps.map((s, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  Then, after
                  <input
                    type="number"
                    min={0}
                    max={1440}
                    value={s.delayMinutes}
                    onChange={(e) =>
                      setStep(i, {
                        delayMinutes: Math.max(0, Math.min(1440, Math.floor(Number(e.target.value) || 0))),
                      })
                    }
                    className="w-20 rounded-lg border border-border bg-surface px-2 py-1 text-sm text-foreground focus:border-accent/40 focus:outline-none"
                    aria-label={`Minutes before follow-up ${i + 2}`}
                  />
                  minutes
                  <button
                    type="button"
                    onClick={() => set({ followUpSteps: value.followUpSteps.filter((_, idx) => idx !== i) })}
                    className="ml-auto rounded px-2 py-1 text-xs text-muted hover:text-error"
                  >
                    Remove
                  </button>
                </div>
                <textarea
                  value={s.message}
                  onChange={(e) => setStep(i, { message: e.target.value })}
                  placeholder="A quick tip to get the most out of it"
                  rows={2}
                  maxLength={1000}
                  className={`${inputClass} resize-none`}
                />
                <AttachmentPicker
                  value={s.attachments ?? []}
                  onChange={(attachments) => setStep(i, { attachments })}
                />
              </div>
            ))}
            {value.followUpSteps.length < 5 && (
              <button
                type="button"
                onClick={() =>
                  set({ followUpSteps: [...value.followUpSteps, { delayMinutes: 60, message: "" }] })
                }
                className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted hover:text-foreground"
              >
                + Add another follow-up
              </button>
            )}
            <Row
              label="stop when they write back"
              on={value.followUpStopOnReply}
              onToggle={() => set({ followUpStopOnReply: !value.followUpStopOnReply })}
            />
            <p className={`text-xs ${totalMinutes > 1410 ? "text-error" : "text-muted"}`}>
              All follow-ups go out within {Math.floor(totalMinutes / 60)} h {totalMinutes % 60} min.
              Instagram only allows messages up to 24 hours after their last message, so
              the total must stay under 23½ hours.
            </p>
          </div>
        )}
      </Section>

      <Section title="A/B test the DM">
        <p className="text-xs text-muted">
          Each person gets the main DM or one of these, at random. The campaign page shows how
          many got each version.
        </p>
        {value.dmMessageVariants.map((v, i) => (
          <div key={i} className="space-y-1">
            <textarea
              value={v}
              onChange={(e) =>
                set({ dmMessageVariants: value.dmMessageVariants.map((x, idx) => (idx === i ? e.target.value : x)) })
              }
              placeholder="Another way to say the DM with the link"
              rows={2}
              maxLength={1000}
              className={`${inputClass} resize-none`}
              aria-label={`Version ${i + 2}`}
            />
            <button
              type="button"
              onClick={() => set({ dmMessageVariants: value.dmMessageVariants.filter((_, idx) => idx !== i) })}
              className="rounded px-2 py-1 text-xs text-muted hover:text-error"
            >
              Remove
            </button>
          </div>
        ))}
        {value.dmMessageVariants.length < 4 && (
          <button
            type="button"
            onClick={() => set({ dmMessageVariants: [...value.dmMessageVariants, ""] })}
            className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted hover:text-foreground"
          >
            + Add a version
          </button>
        )}
      </Section>

      <Section title="Free for a while, then paid">
        <p className="text-xs text-muted">
          The DM above goes until the date or until that many people got it. After that the keyword
          still answers, with the paid message below, so old posts keep earning. Write{" "}
          {"{{left}}"} or {"{{deadline}}"} in the DM to show how many are left or when it ends.
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            type="datetime-local"
            value={value.freeUntil ?? ""}
            onChange={(e) => set({ freeUntil: e.target.value || null })}
            className={`${inputClass} max-w-[14rem]`}
            aria-label="Free until"
          />
          <input
            type="number"
            min={1}
            value={value.freeClaimsCap ?? ""}
            onChange={(e) => set({ freeClaimsCap: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : null })}
            placeholder="or first N people"
            className={`${inputClass} max-w-[11rem]`}
            aria-label="Free for the first N people"
          />
        </div>
        {(value.freeUntil || value.freeClaimsCap != null) && (
          <textarea
            value={value.paidDmMessage}
            onChange={(e) => set({ paidDmMessage: e.target.value })}
            placeholder="After that: the paid link and a code for commenters, e.g. https://… code COMMENT20"
            rows={2}
            maxLength={1000}
            className={`${inputClass} resize-none`}
            aria-label="Message once it is paid"
          />
        )}
        {(value.freeUntil || value.freeClaimsCap != null) && !value.paidDmMessage.trim() && (
          <p className="text-xs text-muted">With no paid message, the free DM keeps going after the window.</p>
        )}
      </Section>

      <Section title="Link tags">
        <p className="text-xs text-muted">
          Every link this campaign sends is tagged utm_source=instagram and utm_medium=dm. Name the campaign
          and the spot here (letters, numbers, - _ .); left empty, they are the keyword and the campaign id.
          Tags already on a link stay as they are.
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            value={value.utmCampaign}
            onChange={(e) => set({ utmCampaign: e.target.value })}
            placeholder="utm_campaign, e.g. start"
            maxLength={60}
            className={`${inputClass} max-w-[14rem]`}
            aria-label="utm_campaign"
          />
          <input
            value={value.utmContent}
            onChange={(e) => set({ utmContent: e.target.value })}
            placeholder="utm_content, e.g. reel-intro"
            maxLength={60}
            className={`${inputClass} max-w-[14rem]`}
            aria-label="utm_content"
          />
        </div>
      </Section>

      <Section title="Cards after the link">
        <p className="text-xs text-muted">
          One card, or up to 10 people can swipe through: a picture, a title and a button.
        </p>
        {value.dmCards.map((c, i) => {
          const setCard = (patch: Partial<CardItem>) =>
            set({ dmCards: value.dmCards.map((x, idx) => (idx === i ? { ...x, ...patch } : x)) });
          return (
            <div key={i} className="space-y-2 rounded-lg border border-border p-2">
              <input value={c.title} onChange={(e) => setCard({ title: e.target.value })} placeholder="Title" maxLength={80} className={inputClass} aria-label={`Card ${i + 1} title`} />
              <input value={c.subtitle ?? ""} onChange={(e) => setCard({ subtitle: e.target.value })} placeholder="A line under it" maxLength={80} className={inputClass} aria-label={`Card ${i + 1} subtitle`} />
              <input value={c.imageUrl ?? ""} onChange={(e) => setCard({ imageUrl: e.target.value })} placeholder="Picture address (https://…)" className={inputClass} aria-label={`Card ${i + 1} picture`} />
              <div className="flex gap-2">
                <input value={c.url ?? ""} onChange={(e) => setCard({ url: e.target.value })} placeholder="Link (https://…)" className={inputClass} aria-label={`Card ${i + 1} link`} />
                <input value={c.buttonLabel ?? ""} onChange={(e) => setCard({ buttonLabel: e.target.value })} placeholder="Button" maxLength={20} className={`${inputClass} max-w-[9rem]`} aria-label={`Card ${i + 1} button`} />
              </div>
              <button type="button" onClick={() => set({ dmCards: value.dmCards.filter((_, idx) => idx !== i) })} className="rounded px-2 py-1 text-xs text-muted hover:text-error">
                Remove
              </button>
            </div>
          );
        })}
        {value.dmCards.length < 10 && (
          <button
            type="button"
            onClick={() => set({ dmCards: [...value.dmCards, { title: "" }] })}
            className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted hover:text-foreground"
          >
            + Add a card
          </button>
        )}
      </Section>

      <Section title="Only for some people">
        <div className="flex flex-wrap gap-2">
          <select
            value={value.condition ? (value.condition.not && value.condition.type === "tag" ? "tag-not" : value.condition.type) : ""}
            onChange={(e) => {
              const [type, not] = e.target.value.split("-");
              set({ condition: type ? { type: type as "tag" | "field", key: value.condition?.key ?? "", ...(not ? { not: true } : {}) } : null });
            }}
            className={`${inputClass} max-w-[12rem]`}
            aria-label="Condition"
          >
            <option value="">Everyone gets the DM</option>
            <option value="tag">Only people tagged</option>
            <option value="tag-not">Everyone except people tagged</option>
            <option value="field">Only people whose answer</option>
          </select>
          {value.condition && (
            <input
              value={value.condition.key}
              onChange={(e) => set({ condition: { ...value.condition!, key: e.target.value } })}
              placeholder={value.condition.type === "tag" ? "customer" : "email"}
              className={`${inputClass} max-w-[10rem]`}
              aria-label={value.condition.type === "tag" ? "Tag" : "Field name"}
            />
          )}
          {value.condition?.type === "field" && (
            <input
              value={value.condition.value ?? ""}
              onChange={(e) => set({ condition: { ...value.condition!, value: e.target.value } })}
              placeholder="is (empty: has any answer)"
              className={`${inputClass} max-w-[12rem]`}
              aria-label="Field value"
            />
          )}
        </div>
        {value.condition && (
          <textarea
            value={value.conditionElseMessage}
            onChange={(e) => set({ conditionElseMessage: e.target.value })}
            placeholder="What everyone else gets (leave empty to send them nothing)"
            rows={2}
            maxLength={1000}
            className={`${inputClass} resize-none`}
            aria-label="Message for everyone else"
          />
        )}
      </Section>

      <Section title="Ask your own system first">
        <p className="text-xs text-muted">
          Before the DM goes, we POST the person (id, username, tags, answers) to this address and
          save the reply&apos;s &quot;value&quot; as their answer. Write {"{field.name}"} in the DM to use it,
          for example a discount code or an order status.
        </p>
        <input
          value={value.httpStepUrl}
          onChange={(e) => set({ httpStepUrl: e.target.value })}
          placeholder="https://your-system.com/webhooks/instagram"
          className={inputClass}
          aria-label="Request address"
        />
        {value.httpStepUrl.trim() && (
          <input
            value={value.httpStepField}
            onChange={(e) => set({ httpStepField: e.target.value.replace(/[^\w-]/g, "") })}
            placeholder="Save the answer as (e.g. code)"
            className={inputClass}
            aria-label="Answer name"
          />
        )}
      </Section>

      <Section title="Tag who gets it">
        <input
          value={value.addTags.join(",")}
          onChange={(e) => set({ addTags: words(e.target.value) })}
          placeholder="fridge-sheet, holiday"
          className={inputClass}
          aria-label="Tags"
        />
        <input
          value={value.removeTags.join(",")}
          onChange={(e) => set({ removeTags: words(e.target.value) })}
          placeholder="Tags to take off, e.g. cold-lead"
          className={inputClass}
          aria-label="Tags to remove"
        />
        <p className="text-xs text-muted">
          Everyone this campaign answers gets the first tags and loses the second. Send a broadcast
          to a tag, or download the contacts with their tags and answers.
        </p>
      </Section>

      <Section title="More ways to start it">
        <Row
          label="also reply to comments with these words during an Instagram Live"
          on={value.liveCommentsEnabled}
          onToggle={() => set({ liveCommentsEnabled: !value.liveCommentsEnabled })}
        />
        <label className="block text-xs text-muted">
          A link that opens a chat and starts this campaign
          <input
            value={value.refKey}
            onChange={(e) => set({ refKey: e.target.value.replace(/[^A-Za-z0-9_-]/g, "") })}
            placeholder="fridge"
            maxLength={64}
            className={`${inputClass} mt-1`}
            aria-label="Link name"
          />
        </label>
        {value.refKey.trim() && (
          <p className="text-xs text-muted">
            Share ig.me/m/<span className="text-foreground">your_username</span>?ref={value.refKey.trim()} in a
            bio, email or anywhere else. It works in the Instagram app for people who already have
            a chat with you; for new people, set up ice breakers too (Instagram&apos;s rule).
          </p>
        )}
        <Row
          label="start it when someone messages you from a Click-to-Instagram ad"
          on={value.adTriggerEnabled}
          onToggle={() => set({ adTriggerEnabled: !value.adTriggerEnabled })}
        />
        {value.adTriggerEnabled && (
          <input
            value={value.adIds.join(",")}
            onChange={(e) => set({ adIds: words(e.target.value) })}
            placeholder="Ad ids from Ads Manager, comma-separated, or empty for every ad"
            className={inputClass}
            aria-label="Ad ids"
          />
        )}
      </Section>

      <Section title="Stories">
        <Row
          label="also reply when someone answers your story with these words"
          on={value.storyReplyTriggerEnabled}
          onToggle={() =>
            set({ storyReplyTriggerEnabled: !value.storyReplyTriggerEnabled })
          }
        />
        <Row
          label="also reply when someone mentions you in their story"
          on={value.storyMentionTriggerEnabled}
          onToggle={() =>
            set({ storyMentionTriggerEnabled: !value.storyMentionTriggerEnabled })
          }
        />
        {value.storyMentionTriggerEnabled && (
          <p className="text-xs text-muted">
            Every story mention gets your DM, whatever their story says.
          </p>
        )}
      </Section>

      <Section title="Public replies, written for each person">
        <Row
          label="write each public reply fresh: short, about the post, their first name when it's clear"
          on={value.smartPublicReplyEnabled}
          onToggle={() => set({ smartPublicReplyEnabled: !value.smartPublicReplyEnabled })}
        />
        <p className="text-xs text-muted">
          Never the same words twice on a post. If the writer is unavailable, your public replies
          above are used instead, unused ones first.
        </p>
      </Section>

      <Section title="Smart replies">
        <Row
          label="read each comment and answer like a person"
          on={value.smartRepliesEnabled}
          onToggle={() => set({ smartRepliesEnabled: !value.smartRepliesEnabled })}
        />
        {value.smartRepliesEnabled && (
          <div className="space-y-2">
            <p className="text-xs text-muted">
              Typos like &quot;lnik&quot; still count. Sentences and questions get a
              short reply in your voice. Spam and rude comments are ignored. The
              word on its own still gets your normal messages.
            </p>
            <label className="block text-xs text-muted">
              What you send them, in a few words
              <input
                value={value.smartResourceDescription}
                onChange={(e) => set({ smartResourceDescription: e.target.value })}
                placeholder="A free 5-day plan for a calmer week"
                maxLength={500}
                className={`${inputClass} mt-1`}
              />
            </label>
            <label className="flex flex-wrap items-center gap-2 text-xs text-muted">
              Let me approve the first
              <input
                type="number"
                min={0}
                max={1000}
                value={value.smartApprovalFirstN}
                onChange={(e) =>
                  set({
                    smartApprovalFirstN: Math.max(
                      0,
                      Math.min(1000, Math.floor(Number(e.target.value) || 0))
                    ),
                  })
                }
                className="w-20 rounded-lg border border-border bg-surface px-2 py-1 text-sm text-foreground focus:border-accent/40 focus:outline-none"
              />
              replies in the inbox before they go out (0 sends them straight away)
            </label>
          </div>
        )}
      </Section>
    </>
  );
}
