/**
 * The messages a follower receives, in the order they get them: the optional
 * opening DM and follow gate ("Send them"), then the DM with the link and the
 * optional follow-up ("And then").
 */

import { Section } from "@/components/form-bits";
import AttachmentPicker from "@/components/attachment-picker";
import type { CampaignExtras } from "@/components/campaign-extras";
import { followUpTimingHint } from "@/lib/campaigns/display";
import { DEFAULT_FOLLOW_PROMPT } from "@/lib/campaigns/types";
import {
  MAX_FOLLOW_UP_DELAY_MINUTES,
  clampFollowUpDelay,
  clampHour,
  defaultSendHours,
  withLinkToken,
} from "@/lib/campaigns/form";
import { ADD_BUTTON_CLASS, HINT_CLASS, INPUT_CLASS, OptionCard, TEXTAREA_CLASS, type SectionProps } from "./fields";

interface ExtrasProps {
  extras: CampaignExtras;
  setExtras: (extras: CampaignExtras) => void;
}

/** Why files cannot ride on the first reply to a comment. */
const TEXT_ONLY_FIRST_REPLY = "Instagram lets the first reply to a comment carry text only, so";

export function SendSection({ form, update, extras, setExtras }: SectionProps & ExtrasProps) {
  return (
    <Section id="note" title="Send them">
      <OptionCard
        label="an opening DM"
        on={form.openingDmEnabled}
        onToggle={() => update({ openingDmEnabled: !form.openingDmEnabled })}
      >
        <textarea
          value={form.openingDmMessage}
          onChange={(e) => update({ openingDmMessage: e.target.value })}
          placeholder="Hey there! I'm so happy you're here 😊"
          rows={3}
          className={TEXTAREA_CLASS}
          maxLength={1000}
        />
        <input
          value={form.openingDmButtonLabel}
          onChange={(e) => update({ openingDmButtonLabel: e.target.value })}
          placeholder="Send me the link"
          className={INPUT_CLASS}
          maxLength={64}
        />
        <AttachmentPicker
          value={extras.openingDmAttachments}
          onChange={(openingDmAttachments) => setExtras({ ...extras, openingDmAttachments })}
        />
        {extras.openingDmAttachments.length > 0 && (
          <p className={HINT_CLASS}>{TEXT_ONLY_FIRST_REPLY} these files go the moment they tap the button.</p>
        )}
      </OptionCard>

      <OptionCard
        stacked
        label="a follow requirement first"
        on={form.requireFollow}
        onToggle={() => update({ requireFollow: !form.requireFollow })}
      >
        <textarea
          value={form.followPromptMessage}
          onChange={(e) => update({ followPromptMessage: e.target.value })}
          placeholder={DEFAULT_FOLLOW_PROMPT}
          rows={3}
          className={TEXTAREA_CLASS}
          maxLength={1000}
        />
        <input
          value={form.followPromptButtonLabel}
          onChange={(e) => update({ followPromptButtonLabel: e.target.value })}
          placeholder="i'm following"
          className={INPUT_CLASS}
          maxLength={20}
        />
        <p className={HINT_CLASS}>
          We send the link only after they tap the button and Instagram confirms the follow. If it can&apos;t be
          verified, we send it anyway.
        </p>
      </OptionCard>
    </Section>
  );
}

export function DmSection({ form, update, extras, setExtras }: SectionProps & ExtrasProps) {
  return (
    <Section title="And then">
      <div className="rounded-lg border border-border p-3 space-y-2">
        <span className="text-sm text-foreground">a DM with a link</span>
        <textarea
          value={form.dmMessage}
          onChange={(e) => update({ dmMessage: e.target.value })}
          placeholder="Write a message"
          rows={3}
          className={TEXTAREA_CLASS}
          maxLength={1000}
        />
        <LinkFields form={form} update={update} />
        <p className={HINT_CLASS}>
          {"{link}"} inserts the tracked link; {"{username}"} personalizes.
        </p>
        <AttachmentPicker
          value={extras.dmAttachments}
          onChange={(dmAttachments) => setExtras({ ...extras, dmAttachments })}
          label="Attach an image, video, audio or PDF"
        />
        {/* With an opening DM its button already carries the files. */}
        {extras.dmAttachments.length > 0 && !form.openingDmEnabled && (
          <div className="space-y-1">
            <input
              value={extras.attachmentButtonLabel}
              onChange={(e) => setExtras({ ...extras, attachmentButtonLabel: e.target.value })}
              placeholder="Send it here"
              maxLength={20}
              aria-label="Button that sends the files"
              className={INPUT_CLASS}
            />
            <p className={HINT_CLASS}>
              {TEXT_ONLY_FIRST_REPLY} the DM gets this button and the files go the moment they tap it. DMs and story
              replies get the files straight away.
            </p>
          </div>
        )}
      </div>
      <FollowUpCard form={form} update={update} extras={extras} setExtras={setExtras} />
    </Section>
  );
}

/** The main link and an optional second one, each folded behind an "Add" button. */
function LinkFields({ form, update }: SectionProps) {
  if (!form.linkOpen) {
    return (
      <button type="button" onClick={() => update({ linkOpen: true })} className={ADD_BUTTON_CLASS}>
        + Add A Link
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <input
        value={form.trackedDestinationUrl}
        onChange={(e) => update({ trackedDestinationUrl: e.target.value })}
        // Once a link is set, make sure the DM says where it goes.
        onBlur={() => update((f) => ({ dmMessage: withLinkToken(f.dmMessage) }))}
        placeholder="https://yourlink.com/offer"
        className={INPUT_CLASS}
      />
      <input
        value={form.linkButtonLabel}
        onChange={(e) => update({ linkButtonLabel: e.target.value })}
        placeholder="Button label (e.g. Open link)"
        maxLength={20}
        className={INPUT_CLASS}
      />
      {form.secondLinkOpen ? (
        <div className="space-y-2 border-t border-border pt-2">
          <input
            value={form.secondaryDestinationUrl}
            onChange={(e) => update({ secondaryDestinationUrl: e.target.value })}
            placeholder="https://yourlink.com/second"
            className={INPUT_CLASS}
          />
          <input
            value={form.secondaryButtonLabel}
            onChange={(e) => update({ secondaryButtonLabel: e.target.value })}
            placeholder="Second button label"
            maxLength={20}
            className={INPUT_CLASS}
          />
        </div>
      ) : (
        <button type="button" onClick={() => update({ secondLinkOpen: true })} className={ADD_BUTTON_CLASS}>
          + Add A Second Link
        </button>
      )}
    </div>
  );
}

function FollowUpCard({ form, update, extras, setExtras }: SectionProps & ExtrasProps) {
  return (
    <OptionCard
      stacked
      label="a follow-up thank-you message"
      on={form.followUpEnabled}
      onToggle={() => update({ followUpEnabled: !form.followUpEnabled })}
    >
      <textarea
        value={form.followUpMessage}
        onChange={(e) => update({ followUpMessage: e.target.value })}
        placeholder="Btw just wanted to say thanks for following me, I appreciate the support 🙌"
        rows={3}
        className={TEXTAREA_CLASS}
        maxLength={1000}
      />
      <AttachmentPicker
        value={extras.followUpAttachments}
        onChange={(followUpAttachments) => setExtras({ ...extras, followUpAttachments })}
      />
      <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
        <span className={HINT_CLASS}>Send it</span>
        <input
          type="number"
          min={0}
          max={MAX_FOLLOW_UP_DELAY_MINUTES}
          value={form.followUpDelayMinutes}
          onChange={(e) => update({ followUpDelayMinutes: clampFollowUpDelay(e.target.value) })}
          className="w-20 rounded-lg border border-border bg-surface px-2 py-1 text-sm text-foreground focus:border-accent/40 focus:outline-none"
        />
        <span className={HINT_CLASS}>minutes after the link</span>
      </div>
      <p className={HINT_CLASS}>
        {followUpTimingHint(form.followUpDelayMinutes)}
        {" {username}"} personalizes it. Max 24 hours, to stay inside Instagram&apos;s messaging window.
      </p>
      <SendHoursField form={form} update={update} />
    </OptionCard>
  );
}

const HOUR_INPUT_CLASS = "w-16 rounded-lg border border-border bg-surface px-2 py-1 text-sm text-foreground";

/** "only between 9 and 21 (Europe/London)": a follow-up due outside these hours waits for them. */
function SendHoursField({ form, update }: SectionProps) {
  const hours = form.sendHours;
  const set = (change: Partial<NonNullable<typeof hours>>) => hours && update({ sendHours: { ...hours, ...change } });
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
        <label className="flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={hours !== null}
            onChange={(e) => update({ sendHours: e.target.checked ? defaultSendHours() : null })}
          />
          only between
        </label>
        {hours && (
          <>
            <input
              type="number"
              min={0}
              max={23}
              aria-label="From hour"
              value={hours.start}
              onChange={(e) => set({ start: clampHour(e.target.value, 0, 23) })}
              className={HOUR_INPUT_CLASS}
            />
            <span className="text-xs text-muted">and</span>
            <input
              type="number"
              min={1}
              max={24}
              aria-label="To hour"
              value={hours.end}
              onChange={(e) => set({ end: clampHour(e.target.value, 1, 24) })}
              className={HOUR_INPUT_CLASS}
            />
            <input
              aria-label="Time zone"
              value={hours.tz}
              onChange={(e) => set({ tz: e.target.value })}
              className="w-40 rounded-lg border border-border bg-surface px-2 py-1 text-sm text-foreground"
            />
          </>
        )}
      </div>
      {hours && (
        <p className={HINT_CLASS}>
          A follow-up due at night waits for {hours.start}:00 ({hours.tz}). If that is after their 24-hour window
          closes, it is not sent.
        </p>
      )}
    </>
  );
}
