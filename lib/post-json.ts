/** What our JSON routes answer: success, and an error to show when it failed. */
export type JsonReply = { success?: boolean; error?: string; data?: unknown; [field: string]: unknown };

const SENDS_JSON = { "Content-Type": "application/json" };

/**
 * POST a JSON body from the browser. The parsed reply, or null when the request
 * couldn't connect or the reply wasn't JSON, so a caller never has to catch.
 */
export async function postJson(url: string, body: unknown): Promise<JsonReply | null> {
  try {
    const response = await fetch(url, { method: "POST", headers: SENDS_JSON, body: JSON.stringify(body) });
    return (await response.json()) as JsonReply | null;
  } catch {
    return null;
  }
}
