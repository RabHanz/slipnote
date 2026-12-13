# The service-token route, and what this fork changes

This fork adds one route to Slipnote and nothing else:

```
POST /api/service/capture-flows
Authorization: Bearer <SERVICE_TOKEN>
Idempotency-Key: <derived by the caller from the flow's identity>
Content-Type: application/json
```

It exists because upstream has exactly one way into campaign CRUD — a NextAuth
session cookie obtained through an email magic link — and a harness has neither
a mailbox nor a browser. The change is legitimate under the MIT license because
the deployment is ours end to end; it is not an attempt to reach anybody else's
instance, and it changes nothing about the Meta side. Sends still go through
Meta's own Private Replies API, which is why this project was chosen.

## What is added

| File | Why |
|---|---|
| `lib/service-auth.ts` | Constant-time bearer comparison, a 32-character floor, and 401 for everything else. |
| `lib/service/capture-flow.ts` | The wire schema, the mapping onto a campaign, and the same-keyword collision check. Pure, so it is tested without a database. |
| `app/api/service/capture-flows/route.ts` | The IO between them. |
| `prisma/…_add_service_idempotency_key/` | One nullable column plus a unique index. |
| `docker-compose.dokploy.yml` | The four processes this project needs, as one Dokploy Compose stack. |
| `__tests__/service-auth.test.ts`, `__tests__/service-capture-flow.test.ts` | Cover both. |

Nothing under `app/api/automations/` is touched. A new prefix rather than a
second auth branch on the existing route means the session check on the route a
human uses is never weakened, and a rebase onto upstream leaves both alone.

## The mapping

| wire | campaign |
|---|---|
| `workspace_id` | must already exist; upstream derives it from the session and a token has none |
| `flow_key` | `name`, so an operator can find the flow in the dashboard |
| `instagram_account_id` | resolved against `InstagramAccount.instagramId` **or** `.id` within the workspace |
| `trigger: "comment"` | `matchAnyPost: true`, `dmTriggerEnabled: false` |
| `trigger: "dm"` | `dmTriggerEnabled: true`, no post target |
| `keyword` | `keywords: [keyword]`, `matchAnyWord: false`, `wholeWordMatch: true` |
| `reply_text` | `dmMessage` |
| `link_url` | the campaign's primary `TrackedLink` |
| `hourly_reply_ceiling` | validated against the real cap, **not stored** — see below |

A comment flow becomes an any-post campaign because the wire carries no post
reference, and upstream's comment selector is `{ postId } OR { matchAnyPost }`.
Everything the wire does not describe — the follow gate, the opening DM, the
follow-up, the public reply, the second link — stays at its schema default.

## The ceiling, stated plainly

There is no per-campaign throttle in this codebase. `RATE_LIMIT_MAX` in
`lib/utils/rate-limiter.ts` is a module constant of 750, counted in Redis per
Instagram account and shared by every campaign on that account. It matches
Meta's own published cap for private replies.

So the route validates the requested ceiling against 750 and then returns the
ceiling that will really be applied:

```jsonc
{
  "success": true,
  "id": "cmf…",
  "hourly_reply_ceiling": 750,             // what this instance enforces
  "requested_hourly_reply_ceiling": 200,   // what the caller asked for
  "flow_key": "niche-scoreboard/SCORE",
  "tracked_url": "https://…/r/AbCdEfG"
}
```

Echoing 200 back would put "this flow sends at most 200/hour" into the caller's
policy record while the worker queued at 750. Enforcing 200 would mean changing
the vendor's worker, which is a bigger patch than this route and drifts from
upstream on every rebase. Reporting the truth costs nothing and is checkable.

## Status codes

`404` is reserved. The caller reads a 404 as "the fork was never patched" and
says exactly that to its operator, so nothing here answers 404 for a missing
workspace or an unconnected account.

| Status | Meaning |
|---|---|
| `201` | flow armed |
| `200` | a flow already existed under this idempotency key and was updated |
| `400` | malformed body, missing `Idempotency-Key`, unknown workspace, unconnected Instagram account |
| `401` | bad, missing, or unconfigured service token — no detail, ever |
| `409` | another live campaign already answers this word on this account |

The caller retries 408/425/429/5xx and nothing else, so 400 and 409 are terminal
by design: repeating either verbatim cannot change the answer, and both need a
person.

## Idempotency, and the collision it cannot cover

`Idempotency-Key` identifies the **flow**, not the request. The caller derives it
from the flow's identity — portfolio, account, mechanic, keyword — so a re-arm
with a new destination carries the *same* key and updates the flow that already
holds the word. That is a unique index on
`(workspaceId, serviceIdempotencyKey)`; a genuine race loses to the index and the
loser reads back the row the winner armed rather than returning a 500 for a
request that succeeded.

The index cannot see a campaign somebody created in the dashboard, and two live
campaigns on one keyword is one stranger receiving two DMs. So the route also
refuses (409) when another **active** campaign on the same account already
answers the same word on the same trigger surface — matching keywords the way
the worker matches them, and treating a match-any-word campaign as colliding
with everything, because it will DM that commenter too.

The check reads before the write rather than inside a constraint, so two
different keys arriving on the same word in the same instant could both pass.
Arming is human-paced and gated by an approval upstream of here; the exposure is
recorded rather than argued away.

## Configuration

```
SERVICE_TOKEN=<at least 32 characters>
```

Unset, `/api/service/*` answers 401 to everything and logs the reason once. Set
but shorter than 32 characters, the same, with a different log line: a service
credential short enough to guess is worse than no route at all.

The token is a deployment secret. It belongs in this instance's environment and
in the caller's, never in either repository.

**Deploy the route only behind https.** The caller enforces it — a bearer token
on a plaintext hop is a leaked bearer token — and permits `http` on loopback for
local development and nowhere else.

## Deploying

`docker-compose.dokploy.yml` runs the four processes this project needs — web,
worker, cron, and its own Postgres and Redis — as one Dokploy Compose stack. It
takes the Dockerfile route rather than the Nixpacks route in
`docs/deploy-dokploy.md`, which makes all four of that guide's gotchas moot.
Read it before deploying; it lists the environment it expects.

Two things it will not do for you:

- **`ALLOWED_EMAILS` is not optional on a public hostname.** Without it, anyone
  who reaches the login page can request a magic link and is handed their own
  workspace on the instance.
- **`/api/health` reports 503 until the worker has written a heartbeat.** That is
  the correct readiness signal for an operator and the wrong one for a
  dependency gate, which is why the compose file's own healthcheck is liveness
  only.
