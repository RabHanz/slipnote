/**
 * What the campaign builder shows while the owner edits: the one-sentence
 * summary at the top and the content of the phone preview. Pure functions of
 * the form, so they are unit tested.
 */

import { parseKeywords, type CampaignForm } from "./form";
import { DEFAULT_FOLLOW_BUTTON_LABEL, DEFAULT_LINK_LABEL, firstPublicReply, type PreviewContent } from "./types";

/** One fill-in of the summary sentence; `empty` styles it as still missing. */
export interface SentenceBlank {
  text: string;
  empty: boolean;
}

export interface CampaignSentence {
  words: SentenceBlank;
  post: SentenceBlank;
  /** The public reply to quote, or null when there is none to show. */
  reply: string | null;
  note: SentenceBlank;
}

/** `text` cut to `max` characters, in curly quotes, with "…" when it was cut. */
export function quoteSnippet(text: string, max: number): string {
  return `“${text.slice(0, max).trim()}${text.length > max ? "…" : ""}”`;
}

/**
 * "When someone comments <words> on <post>, reply <reply> and send <note>."
 */
export function campaignSentence(form: CampaignForm): CampaignSentence {
  const keywords = parseKeywords(form.keywordText);
  const dm = form.dmMessage.trim();

  let wordsText: string;
  if (form.matchMode === "any") wordsText = "anything";
  else wordsText = keywords.length ? keywords.join(" or ") : "a keyword";

  let postText: string;
  if (form.triggerScope === "any") postText = "any post";
  else if (form.triggerScope === "next") postText = "my next post";
  else if (!form.postId) postText = "a post";
  // The caption is quoted untrimmed so its length decides the ellipsis.
  else postText = form.postCaption ? quoteSnippet(form.postCaption, 28) : "this post";

  return {
    words: { text: wordsText, empty: form.matchMode === "specific" && keywords.length === 0 },
    post: { text: postText, empty: form.triggerScope === "specific" && !form.postId },
    reply: form.publicReplyEnabled ? (firstPublicReply(form.publicReplyMessages) ?? null) : null,
    note: { text: dm ? quoteSnippet(dm, 26) : "a note", empty: !dm },
  };
}

/** The phone preview's content for the form as it stands. */
export function builderPreviewContent(form: CampaignForm): PreviewContent & { caption: string } {
  const destination = form.trackedDestinationUrl.trim();
  return {
    caption: form.postCaption,
    sampleComment: parseKeywords(form.keywordText)[0] ?? "",
    dmTriggerEnabled: form.dmTriggerEnabled,
    publicReplyEnabled: form.publicReplyEnabled,
    publicReplyMessage: firstPublicReply(form.publicReplyMessages) ?? "",
    openingDmEnabled: form.openingDmEnabled,
    openingDmMessage: form.openingDmMessage,
    openingDmButtonLabel: form.openingDmButtonLabel,
    revealMessage: form.dmMessage,
    hasLink: Boolean(destination),
    linkButtonLabel: form.linkButtonLabel || DEFAULT_LINK_LABEL,
    linkUrl: destination || undefined,
    hasSecondLink: form.secondLinkOpen && Boolean(form.secondaryDestinationUrl.trim()),
    secondLinkButtonLabel: form.secondaryButtonLabel || DEFAULT_LINK_LABEL,
    requireFollow: form.requireFollow,
    followPromptMessage: form.followPromptMessage,
    followPromptButtonLabel: form.followPromptButtonLabel || DEFAULT_FOLLOW_BUTTON_LABEL,
    followUpEnabled: form.followUpEnabled,
    followUpMessage: form.followUpMessage,
    followUpDelayMinutes: form.followUpDelayMinutes,
  };
}

/** The hint under the follow-up delay input. */
export function followUpTimingHint(delayMinutes: number): string {
  return delayMinutes > 0
    ? `Sent ${delayMinutes} min after they tap through.`
    : "Sent right after they tap through.";
}
