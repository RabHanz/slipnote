# Provenance and attribution

Slipnote records everything that happens to a person, from their comment to a sale on your own site, as one chain
of events. Every report, every webhook and every person's journey is read from that one chain, so they cannot
disagree with each other.

On a napkin:

```text
comment on a post ─► keyword matched ─► public reply ─► DM ─► link opened ─► email given ─► lead ─► sale
        │                  │                                   │                              ▲       ▲
     the post          the keyword,                     this person's slip                    │       │
                       the campaign                     rides on the link (sn_ref)    your site reports them back
```

## The spine

One table, `JourneyEvent`, written only through `recordEvent` (`lib/spine/record.ts`).

| Field | What it holds |
|---|---|
| `type` | What happened (list below) |
| `key` | One real-world fact, one key. A second write with the same key changes nothing, so retries, the webhook and the polling sweep can all report the same comment safely |
| `occurredAt`, `recordedAt` | When it happened, and when we wrote it down |
| `actor` | Who did it: `person`, `system`, `owner`, `agent:<name>`, `external:<source>` |
| `origin` | How we learned it: `meta.webhook`, `meta.poll`, `worker`, `redirect`, `api`, `backfill` |
| `personId` | The human, across accounts (see People) |
| `parentId`, `rootId` | The event that caused this one, and the first event of the journey |
| `mediaId`, `mediaKind`, `mediaPermalink` | The post, reel, story or Live it came from |
| `keyword`, `automationId` | The keyword and the campaign |
| `partner` | The `ref` of an `ig.me/m/<you>?ref=<partner>` link or an ad |
| `utmSource` … `utmTerm` | The tags on the link |
| `slip` | This person's link handle for this campaign |
| `valueCents`, `currency` | Money, on a conversion |

A child event inherits the source fields it does not carry itself from its parent, or from the person's latest
trigger on that campaign. That is why a sale three days later still knows its reel.

**Event types:** `comment.received` (every comment, matched or not: the top of the funnel), `comment.matched`,
`message.received` (DM, story reply, story mention, `ig.me` referral, ad click), `message.matched`, `reply.sent`,
`dm.sent`, `dm.failed`, `dm.skipped`, `button.tapped`, `follow.confirmed`, `follow.missing`, `slip.issued`,
`link.previewed`, `link.clicked`, `lead.captured`, `conversion.recorded`, `conversion.refunded`, `message.sent` (an answer, by the model or
the owner), `escalation.opened`, `escalation.answered`, `person.merged`, `person.split`.

Rules come before models here: what an event is, who it belongs to and what it inherits are decided by code. No
model call sits anywhere in this path.

## People

Instagram gives each of your accounts a different id for the same human. A `Person` is the set of names we hold for
someone: the scoped id per account, the username, and any email or phone they gave. When two people turn out to
share a name they are folded into the older one, and the fold is itself an event (`person.merged`) that lists every
row it moved, so `split_person` can undo it (`person.split`). What is remembered about a person, and what the owner
taught the account, is in `docs/SDTS-COMPATIBILITY.md`.

## Slips: a click that belongs to someone

Every link in a DM is `/r/<slug>?s=<slip>`. The slip is derived from the campaign and the person, so the same person
always gets the same one and a retried send never mints a second.

When the link is opened, Slipnote:

1. Decides whether a person opened it. Instagram fetches every link in a DM to draw its preview; that fetch and
   other machines are recorded as `link.previewed` and are **not** clicks.
2. Records `link.clicked` against the slip, which gives it the person and the comment that started it.
3. Sends them on with the tags filled: any `utm_*` you put on the link is kept, a missing one is filled from the
   campaign (`utm_source=instagram`, `utm_medium=dm`, `utm_campaign=<keyword>`, `utm_content=<campaign id>`,
   `utm_term=<keyword>`), and `sn_ref=<slip>` is added. A campaign can name its own `utm_campaign` and
   `utm_content` (editor "Link tags", or `utmCampaign` / `utmContent` on the API), which then replace the keyword
   and the campaign id, so a placement such as `reel-intro` is on every link without typing it into each one.

## Reporting a conversion back

Your site or CRM tells Slipnote what happened after the click. Keep the `sn_ref` the visitor arrived with and send:

```http
POST /api/v1/conversions
Authorization: Bearer <an API key with the write scope>
Content-Type: application/json

{
  "kind": "purchase",            // email | lead | booking | purchase | other
  "source": "rabee.dev",         // who is reporting
  "external_id": "order_1042",   // your id for this fact: the same id twice is recorded once
  "ref": "Ab12Cd34Ef56Gh",       // the sn_ref; or leave it out and send "email"
  "email": "sam@example.com",
  "value_cents": 150000,
  "currency": "USD",
  "name": "The guide",           // what they bought; "products": ["…", "…"] when there are several
}
```

The answer says how it was matched: `slip`, `email` (an email this person already gave, in a DM or on an earlier
conversion) or `none`. An email on a conversion becomes one more name for that person, so a later sale that carries
only the email still lands on the right reel.

**A refund** goes to `POST /api/v1/conversions/refund` (the `refund_conversion` tool) with the same `source` and
`external_id`. Without `value_cents` it gives back everything left of the sale; a part refund needs `value_cents` and
your own `refund_id`. The same refund twice is recorded once, and refunds together can never exceed the sale. It is an
event of its own (`conversion.refunded`) hung on the sale, whose row is never edited.

## The funnel

`GET /api/v1/funnel?by=post|keyword|campaign|partner|utm_content&days=30`, the `get_funnel` tool, and the Funnel
page. For each group: people who commented, were matched, got the public reply, got the DM, opened the link, gave an
email, became a lead, bought, what they bought, and the revenue, less refunds. `revenue` is one amount per currency
and is never converted; `revenue_cents` is the same amount when there is one currency and null when there are several.
By post, a row also names its keywords, and `reach=true` adds the post's reach, saves and shares, read from Instagram
at that moment for the first 50 posts. Counts are people: someone who comments three times is one.

`get_journey` returns one person's whole history, and `list_events` the raw trail.

## What a webhook carries

Both kinds of webhook are published from one place (`lib/spine/publish.ts`), once per new event, and both carry the
same `provenance` object. The per-account webhook keeps the body it always had and adds `provenance`:

```json
{
  "event": "lead_captured",
  "account": "yourhandle",
  "campaignId": "pb_build",
  "campaignName": "BUILD: hire me",
  "contactId": "<instagram-scoped id>",
  "username": "sam.builds",
  "data": { "kind": "email", "value": "sam@example.com", "lead_id": "…" },
  "at": "2026-12-08T10:04:00.000Z",
  "provenance": {
    "version": 1,
    "person_id": "…",
    "slip": "Ab12Cd34Ef56Gh",
    "source": {
      "trigger": "comment",
      "post_id": "1790…",
      "post_kind": "reel",
      "post_permalink": "https://www.instagram.com/reel/…/",
      "keyword": "BUILD",
      "campaign_id": "pb_build",
      "partner": null,
      "utm": { "source": null, "medium": null, "campaign": null, "content": null, "term": null }
    },
    "first_touch_at": "2026-12-08T10:00:00.000Z",
    "chain": [
      { "id": "…", "type": "comment.received", "at": "…", "actor": "person", "origin": "meta.webhook" },
      { "id": "…", "type": "comment.matched", "at": "…", "actor": "person", "origin": "worker" },
      { "id": "…", "type": "reply.sent", "at": "…", "actor": "system", "origin": "worker" },
      { "id": "…", "type": "dm.sent", "at": "…", "actor": "system", "origin": "worker" },
      { "id": "…", "type": "lead.captured", "at": "…", "actor": "person", "origin": "worker" }
    ]
  }
}
```

Events on the per-account webhook: `dm_sent`, `lead_captured`, `conversion_recorded` (with provenance), and
`dm_feedback`, `dm_escalation` (without). Signed webhooks (Settings, Agents and API) carry the same object under
`data.provenance`.

### The signed event feed, as a source for another system

A downstream CRM or event store (VentureOS's SDTS Slipnote connector reads this feed) subscribes one endpoint to the
signed events and gets every step from a comment to a sale, each signed and retried:

| Signed event | Spine event | When | Carries |
|---|---|---|---|
| `comment.received` | `comment.received` | every comment Instagram reports, matched or not | `comment_id`, `comment_text`, `provenance.source.post_id` (the reel), `post_permalink`; `keyword` is null |
| `comment.matched` | `comment.matched` | a campaign answers it | `keyword`, `campaign_id`, the post |
| `dm.sent` / `dm.failed` | same | the DM went, or Meta refused it | `dm_log_id`, `trigger`, `variant`, `step` |
| `link.opened` | `link.clicked` | a person (never a preview fetch) opened a DM link | `destination_url` with every `utm_*` and `sn_ref`, `click_id` |
| `lead.captured` | same | an email or phone typed in the DM | `kind`, `value`, `lead_id` |
| `conversion.recorded` | same | the site reported a lead, signup or purchase back | `value_cents`, `currency` |
| `conversion.refunded` | same | money given back on a reported purchase | `value_cents`, `currency`, `external_id`, `refund_id`, `full` |
| `message.received` / `message.sent` | same | a DM came in, or an answer went out | `text`; on `message.sent`, `by`, `actor_chain` and `evidence` (the passages, source versions, skills and tools the answer used) |
| `escalation.opened` / `escalation.answered` | same | a DM needed the owner (or a comment invited them), and the owner answered | `escalation_id`, `channel`, `reason`, `owner_question`, `draft`, `memory_id` |
| `memory.written` / `memory.updated` | (memory row) | a row passed the write door; the owner forgot, withheld or released one | the row in SDTS V5 field names |
| `person.merged` / `person.split` | same | two people folded into one, or a fold undone | the moved row ids |
| `tool.called` / `tool.held` | same | a smart answer ran one of the account's tools, or held a tool that writes for the owner | `tool`, `status`, `risk_class`, `args`, output size and hash, `hold_id`; never the output, URL or credential |
| `knowledge.changed` | (source) | a knowledge source changed and was read again | `source_id`, `kind`, `version`, `content_hash`, `chunks` |
| `skill.changed` | (skill) | a skill went live at a new version | `skill_id`, `name`, `version`, `accepted_by` |

Body: `{ id, type, created_at, data }`, where `data` holds the fields above plus `event_id`, `occurred_at`,
`campaign_id`, `instagram_account_id`, `keyword` and `provenance` (version 1). Headers: `Slipnote-Event`,
`Slipnote-Delivery` (use it as the idempotency key; a retry repeats it) and `Slipnote-Signature:
t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">` with the endpoint's `whsec_` secret. Failed deliveries are
retried with backoff (1 min, 5 min, 30 min, 2 h, 8 h) and listed by `list_webhook_deliveries`. The feed needs the
`integrations` entitlement on the workspace.

## Is the account really connected?

`check_connection` (`GET /api/v1/accounts/{id}/health`, and each account on the Settings page) asks Instagram at that
moment whether it accepts the sign-in and will send comments and messages, and reports the last event that actually
arrived: **proven**, **not proven yet** (signed in, nothing has ever arrived) or **not working**, with the next step.

## History

`npm run spine:backfill` puts the delivery log, captured leads and link clicks from before the spine onto it. It can
run again safely, and nothing it writes is sent to a webhook. It also reads the stored webhook deliveries for what was
said by hand: the owner's own replies and DMs, shared posts, comments nobody answered. With `-- --instagram` it asks
Instagram for the last 90 days as well. Two things history cannot say: which post an old
comment was on, and who opened an old link.

`npm run spine:check` runs one person's whole journey against a scratch Postgres and checks the funnel, conversions,
idempotency, the chain and person-linking.
