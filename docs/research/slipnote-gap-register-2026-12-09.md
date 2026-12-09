# Slipnote gap register: the follow DM, and every gap against ManyChat and the rest

9 Dec 2026 (GMT+5). Written for the Director after the correction of 9 Dec: *"it does happen! Many
creators are using something similar and i have seen it, find out how they do it and all the other
slipnote gaps that we can plug"*.

The Director was right, and the 56-row matrix (VentureOS `docs/research/openreply-manychat-parity-2026-11-28.md`,
source of the carousel's "47 of 56 work, 5 with a limit, 4 Meta partners only") was wrong on the
detail that matters: the follow DM is not "a partner API nobody else can reach" in the sense we
wrote. It is a **Meta-run closed beta**, launched on 22 Oct 2025 with ManyChat as launch partner,
switched on **per Instagram account** by Meta's weekly review, and delivered through the same
Unified Login connection Slipnote already uses. No public webhook field, no application form, so
Slipnote cannot receive it today; the creators the Director has seen are ManyChat users whose
accounts Meta admitted.

First-party sources are saved next to this file in `snapshots-2026-12-09/` (Meta's webhook field
matrix, profile API, send API, insights, IG user, business discovery, private replies, Unified Login
permissions, Marketing Messages; ManyChat's Follow to DM and Share to DM help pages, read through the
Director's browser because help.manychat.com returns 403 to plain fetches).

---

## Part 1: how creators DM new followers today

### What ManyChat actually does (ManyChat help, snapshot `manychat-follow-to-dm.md`)

- Template "Say hi to new followers"; a 5 to 10 minute delay, then an **Opening DM** with a button.
  The tap opens the 24-hour window, then the link DM and one follow-up go out. Without the tap, the
  opening DM is the only message.
- **Eligibility is Meta's, not ManyChat's**: "Eligibility for this automation is determined by Meta,
  not Manychat ... Meta reviews account eligibility on a weekly basis", and "Meta may ... review account
  eligibility from time to time", including removing it. Free and Pro plans alike.
- Only for accounts connected through **"the new Unified Instagram onboarding flow"**.
- Meta's own limits: once per follower ever (unfollow and refollow does not fire it again), and
  "**Meta allows only one Follow to DM message per user per week**. If a person follows multiple
  accounts using this feature, they'll receive a message only from the first account they followed."
- Launch: PR Newswire, 22 Oct 2025, "a Meta-approved automation". CreatorFlow's write-up (updated
  19 Nov 2026) says the follow field sits in Meta's Webhooks Reference schema but not in the table of
  fields developers can subscribe to, and that ManyChat is still the only tool with it.

Share to DM (a DM to someone who shares your post or reel to their story) is the same mechanism:
ManyChat calls the first message a "Private Reply ... to a post, reel comment, **follow action, or
share to story reply**", available only on the "enhanced connection" (snapshot `manychat-share-to-dm.md`).
So Meta extended private replies to two new events and gave them to its launch partner first.

### Meta's public surface, checked 9 Dec (snapshot `meta-webhook-fields.md`)

Unified Login fields: `comments`, `live_comments`, `mentions`, `message_reactions`, `messages`,
`messaging_postbacks`, `messaging_referral`, `messaging_seen`, `story_insights`. The Instagram Login
table adds `message_echoes`, `messaging_handover`, `messaging_optins`, `standby` and others.
**No follow field and no story-share field in either.** The profile API returns
`is_user_follow_business` and `is_business_follow_user` for someone in a conversation
(`meta-user-profile.md`). The IG User node returns `followers_count` only; insights give
`follows_and_unfollows` as a daily count (`meta-ig-user-insights.md`). Nothing in the official API
lists who your followers are; business discovery returns other accounts' counts and media, not
followers (`meta-business-discovery.md`).

### Every method, judged

| # | Method | Works? | Who uses it | Account risk | Limits and cost | Slipnote |
|---|---|---|---|---|---|---|
| 1 | Meta's follow event (closed beta, private reply to the follow) | Yes, for accounts Meta admits | ManyChat only (launch partner, 22 Oct 2025) | None (Meta's own) | 1 per follower ever; 1 per person per week across all accounts, first account wins; opening DM needs a tap | **Cannot receive it today.** No public field, no form. The route is Meta's partner track (Meta Business Partner, Messaging, or a tech provider with a partner manager) and asking for the beta; Slipnote is already on Unified Login, the connection it needs. Built: unknown webhook fields are now logged by name, so if Meta ever turns it on for our app we see the first one |
| 2 | Meta's share-to-story event | Yes, same beta | ManyChat | None | 1 private reply per share; no window until they tap | Same as 1 |
| 3 | Follow detected while you talk: ask `is_user_follow_business` for people whose 24 h window is open; thank when a no turns into a yes | Yes, official | Nobody we found sells it as a trigger | None | One profile read per person per 10 min, 25 per account per sweep | **Built** (PR gaps/follow-to-dm): "Thanks for following" card in Settings |
| 4 | Follow gate: the link only after they follow | Yes, official | ManyChat, LinkDM, CreatorFlow, Slipnote | None | Needs a tap | Has (`requireFollow`) |
| 5 | "Follow and comment X" in the post or reel, comment-to-DM does the rest | Yes, official; the most common creator method | Most creators with ManyChat | None | 1 private reply per comment, within 7 days | Has (comment trigger + follow gate); Rewind added for comments already there |
| 6 | Welcome on first message: ice breakers, ig.me ref link in bio, "reply HI to my story" | Yes, official | Everyone | None | 24 h window from their message | Has (welcome message, ice breakers, ref links, story replies) |
| 7 | Follower count polling (`followers_count`, `follows_and_unfollows`) | Counts only, never names | Analytics tools | None | Insights need 100+ followers | Has (daily snapshot, follower chart); cannot name anyone |
| 8 | Private (unofficial) API: log in with the password, diff the follower list, send with the app's private DM endpoint | Works until detected | Grey "auto DM new followers" tools (they ask for your password) | **High**: action blocks, checkpoints, forced password resets, disabled accounts; breaks Meta's terms. @rabeehanzla was flagged on 2 Dec, so never there | Tens of DMs an hour before blocks; DMs from an account they do not follow can land in Requests | **Not built as a sender, on purpose.** Built: per-account switch (OFF) that lets an outside collector hand usernames to Slipnote for a welcome sent by hand |
| 9 | Browser automation on the owner's web session (read the followers list, DM from the web inbox) | Works, slowly | Some agencies, VAs with scripts | **High** for sending, medium for reading at human pace | Same as 8 | Same as 8: the collector can feed the switch; the send stays by hand |
| 10 | Phone automation (accessibility or ADB on a real phone) | Works | Phone farms | **High**; we also never log Instagram or Facebook into a fleet phone | Same as 8 | Not built |
| 11 | By hand from a list (the owner opens each new follower and writes) | Yes | Small creators | Low at human pace | The owner's time | Built: the queue on the Settings card, each name opens `ig.me/m/<name>` |

**Answer to the Director's question:** creators who get a DM the moment someone follows are on
ManyChat with an account Meta admitted to the beta (method 1), or on a grey tool using their password
(methods 8 to 10). Slipnote can do method 3, which is new, and already does 4 to 7. Method 1 needs
Meta to admit our app; there is no public way to ask today.

---

## Part 2: the full gap register

Status: **has** (in Slipnote's code on `main`), **partial**, **missing**, **impossible officially**
(with the workaround and its risk), **built today** (a PR from this lane, not merged).
Deploy note: production runs commit 38e5308 (2 Dec); PRs 8 and 9 (spine, read side) are merged and
not deployed yet.

### ManyChat's 56 (rows from the 28 Nov matrix, re-checked against `main`)

| # | Feature | Status | Note |
|---|---|---|---|
| 1 | Comment keyword trigger (is / contains / word) | has | |
| 2 | Any post, next post or reel | has | |
| 3 | DM keywords | has | |
| 4 | Story reply | has | |
| 5 | Story mention | has | |
| 6 | Live comments | has | |
| 7 | ig.me ref URL | has | Meta sends the referral only into an existing thread |
| 8 | Click-to-Instagram-Direct ads | has | |
| 9 | Share to story → DM | **impossible officially** | Meta beta (Part 1, method 2). Workaround: "share this to your story and tag me" turns it into a story mention, which Slipnote answers; no account risk |
| 10 | Follow → DM | **impossible officially, partly built today** | Meta beta (method 1). Built: thanks-for-following for people you already talk to (method 3) and the hand queue behind an OFF switch (method 11) |
| 11 | Conversation starters (ice breakers) | has | Needs "Allow access to messages" on the account |
| 12 | Welcome message | has | |
| 13 | Default reply | has | |
| 14 | Main menu | has | |
| 15 | Quick automations (templates) | has | |
| 16 | Buttons (URL, postback) | has | |
| 17 | Quick replies | has | |
| 18 | Image, video, audio, PDF | has | |
| 19 | Card and gallery | has | |
| 20 | Typing delay | has | |
| 21 | Smart delay | **built today** | Minutes, plus "only between these hours" in a chosen time zone (PR gaps/send-hours) |
| 22 | Sequences | partial | Inside 24 h has; past 24 h impossible officially (below, row 37) |
| 23 | Email / phone capture | has | |
| 24 | Free-text answer capture | has | |
| 25 | Randomizer / A/B | **built today** | Was sends per version only; now people and clicks per version and a winner called past chance (PR gaps/ab-winner) |
| 26 | Start another automation | has | |
| 27 | Condition block | has | |
| 28 | Follow check before the link | has | |
| 29 | External request (HTTP step) | has | |
| 30 | Tags | has | |
| 31 | Custom fields | has | |
| 32 | Bot fields | has | |
| 33 | System fields | has | |
| 34 | Contacts list | partial | CSV, inbox and People page (PR 9); no full table with filters |
| 35 | Custom audiences (IGSID export) | has | |
| 36 | Broadcast to a segment | has | Inside each person's 24 h window |
| 37 | Broadcast outside 24 h | **impossible officially** | Meta's Marketing Messages (recurring notifications) are closed to new integrations since 1 Sep 2025 and deprecated on 10 Feb 2026 (`meta-marketing-messages.md`); the new Marketing Messages API is Messenger and partner only. Workaround: ask for an email in the DM (has) and follow up by email; no account risk |
| 38 | Scheduled broadcast | has | |
| 39 | Zapier / Make | has | Outgoing webhook |
| 40 | Google Sheets | has | |
| 41 | HubSpot and the rest | has / partial | HubSpot native; others through the webhook |
| 42 | ChatGPT / Claude replies | has | Smart replies (Gemini or Claude) |
| 43 | Conversions API | has | |
| 44 | Public API | has | Now the full capability layer: `/api/v1`, `/mcp`, CLI |
| 45 | Live chat inbox | has | |
| 46 | Pause automation per person | has | |
| 47 | Conversation routing | partial | Pause stands in; Meta moved Instagram to Conversation Routing, which needs a second app |
| 48 | Human Agent 7-day reply | missing (needs Meta App Review) | Possible officially with the `human_agent` permission through App Review; not applied for |
| 49 | Assign conversations | has | |
| 50 | Analytics | has | Plus the spine funnel (PR 8, 9) |
| 51 | Team roles | has | |
| 52 | Templates | has | |
| 53 | Pause all | has | |
| 54 | Mobile app | has | PWA, push, Capacitor app |
| 55 | AI comment intent | has | |
| 56 | AI flow builder | has | |

Count of the 56: **has 47** (rows 1-8, 11-20, 23, 24, 26-33, 35, 36, 38-46, 49-56), **built today 2**
(21, 25), **partial 3** (22, 34, 47), **missing 1** (48), **impossible officially 3** (9, 10, 37), with
part of 10 built today. The carousel's "47 work" holds. Its "4 only Meta's partners can get" should read: **2 are
a Meta beta that ManyChat has (follow, share to story), 1 Meta closed to everyone (broadcast past
24 h), 1 needs Meta's App Review (human agent)**.

### ManyChat features outside the 56, and the other tools

| # | Feature | Who has it | Slipnote |
|---|---|---|---|
| 57 | Multi-channel (Messenger, WhatsApp, TikTok, SMS, email) | ManyChat | missing; Instagram only, email only for the lead link. Not a creator-funnel gap today |
| 58 | Rewind: answer comments already on a post when the campaign goes live | LinkDM | **built today** (PR gaps/rewind), up to Meta's 7 days |
| 59 | AI agent that qualifies leads in the DM | Inrō | partial: smart DM answers from a knowledge link, sorting into question / feedback / handoff |
| 60 | DM list as a database (people, fields, tags, search) | Inrō | has (contacts, fields, tags, People page) |
| 61 | Email capture, click tracking, CSV | CreatorFlow, LinkDM | has |
| 62 | Missed-webhook safety net (poll comments Meta never delivers) | none advertise it | has (comment reconciler) |
| 63 | Ad copies of a boosted post answered | ManyChat (ads trigger) | has (ad media mapped back to the post) |

### What none of them have, that a creator funnel needs

| # | Feature | Slipnote |
|---|---|---|
| 64 | Lead 360: one person across comment, DM, click, email, sale | has (JourneyEvent spine, `get_journey`) |
| 65 | Provenance: every number traceable to the event that made it | has (docs/provenance.md) |
| 66 | Conversion tracking to revenue (lead → signup → purchase, by post and keyword) | has (`/api/v1/conversions`, `sn_ref`, CAPI Purchase) |
| 67 | Multi-brand: several accounts and workspaces, one owner | has |
| 68 | A/B of DM flows with clicks per version and a winner called on evidence | **built today** (row 25) |
| 69 | AI replies grounded in the creator's own posts, not just a voice note | **built today** (PR gaps/posts-as-knowledge): the last 25 captions are knowledge for DM answers, linked to the post. Same PR fixes a bug: every account's DM answers called themselves The Margin |
| 70 | Thanks-for-following inside a live conversation (Part 1, method 3) | **built today** |
| 71 | Partner-only Meta events detected the day they arrive | **built today** (unknown fields logged by name) |
| 72 | Per-account risk switches, off by default, that an agent key cannot turn on | **built today** (follower feed) |
| 73 | Self-hosted, no per-contact pricing, agent API (REST, MCP, CLI) | has |
| 74 | Send-hours window for follow-ups (do not DM at 3 a.m. their time) | **built today** (row 21) |

Grand total, 74 rows: **has 56**, **built today 9** (21, 25, 58, 68, 69, 70, 71, 72, 74), **partial 4**
(22, 34, 47, 59), **missing 2** (48, 57), **impossible officially 3** (9, 10, 37; 10 has a built
workaround).

---

## Part 3: what was built today (PRs open on RabHanz/slipnote, not merged)

| PR branch | Rows | What | Checked how |
|---|---|---|---|
| gaps/follow-to-dm | 10, 70, 71, 72 | Thanks-for-following sweep (`lib/follow/thanks.ts`, every 5 min in the worker, seeded by the follow gate); the unofficial new-follower feed (`NewFollower`, 3 capabilities, Settings card with the hand queue; refused while the switch is off; an agent key can never switch it on); unknown webhook fields logged by name. Migration `20261209090000_follow_to_dm` | 10 unit tests; the sweep's query run on a scratch Postgres, which caught a bug (Prisma's `NOT { true }` dropped never-asked people) |
| gaps/rewind | 58 | "Also answer comments already there (last 7 days)" per campaign. Migration `20261209100000_campaign_rewind` | unit tests; migration applied on scratch Postgres |
| gaps/ab-winner | 25, 68 | People and clicks per DM version from the spine; winner at 95% with 30+ people a side | unit tests; the SQL run on seeded events in scratch Postgres |
| gaps/posts-as-knowledge | 69 | Last 25 captions as knowledge for smart DM answers; brand bug fixed | unit test with a stub model |
| gaps/send-hours | 21, 74 | Follow-ups only between two hours in a chosen zone; skipped if that is past the window. Migration `20261209110000_follow_up_send_hours` | unit tests; migration applied on scratch Postgres |

Not done: nothing was tried against Instagram (no live account touched), nothing deployed, nothing
switched on for any account. @rabeehanzla stays as it is; the unofficial switch is off by default and
the Library card asks the Director separately about each risky switch. The three migrations touch
different columns and apply in any order.

## Next, in funnel order

1. Merge and deploy the five PRs (root disk permitting), then turn on thanks-for-following for one
   account that is not flagged and watch a week.
2. Contacts as a full table with filters (row 34).
3. App Review for `human_agent` (row 48): a Meta submission, the Director's call.
4. Ask Meta for the follow and share-to-story beta (rows 9, 10): needs a Meta partner contact.
