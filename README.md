<div align="center">

<img src="public/slipnote-mark.svg" width="56" alt="">

# Slipnote

Self-hosted Instagram comment-to-DM automation that knows which post, keyword and person every lead and sale came from.

[![License: FSL-1.1-MIT](https://img.shields.io/badge/License-FSL--1.1--MIT-black.svg)](LICENSE.md)
[![Built with Next.js](https://img.shields.io/badge/Next.js-16-black.svg)](https://nextjs.org)

</div>

Someone comments `LINK` on your reel, and they get a DM with your link a second later. That is the whole idea. Slipnote watches the comments on your Instagram posts, and when a comment matches a keyword you set, it sends that person a private reply through the official Meta API. You can also post a public reply under the comment at the same time.

ManyChat does this and charges a monthly fee. Slipnote is free, runs on your own infrastructure with no seat limits and no plan caps, and traces each person from their comment to the sale on your own site.

> **Slipnote is self-hosted. You deploy your own copy.**
>
> Instagram automation runs against *your* Meta app, and Meta ties that app to a domain and a webhook URL you control. So a working instance means: your fork deployed, your domain pointed at it, your Meta app created, and your webhook registered. [docs/setup.md](docs/setup.md) walks through all of it.

## Why this exists

Comment-to-DM is one feature, but every tool that offers it wants a recurring subscription for it. The actual work is a webhook, a keyword match, and one API call to Meta. That does not need to cost anything to run for a single account.

Slipnote is built around Meta's official Instagram private replies. It does not scrape, it does not automate a browser, and it never asks for an Instagram password. That keeps your account inside Meta's rules, which matters if you care about not getting flagged.

## What it does

**Answers.** A keyword in a comment, a DM, a Story reply, a Story mention, a comment during a Live, an `ig.me` link or
a click on an ad starts a campaign. The person gets a public reply under their comment and a DM: text, up to three
link buttons, files, cards, quick replies, a follow gate, an email or phone question, and follow-ups inside
Instagram's 24-hour window. Typos in the keyword still match. Smart replies can answer a sentence or a question in
your own voice, with your approval on the first ones.

**Keeps to Meta's rules for you.** One private reply per comment, 750 an hour per account with the overflow queued,
the 24-hour window enforced on every send, and nothing ever sent to someone who did not write first.

**Knows where every lead came from.** This is the part the paid tools do not have. Every comment, reply, DM, tap,
follow check, click and captured email is one event on a single chain, tied to the post, the keyword, the campaign,
the partner link and the UTM tags, and to one person across your accounts. Each link carries that person's own
handle, so a click is theirs and Instagram's link-preview fetch is not counted as one. When your site reports a
lead or a sale back, it lands on the reel and the keyword that started it: the funnel shows comments, replies, DMs,
clicks, emails, leads and revenue per post, per keyword, per campaign and per partner. Webhooks carry the whole
chain. [docs/provenance.md](docs/provenance.md) has the model and the payloads.

**Tells you the truth about the connection.** Settings asks Instagram, when you open it, whether it accepts your
sign-in and is sending your comments and messages, and shows when something last arrived: proven, not proven yet, or
not working, with the next step.

**Runs with or without you.** Everything you can do in the app, an agent can do through the REST API (`/api/v1`),
MCP (`/mcp`) or the `slipnote` CLI, with scoped keys, a hold on anything that sends or deletes until you confirm it,
and a log of what each agent changed. It installs as an app on your phone and can notify you when a reply fails.

**Is yours.** Several Instagram accounts in one workspace, teammates with roles, an inbox, a delivery log with the
reason for every skip and failure, CSV export, HubSpot, Google Sheets and Meta's Conversions API, on your own server.

### Everything, from the code

This list is written from the code and checked by the tests, so it cannot fall behind.

<!-- generated:capabilities:start (npm run readme) -->
94 capabilities, each one available in the app, over REST (`/api/v1`), over MCP (`/mcp`) and in the `slipnote` CLI:

- **Campaigns** (10): List campaigns (`list_automations`); Read one campaign (`get_automation`); Create a campaign (`create_automation`); Change a campaign (`update_automation`); Delete a campaign (`delete_automation`); Restore a deleted campaign (`restore_automation`); Recently deleted (`list_deleted_automations`); Draft a campaign from a sentence (`draft_automation`); Import campaigns (`import_automations`); Upload a file (`upload_media`).
- **Insights** (9): Dashboard numbers (`get_stats`); What happened (`get_summary`); List keywords (`list_keywords`); Funnel by post, keyword, campaign, partner or link (`get_funnel`); One person's journey (`get_journey`); The event trail (`list_events`); Report a conversion (`record_conversion`); Report a refund (`refund_conversion`); Post performance overview (`get_overview`).
- **Accounts** (12): Is this account really connected? (`check_connection`); List Instagram accounts (`list_accounts`); Read account settings (`get_account`); Change account settings (`update_account`); Reconnect comment delivery (`resubscribe_account`); Link to connect an account (`get_connect_link`); Disconnect an account (`disconnect_account`); Instagram profile (`get_profile`); List posts (`list_posts`); New followers to welcome by hand (`list_new_followers`); Report new followers (`add_new_followers`); Mark a new follower welcomed (`mark_new_follower`).
- **Inbox** (6): List conversations (`list_conversations`); Read a conversation (`get_conversation`); Pause automation or assign a person (`update_conversation`); Send a DM reply (`send_dm`); Replies waiting for an OK (`list_smart_replies`); Approve or reject a reply (`review_smart_reply`).
- **People** (10): Find people (`list_contacts`); Export people as CSV (`export_contacts`); List captured emails and phones (`list_leads`); A person's whole record (`get_person`); Undo a merge of two people (`split_person`); People waiting on you (`list_escalations`); Answer a person who is waiting on you (`answer_escalation`); Set an escalation aside (`dismiss_escalation`); What is remembered (`list_memory`); Forget, withhold or release a memory row (`update_memory`).
- **Activity** (2): Message log (`list_logs`); Health check (`get_diagnostics`).
- **Broadcasts** (2): List broadcasts (`list_broadcasts`); Send a broadcast (`send_broadcast`).
- **Team** (6): Team members (`list_members`); Invite a team member (`invite_member`); Change a member's role (`update_member_role`); Remove a member or invitation (`remove_member`); Integrations (`get_integrations`); Change integrations (`update_integrations`).
- **Agents** (13): Proposals waiting for a confirm (`list_holds`); Confirm a held action (`confirm_hold`); Cancel a held action (`cancel_hold`); What agents did (`list_agent_activity`); API keys (`list_api_keys`); Make an API key (`create_api_key`); Revoke an API key (`revoke_api_key`); Webhook endpoints (`list_webhooks`); Add a webhook endpoint (`create_webhook`); Change a webhook endpoint (`update_webhook`); Remove a webhook endpoint (`delete_webhook`); Webhook delivery log (`list_webhook_deliveries`); Send a test event (`test_webhook`).
- **Notifications** (6): Notification settings (`get_notification_preferences`); Change notification settings (`set_notification_preferences`); Devices that get notifications (`list_notification_devices`); Sign a device up for notifications (`add_notification_device`); Stop notifications on a device (`remove_notification_device`); Send a test notification (`send_test_notification`).
- **Knowledge** (15): What an account knows (`list_knowledge`); Give an account something to know (`add_knowledge`); Read a knowledge source again now (`refresh_knowledge`); Remove a knowledge source (`remove_knowledge`); The procedures an account follows (`list_skills`); Teach an account a procedure (`add_skill`); Let a waiting skill go live (`accept_skill`); Remove a skill (`remove_skill`); The tools an account's replies may ask for (`list_tools`); Let an account's replies use a tool (`add_tool`); Turn a tool on or off (`enable_tool`); Remove a tool (`remove_tool`); Run a tool a reply asked for (`call_tool`); Ask an account a question, as a dry run (`test_answer`); Draft an account's setup in one step (`setup_account`).
- **Posts** (3): What a post is about (`get_post_brief`); Correct what a post is about (`correct_post_brief`); Read a post again now (`read_post`).

**Events recorded on the spine** (24): `comment.received`, `comment.matched`, `message.received`, `message.matched`, `reply.sent`, `dm.sent`, `dm.failed`, `dm.skipped`, `button.tapped`, `follow.confirmed`, `follow.missing`, `slip.issued`, `link.previewed`, `link.clicked`, `lead.captured`, `conversion.recorded`, `conversion.refunded`, `message.sent`, `escalation.opened`, `escalation.answered`, `tool.called`, `tool.held`, `person.merged`, `person.split`.

**Signed webhook events** (20): `comment.received`, `comment.matched`, `dm.sent`, `dm.failed`, `lead.captured`, `link.opened`, `conversion.recorded`, `conversion.refunded`, `message.received`, `message.sent`, `escalation.opened`, `escalation.answered`, `memory.written`, `memory.updated`, `person.merged`, `person.split`, `tool.called`, `tool.held`, `knowledge.changed`, `skill.changed`.
<!-- generated:capabilities:end -->

## How it works

1. Someone comments on your Instagram post or reel, or DMs you, or replies to your Story.
2. Meta sends a webhook to your Slipnote instance. A sweep also reads recent comments, so one that Meta failed to deliver is still answered.
3. Slipnote records the comment with its post, and checks the text against your active campaigns.
4. On a keyword match, it queues a job.
5. A background worker sends the public reply and the private reply, each recorded as an event on the same chain.
6. The link in the DM carries that person's handle. A click, and whatever your site reports back, joins the chain.

The web app receives the webhook and serves the dashboard. A separate worker process does the sending, because the send has to survive rate limits and retries. Both talk to the same Postgres and Redis.

## Quick start

You need a few free accounts before anything works: a Meta developer app, a Resend account (or any SMTP server) for login emails, and somewhere to host. Either Vercel for the web app with a small always-on machine for the worker, Postgres and Redis, or one server running everything from `docker-compose.dokploy.yml` ([docs/deploy-dokploy.md](docs/deploy-dokploy.md)). The Instagram account you connect has to be a Business or Creator account, not a personal one.

The honest version: the code deploys in minutes, but the Meta app setup is the part that takes real time. Read [docs/setup.md](docs/setup.md) before you start. It is the single setup guide, covering hosting, your domain, the environment, and every Meta wrong turn so you do not have to find them yourself.

### Deploy the web app

This is the part people skip. There is no shared instance to join — the button below creates *your* deployment, on *your* domain, which is the only thing your Meta app is allowed to talk to.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/RabHanz/slipnote)

### Run it locally

```bash
git clone https://github.com/RabHanz/slipnote.git
cd slipnote
npm install
cp .env.example .env      # then fill in the values, see docs/setup.md
docker-compose up -d      # starts Postgres and Redis
npm run db:migrate
npm run dev               # web app on http://localhost:3000
npm run worker            # in a second terminal, this sends the DMs
```

Two processes, always. `npm run dev` serves the app and receives webhooks. `npm run worker` is what actually sends the messages. If comments come in and no DM ever arrives, the worker is the first thing to check.

Full environment variables and the production layout are in [docs/setup.md](docs/setup.md). Checks: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run spine:check` against a scratch Postgres. An instance first set up as OpenReply: [docs/migrations/rename-database.md](docs/migrations/rename-database.md).

## Set it up with your AI assistant

If you use Claude Code, Cursor, or a similar tool, the Meta setup is a lot faster with an assistant driving it. There is a ready-made prompt in the [Set it up with an AI assistant](docs/setup.md#set-it-up-with-an-ai-assistant) section of the setup guide. Paste it into your assistant inside a clone of this repo, hand over your keys as it asks, and it will walk you through connecting Instagram and going live.

## Tech stack

- Next.js 16 and React 19 for the web app and API routes
- Prisma 7 with PostgreSQL
- BullMQ on Redis for the send queue and the worker
- Auth.js (NextAuth) with email magic links through Resend
- Tailwind CSS for the interface
- The official Instagram API, with Instagram Login or Meta's newer Unified Login (new Meta apps get the second)

For the complete stack — application libraries, the two runtime processes, and the free services this runs on (Vercel, Neon, Redis Cloud, an Oracle Cloud always-free VM for the worker, Resend, Meta) — see [docs/stack.md](docs/stack.md).

## Contributing

Issues and pull requests are welcome. If you hit a Meta quirk that is not in the setup guide, a PR that documents it is worth as much as a code fix, because that is where everyone loses time.

See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

## License

Slipnote is free to read, run, change and self-host under the Functional Source License ([LICENSE.md](LICENSE.md)). The one thing it does not allow is selling Slipnote, or a copy of it, as a competing product or service. Each version becomes MIT two years after its release. Some files also carry MIT notices, kept in [LICENSE-MIT](LICENSE-MIT) as that licence requires.
