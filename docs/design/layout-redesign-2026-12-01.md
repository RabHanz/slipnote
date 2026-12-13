# Slipnote layout redesign (1 Dec 2026)

The rebrand (PR 1) changed colour and type and kept the old skeleton: a
9-item left sidebar, six equal stat boxes over three panels, a left form beside a big
black phone, and the same broadcast form. Someone who knew the old app recognised it at a
glance. This pass changes the structure. Tokens, the mark, entitlements and the data layer
are untouched.

## Navigation: before and after

| Before (sidebar, 9 items) | After |
|---|---|
| Dashboard | **Today** (`/dashboard`) |
| Overview (post insights) | **Keywords** › Post reach (`/overview`) |
| Campaigns | **Keywords** › Keywords (`/campaigns`) |
| Inbox | **Conversations** › Inbox (`/inbox`) |
| DM Logs | **Conversations** › Delivery log (`/logs`) |
| Leads | **People** (`/leads`) |
| Broadcasts | **Send** (`/broadcasts`) |
| Settings | account menu (top right) |
| Diagnostics | account menu (top right) |
| (none) | account menu: Integrations, Sign out |

Five sections across a masthead on desktop; a five-tab bar at the thumb on phones. A
section with two pages shows them as a pair of tabs on the title row. Every route still
exists, so old links keep working. The map lives in `components/app-nav.ts`.

## Screens

- **Today**: one sentence says what happened this week (comments matched, notes sent,
  links opened, emails back). "Needs you" lists only things with an action: replies
  waiting for approval, failed notes, a token close to expiry, a webhook not subscribed,
  no keyword listening. A 14-day bar chart with a scale, day labels and failed notes
  stacked in vermilion replaces the old 7-day chart that rendered as flat lines (its bars
  had percentage heights inside an unsized flex column). On phones, "Needs you" comes
  right after the sentence.
- **Keyword builder**: the campaign reads as a sentence at display size, "When someone
  comments FRIDGE on this post, reply … and send …"; each blank jumps to its field. The
  preview is one sheet of slips (the comment and public reply on paper, the DM as an ink
  note) in place of the 640 px black phone with tabs. Phones fold the preview and keep
  "Start listening" at the thumb.
- **Keywords list**: a ruled ledger with the keyword as each row's headline, not boxed
  cards.
- **Inbox**: no boxed two-pane frame; a list where the open person is inverted to ink, a
  ruled divider, and ink/paper message slips matching the builder preview.
- **Send**: the message is written on a ruled card addressed "To …"; the reach is the
  big figure beside it and earlier sends are a ledger.
- **Sign in**: split page, the product told in one exchange on ink, the form on paper.

## How the direction was picked

Three quick comps of Today and the builder, compared against the old "before" view
and two competitors (LinkDM, CreatorFlow; ManyChat's site blocked the headless browser)
at full size and as 120 px thumbnails:

- **A, front page** (picked): masthead nav, broadsheet sentence as the lede, ruled
  "needs you" column, builder as a sentence with blanks and a slip preview.
- **B, trays**: dark icon rail plus three kanban trays. Rejected: the rail is still a
  left sidebar, and trays read as generic kanban at thumbnail size.
- **C, ledger**: one narrow column of a daily log. Rejected: leaves most of a desktop
  empty (the problem we were fixing) and hides what needs action in one line.

At thumbnail size A is the only one that shares nothing with the before view (no sidebar,
no tile grid) and nothing with the competitors, who all lead with a phone mockup on white
or black with a blue or neon accent.
