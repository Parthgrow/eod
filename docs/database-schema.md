# Database schema

All data lives in **Vercel KV** (Redis). This file is the source of truth for
every key we store — **keep it updated whenever the schema changes.** The key
builders themselves live in `lib/kv-keys.ts`.

> **Sessions are not in KV.** A signed JWT (`eod_session`, an httpOnly cookie)
> carries `{ userId, email, orgId }`. See `lib/session.ts`.

_Last updated: 2026-12-22 (workspaces: create, invite links, switch; EOD/EOW per workspace)_

## Conventions

- `{userId}` — a UUID.
- `{orgId}` — a workspace id: `personal:{userId}` (everyone's own), an email **domain** for a company workspace (`finaxle.com`), or `ws_{random}` for a workspace someone created.
- `{date}` — `YYYY-MM-DD` (UTC calendar day).
- **Types:** `string`, `hash`, `set`, `zset` (sorted set), `json` (a JSON blob stored via `kv.set`).

---

## Users & accounts

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `eod:user:by-email:{email}` | string | `userId` | Look up a user id by email (login) |
| `eod:user:{userId}` | hash | `{ id, email, orgId, createdAt }` | The user record; `orgId` = their last-used workspace (where sign-in lands) |
| `eod:account:{providerId}:{userId}` | hash | `{ passwordHash }` | Auth credentials per provider (`credentials` today) |

## MCP tokens

Personal access tokens for the MCP server (`/api/mcp`, see the README). A token
is `eod_` + 32 random bytes (base64url). **Only its SHA-256 is stored**; the raw
token is shown to the user once. At most 10 per user. Revoking deletes both rows.
Key builders: `mcpTokenKey`, `userMcpTokensKey`; logic in `lib/mcp/auth.ts`.

A token is **bound to the workspace it was created in** (`orgId`). If its owner
leaves that workspace the token stops working (with a message saying so).
Tokens made before workspaces existed have no `orgId` and follow the owner's
last-used workspace; recreate one to bind it.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `eod:mcp:token:{sha256}` | json | `{ userId, tokenId, orgId? }` | Look up who a presented token belongs to, and which workspace it works in |
| `eod:user:{userId}:mcp_tokens` | hash | `tokenId → { id, name, hint, hash, createdAt, orgId? }` | A user's tokens, for listing and revoking; `hint` = first 8 chars |

## Organizations & membership

An organization is a workspace, and a user can belong to many. There are three
kinds of id:

- `personal:{userId}` — everyone's own workspace, created on first sign-in. It
  can't be shared, renamed or left.
- the email **domain** (`acme.com`) — the company workspace. Anyone who signs in
  with that domain joins it automatically (public domains like gmail.com never
  get one). The first person in is its admin.
- `ws_{random}` — a workspace someone created with **Create workspace**. The
  creator is its admin; others join through invite links, with any email.

All membership changes go through `lib/workspaces.ts` (the only writer of the
rows below). The session cookie names the workspace you're in; every request
checks you're still a member of it (`lib/dal.ts`), so removing someone takes
effect on their next request.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}` | hash | `{ id, kind, domain, name, autoJoinDomain?, createdAt, createdBy }` | The workspace; `kind` = `team` \| `personal`; `domain` is `""` for created workspaces |
| `org:{orgId}:members` | set | `userId…` | Index: org → its users |
| `org:{orgId}:member:{userId}` | hash | `{ userId, orgId, role, joinedAt }` | Membership "row"; `role` = `admin` \| `member` |
| `eod:user:{userId}:orgs` | set | `orgId…` | Index: user → their workspaces (feeds the switcher) |

**Roles.** The member who creates an org is its `admin`; everyone else joins
as `member`. Rows written before roles existed read as `member` (the migration
makes each org's creator its admin). What each role may do lives in one table,
`lib/permissions.ts`; today both roles may create, edit, archive and reorder
boards and create invite links, and only admins may rename the workspace,
change roles, remove members or revoke other people's links. A workspace always
keeps at least one admin. The role is read from this row on each check (not from the session
cookie), so a change applies immediately.

## Invite links

A link to join a workspace: `/join/inv_{43 base64url chars}`. Like MCP tokens,
**only the SHA-256 is stored** and the raw link is shown once. Any member can
make one (not for personal workspaces); it lasts 7 days by default (1–30),
has unlimited uses unless `maxUses` is set, and can be revoked. At most 20
active links per workspace. Logic in `lib/invites.ts`, status rules in
`lib/invite-rules.ts`.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `eod:invite:{sha256}` | json | `{ id, orgId, createdBy, expiresAt, maxUses? }` | Look up a presented link. TTL = until 30 days after it expires |
| `eod:invite:{sha256}:uses` | string (counter) | number | How many people joined with it; `INCR` then roll back if over `maxUses` |
| `org:{orgId}:invites` | hash | `inviteId → { id, hash, hint, createdBy, createdAt, expiresAt, maxUses?, revokedAt? }` | The workspace's links, for listing and revoking |

A link's status is `revoked` (has `revokedAt`), else `expired`, else `used_up`,
else `active`. Opening a link for a workspace you're already in doesn't use it up.

## Boards

Boards are **data, per org**. A board definition (`Board` in `lib/boards.ts`)
holds its title, URL slug, ticket prefix, columns, the column new tickets start
in, its own fields, and which side-panel features it has.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:boards` | zset | member `boardId`, score = tab position | The org's boards, in tab order |
| `org:{orgId}:board:{boardId}:def` | json | `{ id, slug, title, prefix, prefixAliases?, columns: [{ id, label }], initialStatus, fields: FieldDef[], features: { conversation, payloads }, version, createdAt, createdBy?, updatedAt, archivedAt? }` | One board definition |
| `org:{orgId}:boards_lock` | string (60s TTL) | random token | Held while a board change is saved, so two changes can't race (e.g. both take the same slug) |

**Ids never change; names do.** `boardId`, column ids, field ids and select
option ids are set once and stored on tickets. Titles, slugs, prefixes and
labels can change freely. Earlier prefixes stay in `prefixAliases`, so an old
id like `SUP-42` keeps resolving.

**Orgs without stored boards.** Until an org creates or edits a board, it has
no `org:{orgId}:boards` key and reads the **original four** boards from
`lib/board-templates.ts` (`LEGACY_BOARDS`: `api`, `support`, `general`, `los`,
with the same ids, columns and prefixes as before). This is computed on read —
nothing is written — so the code works before any migration has run:
- a **team** org (or one with no org record) gets all four, as before;
- a **personal** org gets General, plus any original board it already has
  tickets on.

**New boards** start from a template in `lib/board-templates.ts` (Kanban,
Support desk, Pipeline, Tagged, Blank) via `/boards/new`, `POST /api/boards` or
the `create_board` MCP tool. The URL slug and ticket prefix are derived from the
title and made unique unless given; slugs and prefixes (current and earlier)
are unique per org. Creating the first board stores the org's original boards
first, so they keep their tab positions.

**Editing a board** (`/board/{slug}/settings`, `PATCH /api/boards/{slug}`, the
`update_board` MCP tool) sends a list of operations (`BoardOp` in
`lib/board-ops.ts`) plus the `version` the editor loaded; a stale version gets
a 409 instead of overwriting someone else's change. Rules:
- Renaming a board, column, field or select option only changes its label —
  no ticket is rewritten.
- Changing the prefix keeps the old one in `prefixAliases`; prefixes (current
  and earlier) can't be reused by another board.
- Removing a column requires a column to move its tickets to; the tickets are
  moved first (batched), then the board is saved. A ticket whose status isn't
  a column (e.g. written by someone mid-removal) shows in the board's start
  column and is repaired on its next edit, so it can never disappear.
- A new required field applies to new tickets; editing an older ticket doesn't
  force it unless that field is being edited.
- Fields are archived, not deleted (values stay on tickets; restore brings them
  back). A field's type can't change — archive it and add a new one. Removing a
  select option leaves tickets that had it showing no value.
- Archiving a board hides it and its tickets (pages, API, MCP); nothing is
  deleted, and `/boards` can restore it. The last active board can't be archived.
- Tab order is the zset score; `/boards` (or `PUT /api/boards/order`) reorders.

**Fields** (`FieldDef`): `{ id, label, type, required?, archivedAt? }` where
`type` is `text`, `select` (`options: [{ id, label }]`), `tags` (multi-select;
optional `defaults`), `member` (a userId) or `project` (a projectId). Archived
fields are hidden from forms and cards; tickets keep their values. Field ids
can't reuse a built-in ticket property name.

## Tickets

A **ticket** is the atomic card; it lives on one board, scoped to the org.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:board:{boardId}:tickets` | set | `ticketId…` | Index of a board's tickets |
| `org:{orgId}:board:{boardId}:ticket:{id}` | json | `{ id, boardId, title, description?, status, priority?, assigneeId?, fields?, createdAt, updatedAt, createdBy }` | A single ticket |
| `org:{orgId}:board:{boardId}:seq` | string (int) | last issued number | Counter behind the human ticket id (`SUP-42`) |
| `org:{orgId}:board:{boardId}:ticket_meta` | hash | `{id}:n` number, `{id}:m` message count, `{id}:p` payload count | Per-ticket number + counters, kept out of the ticket JSON |
| `org:{orgId}:board:{boardId}:ticket_numbers` | hash | `number → ticketId` | Look a ticket up by its number |
| `org:{orgId}:board:{boardId}:ticket:{id}:messages` | hash | `messageId → { id, ticketId, kind: "request"\|"response", body, authorId, authorEmail, createdAt, editedAt? }` | The ticket's conversation (sorted by `createdAt` in the app) |
| `org:{orgId}:board:{boardId}:ticket:{id}:payloads` | hash | `payloadId → { id, ticketId, request: { body, method?, url? }, response: { body, status? }, createdBy, createdAt, updatedAt? }` | API request/response pairs (sorted by `createdAt` in the app) |
| `org:{orgId}:board:{boardId}:tags` | hash | `tagId → { id, name, createdAt, createdBy? }` | Tag list of the LOS board's original tags field (field id `tags`) |
| `org:{orgId}:board:{boardId}:field:{fieldId}:tags` | hash | same as above | Tag list of any other tags field |
| `org:{orgId}:board:{boardId}:highlights:{userId}` | zset | member `ticketId`, score = highlighted-at (ms) | One user's highlighted cards on the board: at most 10, personal (teammates never see them, the ticket JSON never changes), ids of deleted tickets pruned on read |

Properties on a ticket:
- **`title`** — required, editable.
- **`description`** — optional freeform text; absent when blank (an empty edit
  removes the key rather than storing `""`).
- **`status`** — one of the board's column ids.
- **`priority`** — optional; one of `p1`, `p2`, `p3`. An empty value removes the key.
- **`assigneeId`** — optional; an org member's userId (shown on the card as the part before `@`).
- **`fields`** — the board's own field values, keyed by field id; absent / blank
  values are left out. `text` → string, `select` → option id, `tags` → tag ids
  (in list order), `member` → userId, `project` → projectId.
- **`createdBy`** — userId who created it (set from session; **not** shown in the UI).

> **Older tickets (no migration needed).** Tickets written before boards became
> data keep their field values at the top level: `provider` (api), `projectId`
> (general), `tags` (los). The original boards use exactly those names as field
> ids, so `normalizeTicket()` (`lib/tickets.ts`) moves any top-level value whose
> key is one of the board's field ids into `fields` when a ticket is read. Every
> write stores the new shape, so tickets convert as they are edited. The
> migration script converts the rest in one go (optional).

> **Legacy priority values.** Support tickets created before priority became
> universal hold `low` / `medium` / `high`. They still display and still filter;
> the card editor keeps the old value selectable so an unrelated edit can't
> silently drop it. Nothing migrates them automatically — map them to
> `high→p1`, `medium→p2`, `low→p3` if you want them normalised.

**Ticket number (`SUP-42`).** A ticket's number is assigned on create, and
lazily the first time an older ticket is listed (oldest first) — only
`ticket_meta` / `ticket_numbers` are written, never the ticket JSON. The first
writer of `{id}:n` wins (`HSETNX`), so concurrent loads can't double-number a
ticket; a lost race just leaves a gap in the sequence.

**Tags (multi-select fields).** A `tags` field's list is seeded with the
field's `defaults` via `HSETNX` the first time it is read (the LOS board's
`Richpay`, `Richman`, `Kuberloan`). Users add more from the board. A tag's `id`
is its lowercased, dashed name (`Rich Pay` → `rich-pay`), which keeps names
unique per field. Limits: 50 tags per field, 10 per ticket per field, 30
characters per name.

**Moving a ticket to another board (not built yet; the model is ready for
it).** Ticket ids are global, numbers are per board, and nothing outside the
ticket's own keys refers to its board. A move would: rename the ticket's JSON,
`:messages` and `:payloads` keys to the target board; move its `ticket_meta`
entries; swap it between the two `:tickets` index sets; give it a number on the
target board; map its status (a target column) and its `fields` (target field
ids; values with no match kept under a `detachedFields` key); and record
`ticketId → boardId` in an org-level hash (`org:{orgId}:ticket_boards`) that
`SUP-42`-style lookups check after resolving the old board's
`ticket_numbers`, so old ids keep working.

**Conversation and payloads** are per-board features (`features` on the board;
Support has both, API integrations has payloads only) shown in the ticket side
panel. They are hashes keyed by item id so one item can be edited or deleted
atomically. Limits: 200 messages / 50 payloads per ticket, 100KB per payload
body. Messages are author-only edit/delete; payloads can be edited by any org
member. Deleting a ticket deletes its messages, payloads, number and counters.

## Activity events

An append-only record of what happened (`lib/events/`): ticket created /
moved / assigned / priority / title-description edits / field changes /
deleted, messages and payloads added, EODs saved, boards created and changed.
It is an **audit trail, not the source of truth** — tickets, boards and EODs
keep their own keys. It powers the ticket **History** tab, the
`list_activity` MCP tool, and AI features that need "what happened yesterday"
(the daily digest first).

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:events:{YYYY-MM-DD}` | zset | member `DomainEvent` (json), score = `at` (ms) | Everything in one org on one UTC day. 90-day expiry. Time-range reads cover 1–2 keys |
| `org:{orgId}:ticket:{ticketId}:history` | list | `DomainEvent` (json), newest first, capped at 200 | One ticket's history. Keyed by ticket id only, so it survives a future move between boards. Expires 30 days after the ticket is deleted |

Every event: `{ id, v: 1, at, orgId, actor: { userId, via: "web" | "mcp" | "system" }, type, … }`.
`via` says whether a person in the app or an agent over MCP made the change.
Ticket events carry `ticket: { id, boardId, title }` (the title at the time),
and status events also the column names at the time (`fromLabel` / `toLabel`),
so history stays readable after renames, column removals and deletions.

Rules:
- **Written by the stores, after the change is saved** (`tickets-store`,
  `boards-store`, `eod`), in one pipelined KV request. Routes and MCP tools
  can't forget to log, and every path is covered.
- **Best-effort:** if recording fails, the error is logged and the change still
  succeeds.
- **Shape is a contract:** new event types and optional fields can be added;
  an existing field's meaning never changes (bump `v` instead).
- **Recorded from the deploy onward.** There is no history before that; older
  tickets simply have an empty History until they change.
- Message / payload edits and deletes aren't recorded (noise); add them if a
  feature needs them.

## AI

Per-workspace AI settings, stored AI outputs ("artifacts"), and a usage tally
(`lib/ai/`, design in `docs/ai-architecture.md`).

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:ai:settings` | hash | `{ enabled, timezone, digestHour, monthlyBudgetUsd }` | AI on/off (**off by default**), the workspace's time zone and digest hour (default `Asia/Kolkata`, 9), monthly budget (default $10) |
| `org:{orgId}:ai:artifact:{feature}:{periodKey}` | json | `Artifact` (`lib/ai/feature.ts`): `{ feature, period, status: ok \| fallback \| skipped, output, error?, model?, usage?, costUsd?, promptVersion, inputHash, trigger, requestedBy?, createdAt, durationMs }` | One feature's output for one period (e.g. `digest.daily` for `2026-12-10`) |
| `org:{orgId}:ai:artifacts:{feature}` | zset | member `periodKey`, score = period start (ms) | Index of a feature's outputs, newest last |
| `org:{orgId}:ai:usage:{YYYY-MM}` | hash | `calls`, `inputTokens`, `outputTokens`, `costMicros`, and `{feature}:calls` / `{feature}:costMicros` | Estimated model spend per UTC month (list prices); the budget check reads it. 400-day expiry |
| `ai:lock:{orgId}:{feature}:{periodKey}` | string (5 min TTL) | random token | Held while one feature runs for one workspace + period, so it never runs twice at once |

Rules:
- AI features run only when the workspace has AI **on**. Turning it on or off
  is recorded as an `ai.settings_changed` activity event.
- Every output is stored with its status. `fallback` (no API key, over budget,
  refused, invalid answer, provider error — the reason is in `error.code`) and
  `skipped` (nothing to summarise) outputs are built from the facts without a
  model, so a feature always has something to show.
- Re-running a feature for a period returns the stored output unless forced.

## Projects

Normalized entities that tickets reference by id (from `project` fields, e.g. the general board's Project).
Created inline from the ticket form or on the `/projects` page; names are unique
per org (case-insensitive).

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:projects` | set | `projectId…` | Index of the org's projects |
| `org:{orgId}:project:{id}` | json | `{ id, orgId, name, createdAt, createdBy }` | A project |

## End-of-day (EOD) entries

Entries are authored per-user per-day **per workspace**, and surfaced to the
whole workspace. Today's and yesterday's entries are freely editable (upsert);
anything older is write-once.

**Legacy keys.** Entries written before workspaces live at
`eod:user:{userId}:entry:{date}` (no workspace in the key). They are still read,
but only in the workspace their `orgId` field names, so an old EOD never shows up
in a newly joined workspace. New writes always use the `org:` keys. No migration
is needed.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:eod:{userId}:{date}` | json | `{ userId, authorEmail, orgId, date, content, createdAt, updatedAt }` | One person's EOD for one day in one workspace |
| `org:{orgId}:eod_dates:{userId}` | zset | member `date`, score `YYYYMMDD` | Index of a user's own entries in that workspace |
| `eod:user:{userId}:entry:{date}` | json | same | Legacy (read-only); see above |
| `eod:user:{userId}:entry_dates` | zset | member `date`, score `YYYYMMDD` | Legacy index (read-only) |
| `org:{orgId}:eod_index` | zset | member `{date}#{userId}`, score `YYYYMMDD` | The org-wide feed (all members) |

## End-of-week (EOW) entries

Weekly rollups, one per user per ISO week (`YYYY-Www`, Mon–Sun UTC). Always an
upsert — no write-once lock. `POST /api/eow` accepts two callers:

- **Agent** (`x-api-key: AGENT_API_KEY` header) — `orgId`/`userId` from the
  request body, `generatedBy: "agent"`. The intended long-term path once
  summarization is automated.
- **Session** (logged-in user, cookie auth) — `orgId`/`userId` from the
  session, same trust model as `/api/eod`, `generatedBy: "manual"`. This is
  the v1 stand-in: the `/eow` page lets a user write their own current- and
  previous-week summary until the agent is wired up. The org-wide feed on
  `/eow` (`EowList`) stays read-only regardless of origin.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:eow:{userId}:{weekKey}` | json | `{ userId, authorEmail, orgId, weekKey, startDate, endDate, content, sourceDates, generatedBy: "agent" \| "manual", createdAt, updatedAt }` | One person's EOW for one ISO week in one workspace |
| `org:{orgId}:eow_weeks:{userId}` | zset | member `weekKey`, score `YYYYMMDD` (of `startDate`) | Index of a user's own EOW entries in that workspace |
| `eod:user:{userId}:eow:{weekKey}` / `eod:user:{userId}:eow_weeks` | json / zset | same | Legacy (read-only), same rule as EOD |
| `org:{orgId}:eow_index` | zset | member `{weekKey}#{userId}`, score `YYYYMMDD` (of `startDate`) | The org-wide feed (all members) |

`sourceDates` is the set of that user's EOD dates in the same workspace falling
within the week — stamped by the agent write for traceability back to the
underlying EODs.

---

## Migrations

Workspaces need **no migration**: existing orgs, members and EODs keep working
as they are, and the legacy EOD/EOW keys are read in place (see above).

`scripts/migrate-boards.ts` (one-off, idempotent; **dry run by default**):

```
npx tsx --conditions=react-server --env-file=.env scripts/migrate-boards.ts          # dry run
npx tsx --conditions=react-server --env-file=.env scripts/migrate-boards.ts --apply  # write
```

Per org it stores the boards the org currently sees, makes the org's creator
its admin if it has none, and rewrites old-shape tickets into `fields`. The app
does not depend on it (reads handle both shapes), so it can run any time after
deploying. Old keys are never deleted.

## Relationships

```
Organization  ─ org:{orgId}
   ├─ members ──────< User           eod:user:{userId}   (many-to-many; .orgId = last used)
   ├─ invites ──────< Invite link    eod:invite:{sha256}
   ├─ boards ───────< Board          org:{orgId}:board:{boardId}:def
   │                   └──< Ticket    org:{orgId}:board:{boardId}:ticket:{id}
   ├─ projects ─────< Project        org:{orgId}:project:{id}   (ticket.fields[projectField] →)
   ├─ eod_index ────< EOD Entry      org:{orgId}:eod:{userId}:{date}
   │                                 (authored per-user per-workspace)
   ├─ events ───────< Event          org:{orgId}:events:{day}  (+ per-ticket history)
   ├─ ai ───────────< AI output      org:{orgId}:ai:artifact:{feature}:{period}  (+ settings, usage)
   └─ eow_index ────< EOW Entry      org:{orgId}:eow:{userId}:{weekKey}
                                     (agent-written, rolls up that week's EOD entries)
```
