/**
 * Turning a campaign's DM text into what a person receives: their name in
 * place of {username}, and the campaign's tracked link (/r/<slug>, which
 * counts the click and redirects) in place of {link} or of the raw
 * destination URL the owner pasted.
 */

export interface MessageTrackedLink {
  slug: string;
  destinationUrl: string;
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/i;
const USERNAME_TOKEN = /\{username\}/gi;
const LINK_TOKEN = /\{link\}/gi;
/** Who the DM greets when Instagram gave no name. */
const NO_NAME = "there";

// Replacement callbacks, not strings, so a "$&" or "$'" in a name or URL is
// inserted as typed instead of being read as a replace pattern.
const personalise = (message: string, name: string | null | undefined) =>
  message.replace(USERNAME_TOKEN, () => name ?? NO_NAME);

/** The destination as stored, or without its trailing slash: URL parsing adds one to a bare domain the owner typed without it. */
function replaceDestination(message: string, destinationUrl: string, replacement: string, everywhere: boolean) {
  const found = message.includes(destinationUrl) ? destinationUrl : destinationUrl.replace(/\/$/, "");
  return everywhere ? message.replaceAll(found, () => replacement) : message.replace(found, () => replacement);
}

/** The first http(s) link in the text, normalised, without the sentence's closing punctuation. */
export function extractFirstUrl(message: string): string | null {
  const match = message.match(URL_IN_TEXT);
  if (!match) return null;
  try {
    return new URL(match[0].replace(/[.,!?;:]+$/, "")).toString();
  } catch {
    return null;
  }
}

/** Swaps the first occurrence of the destination URL for {link}, so the campaign sends the tracked link instead. */
export function replaceUrlWithTrackedPlaceholder(message: string, destinationUrl: string | null | undefined) {
  return destinationUrl ? replaceDestination(message, destinationUrl, "{link}", false) : message;
}

/** For DMs whose link goes out as a button: the name filled in and every {link} removed. */
export function renderMessageWithoutLink({ message, commenterName }: { message: string; commenterName?: string | null }) {
  // A run of tokens ("{link} {link}") leaves one space, not one per token.
  return personalise(message, commenterName)
    .replace(/\s*(?:\{link\}\s*)+/gi, " ")
    .trim();
}

/** The /r/<slug> address: on the given base, else this browser's origin, else the app's configured URL. */
export function buildTrackedUrl(slug: string, baseUrl?: string) {
  const base =
    baseUrl ??
    (typeof window !== "undefined" ? window.location.origin : (process.env.NEXTAUTH_URL ?? "http://localhost:3000"));
  return `${base.replace(/\/$/, "")}/r/${slug}`;
}

/**
 * The DM as sent: the name filled in and the first tracked link placed at
 * every {link}, or, when the text has no {link}, over every copy of that
 * link's destination URL. Without a tracked link only the name changes.
 */
export function renderMessageWithTracking({
  message,
  commenterName,
  trackedLinks,
  baseUrl,
}: {
  message: string;
  commenterName?: string | null;
  trackedLinks?: MessageTrackedLink[];
  baseUrl?: string;
}) {
  const text = personalise(message, commenterName);
  const link = trackedLinks?.[0];
  if (!link) return text;

  const trackedUrl = buildTrackedUrl(link.slug, baseUrl);
  if (/\{link\}/i.test(text)) return text.replace(LINK_TOKEN, () => trackedUrl);
  return replaceDestination(text, link.destinationUrl, trackedUrl, true);
}
