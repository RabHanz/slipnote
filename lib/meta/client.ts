/**
 * Slipnote's Instagram Graph client. Callers import from here; the work is
 * split by concern:
 * - graph.ts: hosts, the request, Meta's errors, paging;
 * - messages.ts: everything we send into a chat or under a comment;
 * - content.ts: posts, comments, DM threads, insights;
 * - account.ts: identity, tokens, webhook subscription, chat profile.
 */
export {
  MetaApiError,
  PermissionError,
  plainMetaError,
  RateLimitError,
  TokenExpiredError,
} from "./graph";
export * from "./messages";
export * from "./content";
export * from "./account";
