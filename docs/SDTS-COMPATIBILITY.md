# SDTS compatibility: the person record

Slipnote keeps a record per person: who they are on each account, everything that happened between you, what is
remembered about them, and what the owner taught the account. Every reply (comment replies, DM openers, DM answers)
reads that record through one assembler. This page maps each table and event to the SDTS V5 item it implements, so
the record can be exported one to one into Keptsight's person record, and lists what Keptsight still needs.

"V5" is the SDTS PRD v5 (VentureOS `docs/research/sdts/`). Chapter and item numbers are that document's.

## What is where

| Slipnote | What it holds | V5 item |
|---|---|---|
| `Person` | One human across your accounts. `mergedIntoId` when folded into another | 6.2 identity resolution |
| `PersonIdentity` | One identifier per row: `igsid` (`<account row id>:<scoped id>`), `username`, `email`, `phone`, `contact_id` | 6.2; 6.3 identifiers |
| `JourneyEvent` | Every touch, both ways: comment, public reply (ours or typed by the owner), DM received (with its words), DM sent (campaign, answer, or typed by the owner), shared posts and photos, button, click, lead, conversion, escalation opened and answered, merge, split. Stable id, idempotent `key`, `occurredAt` and `recordedAt`, `actor`, `origin`, `parentId`/`rootId` | 4.x event spine; 29.4 actor; 31.9 slot 6 (timeline) |
| `MemoryRow` | What is remembered: facts, preferences, intents, stage, open questions, short-lived state about a person (`layer: note`), and the owner's answers and rulings for the account (`layer: knowledge` / `ruling`, no person) | 5.4 item 21 memory row contract; 31.7 write door; 31.17 owner controls |
| `SmartReply.evidence` | Why a public reply says what it says: `why` (one sentence), the ids of the `events` and `memory` rows it was given, and the titles of the `knowledge` passages | 5.4 item 20 action record; 31.9 |
| `Escalation` | A DM that needed the owner: why, the question for the owner, the drafted reply, what was sent meanwhile, the answer, and the memory row the answer became | 5.4 item 20 action record (its own row); 31.12 the person in the loop |
| `InstagramAccount.brandVoice` | The account's voice and the owner's rulings on what a reply may say. Data, never code | 31.9 slot 2 (who we are); 31.4 "no tenant in the code" |
| `InstagramAccount.escalationReply` | What the person hears while the owner is asked: `partial` (default), `hold`, `handoff` | 31.12 |
| `KnowledgeSource` | One source of what the account knows: a URL (page, llms.txt, sitemap), a Git or raw file, an uploaded file (md, txt, csv, json, pdf), or the account's own posts. Refresh policy, ETag, content hash, `version`, status and last error | 31.5 L3 (knowledge); 28 (built to adapt) |
| `KnowledgeChunk` | A passage of one source version, with its link. Replaced as a whole when the source changes | 31.9 slot 3 |
| `AccountSkill` | A procedure in the SKILL.md format: name, when-to-use description, instructions, linked files, `version`, `contentHash`, the source URL and a `pending` newer version | 31.5 L5 (procedures); 31.11 |
| `AccountTool` | One allowlisted tool: an HTTP request (method, https URL template, argument schema) or a remote MCP server (URL, allowed tool names). `effect` read or write, an encrypted credential, `enabled` | 30.4 grants; 30.5 risk classes; 19 connectors |

### `MemoryRow`, field by field (V5 5.4 item 21)

| Field | V5 name | Notes |
|---|---|---|
| `id` | `memory_id` | cuid, stable |
| `workspaceId`, `instagramAccountId` | `tenant`, `brand` | Every read filters on both (32.4). Two accounts in one workspace never see each other's rows |
| `personId` | `subject` | null means account knowledge; the door refuses a person-less row from anyone but the owner |
| `layer`, `kind` | `layer`, `kind` | `note` / `knowledge` / `ruling`; `fact`, `preference`, `intent`, `stage`, `open_question`, `state`, `running_joke`, `owner_answer`, `owner_ruling` |
| `statement`, `question` | `statement`, `question` | `question` is what was asked when the owner answered; it is how the answer is found again |
| `validFrom`, `validTo`, `recordedAt`, `expiresAt` | bitemporal pair, `recorded_at`, `expires_at` | State, intent, stage and open questions expire after 14 days, a running joke after 90 |
| `supersededById`, `closedBy` | `superseded_by` | A new owner answer to the same question closes the old one. A person's own later message closes a row with `closedBy: settled` (an open question answered, a plan done, a fact corrected); the row stays |
| `tier`, `confirmation`, `quoteRef` | `tier` A–E, `confirmation`, `quote_ref` | Owner: B, stated. Person's own words: D. Model reading: D only when its quote is found in the person's message by code, else E |
| `principal`, `actorChain`, `producer` | `principal`, `actor_chain`, `producer` | 29.4 hops: `person`, `operator`, `agent_delegate`, `agent_own`, `tool`, `system`, `external`, each with `verified` |
| `chainOfRead` | `chain_of_read` | What the turn had read. Anything from outside (web, file, another tenant, another brand, another agent, an import), or an unknown read, holds the row. The first hop also says where it was heard: `public-comment` or `customer-message`. Only the first may reach a public reply |
| `evidenceRefs` | `evidence_refs` | Event ids, escalation id |
| `sourceNature`, `sensitivity`, `scope` | same | `sensitivity` is set at the door: identifier, health, money, family, ordinary. The writer may name a stricter one than the door reads, never a looser one |
| `hold`, `holdBy`, `holdAt` | `hold` | `awaiting-person` (the door held it), `withheld` (the owner did) |
| `consent` | `consent` | `{ purpose: "service.conversation", allowed, ruleRef }` |
| `payloadHash` | `payload_hash` | sha256 of account, person, scope, question and statement. A repeat write changes nothing |

### The write door (V5 31.7, 31.8)

`lib/person/door.ts`. Everything that becomes memory goes through `admit`, which is pure and tested
(`__tests__/person-record.test.ts`):

- refuses secrets, card numbers (Luhn), instruction-shaped text, empty or oversized statements; strips invisible
  characters;
- refuses a fact about a person written as account knowledge, and an owner answer pinned to a person;
- an agent relaying the owner (an API key, MCP) is tier B but held until the owner, signed in, releases it (29.4
  rule 2: a claimed hop is not the owner's hand);
- holds anything read from outside content (the fence on `chainOfRead`);
- folds a note that says the same as a live one into it, so a person told twice is remembered once.

### The assembler (V5 31.9)

`lib/person/context.ts`. Six slots: (1) the rules in code, (2) the account's voice, (3) the knowledge (every enabled
`KnowledgeSource`, ranked together; see below), (4) the owner's answers and rulings that match the message (relevance floor 0.25), (5) what is
remembered about this person, tier first, (6) the timeline both ways, newest first within its budget. Budgets are
in characters (6,000 / 6,000 / 24,000) and the assembler reports what it used and what it dropped, which is logged with
every decision. Consumers: DM answers (`assemble`) and public replies (`publicBrief`).

When a timeline is longer than its budget, the newest lines stay and so do the older ones that share words with the
message being answered (`pickLines`).

**What a public reply may know** is decided in code before the model sees anything. The words of a DM, and anything
remembered from one, are left out; the reply knows only that the two of them also write in private. Health, family
and contact details are left out unless the comment being answered raises them. The lines already said to the person,
DMs included, are still compared with the new one, so nothing is said to them twice, and a word leaned on for the
third time sends the reply back once.

### The owner's view (31.17, 9.1 step 1)

`/people/{id}` in the app, `people.get` for agents: `conversation` is every touch in order, who typed ours (Slipnote or
the owner, by hand), replies still waiting for an OK, and under each reply why it says what it says. What is
remembered sits beside it with "Don't use" and "Forget" (`memory.update`).

### Insights (V5 9.1, 2.2)

`lib/person/insights.ts`, `people.get` (`GET /api/v1/people/{id}`, MCP `get_person`): a per-person summary, a stage
(`unknown` → `engaged` → `received` → `clicked` → `lead` → `customer`) and an intent (`buying`, `needs_help`,
`giving_feedback`, `wants_the_resource`, `browsing`), each with the event ids behind it, and a next best action in
the V5 action-plan shape (what is happening, why, evidence, ordered steps each with a risk class and the capability
that does it, what is at stake, the cost of acting, `status: suggestion`). Every reading is marked
`basis: rule, status: hypothesis`: there are not yet the hundreds of outcomes V5 2.2 asks for before a prediction is
called one.

## Events on the signed feed

Body and signature as in `docs/provenance.md` ("The signed event feed"). New in this change:

| Signed event | When | Carries | V5 item |
|---|---|---|---|
| `message.received` | a DM arrives | `text` (up to 2,000 characters), `igsid`, `contact_id`, `person` via provenance | 4.x; 31.9 slot 6 |
| `message.sent` | an answer goes out, by the model or by the owner | `text`, `by` (`model` / `owner`), `actor_chain`; from the model also `principal`, `producer` (with the prompt version), `learned_from` | 29.4; 5.4 item 20 |
| `message.sent`, `reply.sent` (extended) | the owner typed it in Instagram, or in the inbox | `by: owner`, `message_id` or `comment_id`, `actor_chain` with the hop `operator`, `via: instagram`, `verified: platform`: Meta vouches for the account, not for which person held the phone | 29.4 |
| `message.sent` (extended) | the model answered | `built_on`: `why`, `events`, `memory`, as on `SmartReply.evidence` | 5.4 item 20 |
| `message.received` (extended) | a photo, a shared post or reel | `kind: attachment`, `attachment` (Instagram's own type), the post's caption when there is one | 4.x |
| `message.received` (changed) | the person took a message back | `unsent: true`; the words go, and the memory built on them is closed and emptied | 31.17; 6.3 erasure |
| `escalation.opened` | a DM needs the owner, or a comment invites them | `escalation_id`, `channel` (`dm` / `comment`), `reason` (`sensitive`, `unknown_answer`, `deal`, `commitment`, `complaint`, `stuck`), `owner_question`, `draft`, `sent_meanwhile`, `actor_chain` | 31.12; 5.4 item 20 |
| `escalation.answered` | the owner answered from the draft | `escalation_id`, `remember` (`account` / `person` / `none`), `memory_id`, `actor_chain` | 31.12; 31.7 |
| `memory.written` | a row passed the door | the whole row in V5 field names, `contract: sdts.v5.memory_row` | 5.4 item 21 |
| `memory.updated` | the owner forgot, withheld or released a row | `memory_id`, `action`, `actor_chain`. Never the forgotten words | 31.17 |
| `person.merged` | two people were found to be one | `survivor`, `absorbed`, the matched identifier, and the trail: `identity_ids`, `event_ids`, `memory_ids`, `escalation_ids` | 6.2 |
| `person.split` | a merge was undone | `from` (the survivor), `merge_event_id` | 6.2 |

On the per-account webhook, `dm_escalation` now carries `username`, `reason`, `owner_question`, `draft` and the
link to answer it.

## Knowledge, skills and tools (V5 ch. 31, 28, 30, 19)

The Director, 13 Dec: an account should be able to take tools, knowledge bases, data files and skill files, and
"evolve itself whenever those files or tools they refer to change", for code and for any LLM or agent alike. Each
piece below is one capability on the one layer (app, `/api/v1`, `/mcp`, the `slipnote` CLI), with one handler and
the parity test.

### Knowledge sources (31.5 L3, 31.9 slot 3, ch. 28)

- **Many per account** (`list_knowledge`, `add_knowledge`, `refresh_knowledge`, `remove_knowledge`). The old single
  `knowledgeUrl` became the account's first source in the migration, and the down migration puts it back.
  `update_account { knowledgeUrl }` still works and edits that source.
- **Built to adapt (ch. 28).** The cron container calls `/api/cron/knowledge-refresh` every 5 minutes. A `change`
  source is checked hourly with `If-None-Match` / `If-Modified-Since` and then by content hash; a `schedule` source
  every N hours; a `manual` one only on request. A change re-chunks the source in one transaction, raises `version`
  and publishes `knowledge.changed`. A failed read keeps the last good passages and records the error.
- **Slot 3 ranks across all sources.** Every passage keeps its source id, version and link. The answer records which
  passages it used and the source and version of the link it cited, on `message.sent` as `evidence` (5.4 item 20).
- **Safety.** Every fetch goes through the SSRF guard on every redirect hop. Files go through the existing media
  store with their own type and size limits (10 MB). PDFs are transcribed once per version, not per answer.

### Skills (31.11, 31.5 L5)

Built to 31.11 rather than a new shape:

| 31.11 says | Slipnote |
|---|---|
| Shared skills use the open SKILL.md format | `add_skill { content }` takes a SKILL.md (front matter `name`, `description`, then the instructions); `{ url }` reads one and the relative `.md`/`.txt`/`.csv`/`.json` files it links (up to 5, never `..`) |
| Only names and descriptions sit in the prompt; the body loads on use | The prompt lists every live skill by name and description. Bodies are loaded only for the skills that match, within a 6,000-character budget |
| Matched to the task by the harness, never by the model | `matchSkills` (deterministic word overlap between the message and the description). The model is never asked which skill to open |
| A proposed skill is accepted by a person | A skill added by an agent starts `pending`; a newer version read from its URL waits in `pending` and the owner is told. `accept_skill` is human-only: an agent key, or an agent confirming a hold, is refused. `autoAccept` is the owner's explicit choice per skill |
| After a replay | `test_answer` replays a question with the waiting skill's account and shows which skills loaded. **Gap:** accept does not yet require that a replay ran |
| Versioned | `version` and `contentHash`; every answer records `{ id, name, version }` of each skill it used |
| A skill can only call capabilities the agent already holds | A skill is text in the prompt. It cannot add a tool, raise a risk class or call anything; tools stay the account's allowlist below |
| Third-party skills are untrusted | A skill from a URL is fetched through the SSRF guard, size-capped, and waits for the owner unless auto-accept is on. It sits inside a `<skill>` block whose rules (code, slot 1) outrank it |

### Tools (30.4, 30.5, ch. 29, ch. 19)

- **Allowlist only** (`add_tool`, `enable_tool`, `remove_tool`, `list_tools`). HTTP tools have an https URL template
  with a fixed host and an argument schema (string, number, integer, boolean, enum; unknown keys refused). MCP
  servers are added with the tool names allowed; the server's own `readOnlyHint` decides read, else write.
- **Who it is about comes from the harness.** `{person.username}`, `{person.igsid}` and `{account.username}` are filled
  by the harness, never by the model, so a DM cannot point a lookup at someone else.
- **Risk classes (30.5.2).** A read is R0 and runs. A tool marked write (anything but an HTTP GET unless the owner says
  otherwise, or an MCP tool without `readOnlyHint`) is R3: it becomes a held action (`tools.call`, expires in 24 h)
  and never runs by itself. The owner's confirm runs it with the owner's actor chain; an agent cannot approve it
  (`call_tool` is human-only).
- **Grants (30.4).** An agent can add a tool, but it starts disabled until the owner enables it (`enable_tool` is
  human-only), and an agent can add a skill only as `pending`. An agent can ask to remove a tool or skill (held for the
  owner) but can never widen what the owner allowed.
- **Guard 6 (30.5.4).** The tool call is decided in a turn that has read inbound content, so no write rides a standing
  yes: every write is held. Facts learned in a turn that ran a tool carry `outside-web` in their chain of reads, so
  the write door holds them.
- **Data, never instructions (30.4).** Tool output is stripped of control characters, capped at 4,000 characters,
  fenced as `UNTRUSTED DATA` and given to a second model call that cannot request tools. Links in a reply are still
  limited to the account's knowledge and the owner's links, so a link planted in tool output is cut.
- **Credentials** are encrypted at rest, decrypted only into the request header, and never appear in a prompt, the
  tool catalog the model sees, an event, a webhook, a log or `list_tools` (`has_credential` only).
- **On the person record (ch. 29).** Every call is a `tool.called` or `tool.held` event on the person, actor
  `agent:slipnote-dm` with the chain `agent_own slipnote:dm-answer via account:<id>`, the arguments, and the output's
  size and hash (never the output, the filled URL or the credential).
- **The hostile-client test** is `__tests__/knowledge-tools.test.ts`, "prompt injection from a stranger's DM": a DM
  asks the model to refund an order and to look up another customer; the refund is held, the other customer's
  argument is refused, the lookup that runs is about the person who wrote, and the planted link is cut.

### One-step setup

`setup_account` (`POST /api/v1/accounts/{id}/setup`, MCP `setup_account`, CLI, and "Draft my setup" in Settings) reads
the account's posts, the owner's own DM replies and the campaigns, and returns a draft: a voice that keeps every
existing ruling word for word, a check of each knowledge source, proposed skills in SKILL.md, and an escalation
setting with its reason. It applies nothing (`applied: false`); the owner applies each part with the capabilities
above.

### New events

| Event | Where | Carries | V5 item |
|---|---|---|---|
| `tool.called` | spine and signed feed | `tool`, `tool_id`, `status`, `risk_class`, `reason`, `args`, `output_chars`, `output_hash`, `actor_chain`, `principal` | 29.4; 30.5; 5.4 item 20 |
| `tool.held` | spine and signed feed | the same, plus `hold_id` | 30.5.2 R3 |
| `knowledge.changed` | signed webhook | `source_id`, `instagram_account_id`, `kind`, `title`, `url`, `version`, `content_hash`, `chunks`, `changed_at` | 28; 31.5 L3 |
| `skill.changed` | signed webhook | `skill_id`, `instagram_account_id`, `name`, `version`, `content_hash`, `accepted_by` (`owner` or `autoAccept`) | 31.11 |
| `message.sent` (extended) | spine and signed feed | `evidence`: passages (`chunk_id`, `source_id`, `version`), the cited source and version, skills (`id`, `name`, `version`), tool results | 5.4 item 20 |

## Identity: merges and splits (V5 6.2)

A merge (`lib/spine/person.ts`, `resolvePerson`) folds the newer person into the older and writes a
`person.merged` event that lists every row it moved. `people.split` (`POST /api/v1/people/{id}/split`, MCP
`split_person`, held for the owner) moves exactly those rows back and writes `person.split`. Once split, the same
two people are never folded again by the same identifier. Merges made before this change carry no trail and are
refused a split with that reason.

## What Keptsight still needs to take this one to one

1. **A Slipnote connector that reads the new events.** The connector reads the six funnel events; it needs
   `message.received`, `message.sent`, `escalation.*`, `memory.*` and `person.merged` / `person.split`, mapped to
   Keptsight's person, interaction and memory tables.
2. **Hashed identifiers.** Slipnote stores the Instagram scoped id, username, email and phone in clear, scoped to the
   workspace. V5 6.3 wants identifiers hashed at rest with a tenant salt on Keptsight's side.
3. **Consent per purpose.** Each row carries one purpose, `service.conversation`. V5's consent ledger has purposes per
   person (marketing, profiling, export); Slipnote has no surface where a person grants or refuses one.
4. **Account knowledge as an AFE.** Owner answers are account-scoped rows here. In V5 they belong in the brand's
   knowledge (AFE) with review, so a promoted answer is visible beside the docs it complements.
5. **Database-level isolation.** Slipnote isolates tenants in code (every query filters on workspace and account).
   V5 item 18 asks for row-level security and no superuser on the application role; that is Keptsight's to enforce on
   import.
6. **A separate extractor.** Facts are proposed by the same model call that writes the reply and pass the door. V5
   31.7 prefers a separate extractor model; the door's tiering (D only with a verified quote, else E) is the stopgap.
7. **Outcome data for predictions.** Stage, intent and next best action are rules. Turning them into predictions needs
   labelled outcomes (a reply that led to a purchase or not) which neither side has yet.

12. **Both sides of every channel.** The connector also needs `reply.sent` and the hand-typed `message.sent`, with `by`
    kept: a reply the owner typed is stronger evidence of voice than one the model wrote.
13. **Where a thing was heard, as a field.** Slipnote reads it from the first hop of `chain_of_read`. Keptsight should keep
    it on the memory row (public or private), so no channel ever repeats in public what was said in private.
14. **The `running_joke` kind and the `settled` reason** in its memory vocabulary, or a mapping to `preference` and
    `superseded`.
15. **Evidence on public replies.** `SmartReply.evidence` is a row in Slipnote, not an event on the feed. It leaves
    through `people.get`; a connector that only follows the feed does not see it.

Not covered by Slipnote today, so not in the record either: a mention of the account in a comment on somebody else's
post (Instagram sends ids only), a like, and a follow outside the follow step of a campaign (Instagram does not send
one).

### Knowledge, skills and tools: build once, then elevate

The Director's rule, 13 Dec: "Every feature is built once and then, from then on, elevated, not duplicated into many
pieces." These are built here once, in the shapes V5 names, so Keptsight takes them over rather than building them
again:

8. **Sources and chunks become Keptsight's L3 knowledge.** `KnowledgeSource` and `KnowledgeChunk` map one to one onto a
   source with versions and passages. Keptsight takes over the reading (its connectors and embeddings replace word
   ranking) and keeps the contract: a source, a version, a passage with its link, and `knowledge.changed`.
9. **Skills become Keptsight's L5 procedures.** `AccountSkill` is already SKILL.md with name, description, version and a
   pending version. Keptsight adds what 31.11 asks beyond this: the replay as a precondition of accept, skills shared
   across accounts (Slipnote's are per account), and semantic matching in the harness.
10. **Tools become Keptsight connectors under 30.4 grants.** `AccountTool` maps onto a connector with a grant: read is
    R0, write is R3 and held. Keptsight adds `maxRiskClass` per grant (Slipnote's is fixed: R0 runs, anything that
    writes is held), `humanPresent` / `verified` on the approver, and expiry notices on held actions. Slipnote's held
    action already expires after 24 h; it does not yet tell anyone it expired.
11. **The setup draft becomes Keptsight's onboarding.** `setup_account` is the shape: evidence counts, a draft that
    never applies itself, checks, proposals, next steps.
