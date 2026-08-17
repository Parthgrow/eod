# Database schema

All data lives in **Vercel KV** (Redis). This file is the source of truth for
every key we store — **keep it updated whenever the schema changes.** The key
builders themselves live in `lib/kv-keys.ts`.

> **Sessions are not in KV.** A signed JWT (`eod_session`, an httpOnly cookie)
> carries `{ userId, email, orgId }`. See `lib/session.ts`.

_Last updated: 2026-11-18 (LOS & CRM board, tags)_

## Conventions

- `{userId}` — a UUID.
- `{orgId}` — an email **domain** for a team (`finaxle.com`), or `personal:{userId}` for public-domain / solo users.
- `{date}` — `YYYY-MM-DD` (UTC calendar day).
- **Types:** `string`, `hash`, `set`, `zset` (sorted set), `json` (a JSON blob stored via `kv.set`).

---

## Users & accounts

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `eod:user:by-email:{email}` | string | `userId` | Look up a user id by email (login) |
| `eod:user:{userId}` | hash | `{ id, email, orgId, createdAt }` | The user record; `orgId` = their active workspace |
| `eod:account:{providerId}:{userId}` | hash | `{ passwordHash }` | Auth credentials per provider (`credentials` today) |

## MCP tokens

Personal access tokens for the MCP server (`/api/mcp`, see the README). A token
is `eod_` + 32 random bytes (base64url). **Only its SHA-256 is stored**; the raw
token is shown to the user once. At most 10 per user. Revoking deletes both rows.
Key builders: `mcpTokenKey`, `userMcpTokensKey`; logic in `lib/mcp/auth.ts`.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `eod:mcp:token:{sha256}` | json | `{ userId, tokenId }` | Look up who a presented token belongs to |
| `eod:user:{userId}:mcp_tokens` | hash | `tokenId → { id, name, hint, hash, createdAt }` | A user's tokens, for listing and revoking; `hint` = first 8 chars |

## Organizations & membership

An organization is a workspace. `orgId` is the email **domain** for a company,
or `personal:{userId}` for public-domain / solo users.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}` | hash | `{ id, kind, domain, name, createdAt, createdBy }` | The workspace; `kind` = `team` \| `personal` |
| `org:{orgId}:members` | set | `userId…` | Index: org → its users |
| `org:{orgId}:member:{userId}` | hash | `{ userId, orgId, role, joinedAt }` | Membership "row"; `role` = `member` |
| `eod:user:{userId}:orgs` | set | `orgId…` | Index: user → their orgs (many-to-many seam) |

## Boards & tickets

Boards are **defined in code** (`lib/boards.ts`), not stored in KV — a fixed
catalog (`api`, `support`, `general`, `los`), each with its own columns and fields. A
**ticket** is the atomic card; it lives on one board, scoped to the org.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:board:{boardId}:tickets` | set | `ticketId…` | Index of a board's tickets |
| `org:{orgId}:board:{boardId}:ticket:{id}` | json | `{ id, boardId, title, description?, status, createdAt, updatedAt, createdBy, assigneeId?, projectId?, …board fields }` | A single ticket |
| `org:{orgId}:board:{boardId}:seq` | string (int) | last issued number | Counter behind the human ticket id (`SUP-42`) |
| `org:{orgId}:board:{boardId}:ticket_meta` | hash | `{id}:n` number, `{id}:m` message count, `{id}:p` payload count | Per-ticket number + counters, kept out of the ticket JSON |
| `org:{orgId}:board:{boardId}:ticket_numbers` | hash | `number → ticketId` | Look a ticket up by its number |
| `org:{orgId}:board:{boardId}:ticket:{id}:messages` | hash | `messageId → { id, ticketId, kind: "request"\|"response", body, authorId, authorEmail, createdAt, editedAt? }` | The ticket's conversation (sorted by `createdAt` in the app) |
| `org:{orgId}:board:{boardId}:tags` | hash | `tagId → { id, name, createdAt, createdBy? }` | The board's tag catalog (boards with `tags` in `lib/boards.ts` only) |
| `org:{orgId}:board:{boardId}:ticket:{id}:payloads` | hash | `payloadId → { id, ticketId, request: { body, method?, url? }, response: { body, status? }, createdBy, createdAt, updatedAt? }` | API request/response pairs (sorted by `createdAt` in the app) |

**Ticket number (`SUP-42`).** Each board has a `prefix` in `lib/boards.ts`
(`API`, `SUP`, `GEN`). A ticket's number is assigned on create, and lazily the
first time an older ticket is listed (oldest first) — only `ticket_meta` /
`ticket_numbers` are written, never the ticket JSON. The first writer of
`{id}:n` wins (`HSETNX`), so concurrent loads can't double-number a ticket;
a lost race just leaves a gap in the sequence.

**Tags (multi-select).** A board can declare `tags` in `lib/boards.ts` (today
only **LOS & CRM**, `los`, whose tags say which LOS a card affects: several
LOS instances run on one codebase). The catalog hash is seeded with the board's
`defaults` (`Richpay`, `Richman`, `Kuberloan`) via `HSETNX` the first time it is
read, so nothing needs migrating. Users add more from the board. A tag's `id` is
its lowercased, dashed name (`Rich Pay` → `rich-pay`), which keeps names unique
per board. Tickets store tag **ids** in `tags`; limits: 50 tags per board, 10 per
ticket, 30 characters per name.

**Conversation and payloads** are per-board features (`features` in
`lib/boards.ts`; Support has both, API integrations has payloads only) shown in
the ticket side panel. They are hashes keyed by item id so one item can be
edited or deleted atomically. Limits: 200 messages / 50 payloads per ticket,
100KB per payload body. Messages are author-only edit/delete; payloads can be
edited by any org member. Deleting a ticket deletes its messages, payloads,
number and counters.

Fields on a ticket:
- **`title`** — required, editable.
- **`description`** — universal, optional freeform text; absent when blank (an
  empty edit removes the key rather than storing `""`).
- **`createdBy`** — userId who created it (set from session; **not** shown in the UI).
- **`priority`** — universal, optional; one of `p1`, `p2`, `p3`. Editable inline
  on the card; an empty value removes the key. (Was previously a support-board
  field with `low`/`medium`/`high` — see the migration note below.)
- **`assigneeId`** — universal, optional; references an org member (shown on the card as the part before `@`).
- **`tags`** — boards with tags only (`los`); an array of tag ids, absent when
  empty (an empty edit removes the key). Stored in catalog order.
- **`projectId`** — general board only; references a project (see Projects below).
- Board-specific fields (e.g. `provider`) — optional typed columns; each board's def declares which it uses.

> **Legacy priority values.** Support tickets created before priority became
> universal hold `low` / `medium` / `high`. They still display and still filter;
> the card editor keeps the old value selectable so an unrelated edit can't
> silently drop it. Nothing migrates them automatically — map them to
> `high→p1`, `medium→p2`, `low→p3` if you want them normalised.

`status` is one of the board's column ids. (`boardId` is the internal id, e.g.
`integrations`, whose URL slug is `api`.)

## Projects

Normalized entities that tickets reference by id (the general board's `projectId`).
Created inline from the ticket form or on the `/projects` page; names are unique
per org (case-insensitive).

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `org:{orgId}:projects` | set | `projectId…` | Index of the org's projects |
| `org:{orgId}:project:{id}` | json | `{ id, orgId, name, createdAt, createdBy }` | A project |

## End-of-day (EOD) entries

Entries are authored per-user per-day, and surfaced org-wide. Today's and
yesterday's entries are freely editable (upsert); anything older is
write-once.

| Key | Type | Value | Purpose |
|-----|------|-------|---------|
| `eod:user:{userId}:entry:{date}` | json | `{ userId, authorEmail, orgId, date, content, createdAt, updatedAt }` | One person's EOD for one day |
| `eod:user:{userId}:entry_dates` | zset | member `date`, score `YYYYMMDD` | Index of a user's own entries |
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
| `eod:user:{userId}:eow:{weekKey}` | json | `{ userId, authorEmail, orgId, weekKey, startDate, endDate, content, sourceDates, generatedBy: "agent" \| "manual", createdAt, updatedAt }` | One person's EOW for one ISO week |
| `eod:user:{userId}:eow_weeks` | zset | member `weekKey`, score `YYYYMMDD` (of `startDate`) | Index of a user's own EOW entries |
| `org:{orgId}:eow_index` | zset | member `{weekKey}#{userId}`, score `YYYYMMDD` (of `startDate`) | The org-wide feed (all members) |

`sourceDates` is the set of that user's EOD dates (from `entry_dates`) falling
within the week — stamped by the agent write for traceability back to the
underlying EODs.

---

## Relationships

```
Organization  ─ org:{orgId}
   ├─ members ──────< User           eod:user:{userId}   (.orgId → org)
   ├─ boards ───────< Ticket         org:{orgId}:board:{boardId}:ticket:{id}
   ├─ projects ─────< Project        org:{orgId}:project:{id}   (ticket.projectId →)
   ├─ eod_index ────< EOD Entry      eod:user:{userId}:entry:{date}
   │                                 (authored per-user, indexed at the org)
   └─ eow_index ────< EOW Entry      eod:user:{userId}:eow:{weekKey}
                                     (agent-written, rolls up that week's EOD entries)
```
