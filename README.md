# jiraai

The issue tracker for small teams that move at AI speed, with Claude connected to the board. Live at [jiraai.in](https://jiraai.in).

## Brand

- **Mark:** the sun on the horizon (`app/Logo.tsx`; the favicon `app/icon.svg`, home-screen icon `app/apple-icon.png` and share image `app/opengraph-image.png` use the same shape).
- **Colours** (Tailwind tokens in `app/globals.css`): `night` #0C0A09 background, `dusk` #171412 panels, `ridge` #2B2520 lines, `haze` #A8A29E secondary text, `daylight` #FAF7F2 text, `sun` #F59E0B actions and highlights. The app is dark-only, and the old `zinc-*` greys are remapped to warm stone so existing classes follow the brand.
- **Type:** Bricolage Grotesque (condensed) for headlines and the wordmark only (`font-display`); Geist for everything else; Geist Mono for ids and commands.
- **Landing page:** `app/Landing.tsx`, shown at `/` when signed out. Signed-in users still get their home page there.

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Workspaces

Everyone gets a **Personal** workspace on sign-up. People who sign in with a company email (not gmail.com and the like) also join that company's workspace automatically. Anyone can **create a workspace** (`/workspaces/new`) and becomes its admin. Switch between workspaces from the name in the top bar.

To bring people in, open **Workspace** in the top bar (`/settings/workspace`) and click **Create invite link**. Anyone with the link can join as a member, with any email; links last 7 days and can be revoked. Admins can rename the workspace, change roles and remove members; anyone can leave a workspace (except their personal one, and except the last admin). Boards, tickets, projects, EODs and EOWs all belong to one workspace. Code: `lib/workspaces.ts` (memberships), `lib/invites.ts` (links); keys in `docs/database-schema.md`.

> Domain auto-join trusts the email typed at sign-up; addresses aren't verified yet.

## Boards

Boards are data, stored per workspace (`lib/boards.ts` is the model, `lib/boards-store.ts` the store). Each board has its own columns and its own fields (text, select, tags, member, project), on top of the built-in title, description, status, priority and assignee. See `docs/database-schema.md`.

A workspace that hasn't created or edited a board yet sees the original four from `lib/board-templates.ts`: **API integrations** (`/board/api`), **Support** (`/board/support`), **General** (`/board/general`) and **LOS & CRM** (`/board/los`). Personal (solo) workspaces see General plus any of the others they already have tickets on.

Change a board's name, URL, ticket prefix, columns and fields from **Settings** on the board (`/board/{slug}/settings`); reorder, archive and restore boards from **All boards** (`/boards`). Every ticket has a **History** tab (who changed what, and when; changes made by Claude over MCP are marked). Tick the checkbox on a card to **highlight** it in amber; highlights are personal (only you see yours), with up to 10 per board, so untick one to highlight another. Add a board with **+ New board** next to the tabs (`/boards/new`): pick a template (Kanban, Support desk, Pipeline, Tagged, Blank), and the URL and ticket prefix are suggested from the name. Who may manage boards is decided in `lib/permissions.ts` (today every member; the workspace's creator is its admin).

**LOS & CRM** tracks work on the LOS instances that share one codebase. Each card can be tagged with one or more LOS (a tags field). The defaults are `Richpay`, `Richman` and `Kuberloan`; add more with **+ New** in any tag picker. Filter the board by one or more LOS with the chips above the columns.

## AI features

AI is **off by default** for each workspace; turn it on in **AI settings** (`/settings/ai`), where you also set the time zone, the hour the morning digest is ready, and a monthly budget. Design: `docs/ai-architecture.md`.

Server environment variables:

| Variable | Effect |
|---|---|
| `ANTHROPIC_API_KEY` | Enables Claude (model `claude-opus-5-5`). Without it, AI features show their non-AI version. Set it in Vercel → Settings → Environment Variables (and in `.env` locally, which is git-ignored). |
| `AI_GATEWAY=fake` | Local development / previews: a fake model that returns sample output and costs nothing. |
| `AI_ENABLED=false` | Kill switch: no model calls for the whole deployment. |

## MCP server (connect Claude)

The app ships an [MCP](https://modelcontextprotocol.io) server so Claude (Claude Code, claude.ai, and the desktop and mobile apps) can read and change your workspace's data with tools:

`whoami`, `get_stats`, `list_boards`, `create_board`, `update_board`, `list_tickets`, `get_ticket`, `list_activity`, `create_ticket`, `update_ticket`, `delete_ticket`, `highlight_ticket`, `add_ticket_message`, `add_ticket_payload`, `list_tags`, `create_tag`, `list_projects`, `create_project`, `list_members`, `get_eod`, `list_eod_entries`, `save_eod`.

The tools live in `lib/mcp/tools.ts` and go through the same stores as the web routes, so the same validation and rules apply (for example, EOD days older than yesterday are write-once). A token acts as you in **every workspace you belong to**. Each tool takes an optional `workspace` (a name like `Personal`, or an id; `list_workspaces` lists them) and only works in workspaces you're a member of. Without it, tools use the workspace you last used. If you're removed from a workspace, your tokens stop reaching it straight away.

### Remote server (Claude Code)

1. Sign in, click **Connect Claude** (`/settings`) and generate a token. It is shown once.
2. Run the command shown on that page:

```bash
claude mcp add --transport http eod https://<your-host>/api/mcp --header "Authorization: Bearer <token>"
```

`POST /api/mcp` is a stateless Streamable HTTP endpoint (JSON responses, no sessions). `GET` and `DELETE` return 405.

### claude.ai, desktop and mobile apps

In Claude, open **Settings → Connectors → Add custom connector**, paste the URL from `/settings` and leave authentication empty:

```
https://<your-host>/api/mcp/<token>
```

Connectors added on claude.ai are also available in the desktop and mobile apps.

### Local server (stdio)

`.mcp.json` registers a local stdio server for Claude Code in this repo. It talks to KV directly, as the user in `EOD_USER_ID` (shown on `/settings`). Put these in `.env`:

```
KV_REST_API_URL=...
KV_REST_API_TOKEN=...
EOD_USER_ID=<your user id>
```

It runs `npx tsx --conditions=react-server --env-file=.env scripts/mcp-server.ts`. The `react-server` condition turns the `server-only` imports in `lib/` into no-ops outside Next.

### Security

- A token acts as you. Only its SHA-256 is stored in KV; the raw value is shown once. Each user can have up to 10 tokens.
- The `/api/mcp/<token>` URL **is the credential**. Treat it like a password, and don't paste it anywhere shared.
- Revoke a token on `/settings` and it stops working on both endpoints immediately.
- The local stdio server uses your KV credentials and can act as any user id you give it. Only run it on your own machine.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
