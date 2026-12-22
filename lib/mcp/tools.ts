import "server-only";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { activeFields, FIELD_TYPES, PRIORITIES, tagFields, ticketLabel, type Board, type FieldDef } from "@/lib/boards";
import { createBoard, getBoardByPrefix, getBoardBySlug, listBoards, updateBoard } from "@/lib/boards-store";
import { opAction, type BoardOp } from "@/lib/board-ops";
import { BOARD_TEMPLATES } from "@/lib/board-templates";
import { can } from "@/lib/authz";
import {
  ENTRIES_PAGE_SIZE,
  getEntriesPage,
  getEntry,
  getOrgEntriesPage,
  isValidDateKey,
  saveEntry,
  todayDateKey,
  type EodEntry,
} from "@/lib/eod";
import { getOrg, getUserContext, listMembers, type OrgMember, type UserContext } from "@/lib/org-store";
import { matchWorkspace, workspaceLabel } from "@/lib/org";
import { listWorkspaces } from "@/lib/workspaces";
import { createProject, findProjectByName, listProjects } from "@/lib/projects-store";
import type { Project } from "@/lib/projects";
import {
  addMessage,
  addPayload,
  createTicket,
  getTicket,
  getTicketDetail,
  getTicketIdByNumber,
  listTickets,
  removeTicket,
  ticketNumbers,
  updateTicket,
  type TicketEdits,
} from "@/lib/tickets-store";
import { listOrgEvents } from "@/lib/events/log";
import { describeEvent, type Lookup } from "@/lib/events/describe";
import type { DomainEvent } from "@/lib/events/types";
import { fieldList, fieldValue, toClientPayload, toClientTicket, type Tag, type Ticket } from "@/lib/tickets";
import { createTag, listBoardTags, listTags, resolveTagField, tagIdFor, type TagField } from "@/lib/tags-store";
import { listHighlights, setHighlight } from "@/lib/highlights-store";
import { MAX_HIGHLIGHTS_PER_BOARD } from "@/lib/highlights";

// The EOD app's MCP tools. Transport-agnostic: the stdio script and the HTTP
// route both build an McpServer and call registerTools(server, identity).
//
// Every tool goes through the same stores as the web routes. A token acts for
// its user in any workspace they belong to: each tool takes an optional
// `workspace` (name or id), checked against the user's memberships; without it,
// the user's last-used workspace.
// Boards differ per workspace, so nothing here hard-codes a board: tools look
// boards up in the caller's org and agents learn them from list_boards.

export const MCP_SERVER_INFO = { name: "eod", version: "1.6.0" } as const;

export const MCP_INSTRUCTIONS = `Tools for jiraai, the issue tracker: ticket boards, projects and daily (end-of-day, EOD) updates for the user's workspaces.
- The user can be in several workspaces (Personal, their company's, ones they created or were invited to). list_workspaces lists them. Every tool takes an optional \`workspace\` (name or id); without it, tools use the workspace the user last used. When the user has more than one workspace, pass \`workspace\` on every call so nothing lands in the wrong one, and ask if it's unclear which they mean.
- Boards are per workspace. Call list_boards first: it gives each board's slug, ticket id prefix, columns (valid statuses) and fields. create_board adds a board from a template; update_board changes columns, fields and settings.
- Besides title, description, status, priority (p1/p2/p3) and assignee, a ticket has its board's own fields. Pass them in \`fields\`, keyed by field id or label (see list_boards).
- Tags fields (e.g. "LOS" on the los board) take a list of tag names; call list_tags for the names.
- Tickets are referenced by their human id (e.g. SUP-42); a raw ticket uuid also works if you pass its board.
- list_activity shows what happened recently (moves, edits, EODs), with who did it.
- highlight_ticket marks a card as highlighted for the user only (at most 10 per board); list_tickets with highlighted: true lists them.
- Dates are YYYY-MM-DD (UTC calendar day). "Today" is the current UTC day.
- Within a workspace, teammates see the same tickets, projects and EOD feed.`;

// ---- result helpers ---------------------------------------------------------

function ok(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function fail(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: message }) }] };
}

class ToolError extends Error {}

// Resolves the caller, runs the tool, and turns any failure into an isError
// result. Logs go to stderr only: stdout is the stdio transport's channel.
// The workspace a call acts in: the one named by its `workspace` argument (only
// if the user is a member of it), else the user's last-used workspace.
async function contextFor(userId: string, workspace: unknown): Promise<UserContext> {
  let orgId: string | undefined;
  if (typeof workspace === "string" && workspace.trim()) {
    const match = matchWorkspace(await listWorkspaces(userId), workspace);
    if ("error" in match) throw new ToolError(match.error);
    orgId = match.workspace.id;
  }
  const me = await getUserContext(userId, orgId);
  if (!me) throw new ToolError("Your user account was not found or has no workspace. Sign in to the web app once.");
  return me;
}

function handler<A>(
  userId: string,
  name: string,
  fn: (args: A, me: UserContext) => Promise<CallToolResult>
): (args: A) => Promise<CallToolResult> {
  return async (args: A) => {
    try {
      const me = await contextFor(userId, (args as { workspace?: unknown } | undefined)?.workspace);
      return await fn(args, me);
    } catch (err) {
      if (err instanceof ToolError) return fail(err.message);
      console.error(`[mcp] tool ${name} failed:`, err);
      return fail("Something went wrong. Try again.");
    }
  };
}

// ---- shared lookups ---------------------------------------------------------

async function boardOrThrow(orgId: string, slug: string): Promise<Board> {
  const board = await getBoardBySlug(orgId, slug.trim().toLowerCase());
  if (board && !board.archivedAt) return board;
  const slugs = (await listBoards(orgId)).map((b) => b.slug);
  throw new ToolError(`Unknown board "${slug}". Use one of: ${slugs.join(", ")}.`);
}

// Accepts "SUP-42" (board inferred from the prefix), or a number / uuid plus a board.
async function resolveTicket(
  orgId: string,
  ref: string,
  boardSlug?: string
): Promise<{ board: Board; ticket: Ticket }> {
  const raw = ref.trim();
  const human = /^([A-Za-z]+)-(\d+)$/.exec(raw);

  let board: Board | undefined;
  let id: string | null = null;

  if (human) {
    board = await getBoardByPrefix(orgId, human[1]);
    if (!board || board.archivedAt) {
      const prefixes = (await listBoards(orgId)).map((b) => b.prefix);
      throw new ToolError(`Unknown ticket prefix "${human[1]}". Prefixes: ${prefixes.join(", ")}.`);
    }
    if (boardSlug && boardSlug !== board.slug) {
      throw new ToolError(`${raw} belongs to the "${board.slug}" board, not "${boardSlug}".`);
    }
    id = await getTicketIdByNumber(orgId, board.id, Number(human[2]));
  } else {
    if (!boardSlug) throw new ToolError(`Pass a ticket id like SUP-42, or pass "board" along with "${raw}".`);
    board = await boardOrThrow(orgId, boardSlug);
    id = /^\d+$/.test(raw) ? await getTicketIdByNumber(orgId, board.id, Number(raw)) : raw;
  }

  const ticket = id ? await getTicket(orgId, board, id) : null;
  if (!ticket) throw new ToolError(`Ticket ${raw} not found.`);
  return { board, ticket };
}

// An assignee may be given as an email or a userId; tickets store the userId.
function resolveMember(members: OrgMember[], who: string): OrgMember {
  const target = who.trim().toLowerCase();
  const m = members.find((x) => x.userId === who.trim() || x.email === target);
  if (!m) throw new ToolError(`"${who}" is not a member of this workspace. Call list_members.`);
  return m;
}

type Lookups = { members: OrgMember[]; projects: Project[]; tags: Record<string, Tag[]> };

async function lookups(orgId: string, board?: Board): Promise<Lookups> {
  const [members, projects, tags] = await Promise.all([
    listMembers(orgId),
    listProjects(orgId),
    board ? listBoardTags(orgId, board) : Promise.resolve({}),
  ]);
  return { members, projects, tags };
}

// The board's tags field named by id / label, or its first one.
async function tagFieldOrThrow(orgId: string, slug: string | undefined, field?: string): Promise<{ board: Board; field: TagField }> {
  let board: Board | undefined;
  if (slug) board = await boardOrThrow(orgId, slug);
  else board = (await listBoards(orgId)).find((b) => tagFields(b).length > 0);
  if (!board) throw new ToolError("No board in this workspace has a tags field.");

  const match = field ? tagFields(board).find((f) => f.id === field || f.label.toLowerCase() === field.trim().toLowerCase()) : undefined;
  const resolved = resolveTagField(board, match?.id ?? field ?? null);
  if ("error" in resolved) {
    const withTags = (await listBoards(orgId)).filter((b) => tagFields(b).length > 0).map((b) => b.slug);
    throw new ToolError(`${resolved.error} Boards with tags: ${withTags.join(", ") || "none"}.`);
  }
  return { board, field: resolved };
}

// A field named by its id or its label (case-insensitive).
function fieldOrThrow(board: Board, key: string): FieldDef {
  const k = key.trim().toLowerCase();
  const field = activeFields(board).find((f) => f.id.toLowerCase() === k || f.label.toLowerCase() === k);
  if (!field) {
    const names = activeFields(board).map((f) => `${f.label} (${f.id})`);
    throw new ToolError(`The ${board.slug} board has no field "${key}". Fields: ${names.join(", ") || "none"}.`);
  }
  return field;
}

// Tool `fields` input ({ id or label: value }) -> store input keyed by field id.
// Member fields take an email, a userId or "me" (the store wants the userId);
// "" on a tags field clears it, like [] does.
function fieldsInput(
  board: Board,
  input: Record<string, string | string[]> | undefined,
  me: UserContext,
  members: OrgMember[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    const field = fieldOrThrow(board, key);
    if (field.type === "member" && typeof value === "string" && value.trim()) {
      out[field.id] = value.trim().toLowerCase() === "me" ? me.userId : resolveMember(members, value).userId;
    } else if (field.type === "tags" && value === "") {
      out[field.id] = [];
    } else {
      out[field.id] = value;
    }
  }
  return out;
}

// The older named arguments (`provider`, `project`, `tags`) map onto the board's
// matching field, so existing prompts and agents keep working.
function legacyFieldArgs(
  board: Board,
  args: { provider?: string; project?: string; tags?: string[] },
  fields: Record<string, unknown>
): void {
  if (args.provider !== undefined) fields[fieldOrThrow(board, "provider").id] = args.provider;
  if (args.project !== undefined) {
    const f = activeFields(board).find((x) => x.type === "project");
    if (!f) throw new ToolError(`The ${board.slug} board has no project field.`);
    fields[f.id] = args.project;
  }
  if (args.tags !== undefined) {
    const f = tagFields(board)[0];
    if (!f) throw new ToolError(`The ${board.slug} board has no tags field.`);
    fields[f.id] = args.tags;
  }
}

// A field's value as a person would read it: option labels, emails, project and tag names.
function fieldDisplay(field: FieldDef, ticket: Ticket, l: Lookups): string | string[] | undefined {
  const v = fieldValue(ticket, field);
  if (v === undefined) return undefined;
  switch (field.type) {
    case "tags":
      return fieldList(ticket, field).map((id) => l.tags[field.id]?.find((t) => t.id === id)?.name ?? id);
    case "select":
      return field.options.find((o) => o.id === v)?.label ?? String(v);
    case "member":
      return l.members.find((m) => m.userId === v)?.email ?? String(v);
    case "project":
      return l.projects.find((p) => p.id === v)?.name ?? String(v);
    default:
      return String(v);
  }
}

// The ticket as tools return it: human id, board slug, and names next to ids.
function present(board: Board, ticket: Ticket, l: Lookups) {
  const t = toClientTicket(ticket);
  return {
    key: ticketLabel(board, t) || undefined,
    board: board.slug,
    ...t,
    boardId: undefined,
    statusLabel: board.columns.find((c) => c.id === t.status)?.label ?? t.status,
    assigneeEmail: t.assigneeId ? l.members.find((m) => m.userId === t.assigneeId)?.email : undefined,
    fields: board.fields
      .filter((f) => fieldValue(t, f) !== undefined)
      .map((f) => ({ id: f.id, label: f.label, value: fieldDisplay(f, t, l) })),
  };
}

// Turns events into lines an agent can read: when, who, through which door,
// which ticket (by human id), and what happened.
async function presentEvents(orgId: string, events: DomainEvent[]) {
  const [boards, members, projects] = await Promise.all([listBoards(orgId), listMembers(orgId), listProjects(orgId)]);
  const boardIds = [...new Set(events.flatMap((e) => ("ticket" in e ? [e.ticket.boardId] : [])))];
  const [tagsByBoard, numbersByBoard] = await Promise.all([
    Promise.all(boardIds.map(async (id) => {
      const b = boards.find((x) => x.id === id);
      return [id, b ? await listBoardTags(orgId, b) : {}] as const;
    })).then((e) => new Map(e)),
    Promise.all(boardIds.map(async (id) => [id, await ticketNumbers(orgId, id)] as const)).then((e) => new Map(e)),
  ]);
  const boardById = (id: string) => boards.find((b) => b.id === id);
  const look: Lookup = {
    board: boardById,
    member: (id) => members.find((m) => m.userId === id)?.email,
    project: (id) => projects.find((p) => p.id === id)?.name,
    tag: (fieldId, tagId) => {
      for (const tags of tagsByBoard.values()) {
        const hit = tags[fieldId]?.find((t) => t.id === tagId);
        if (hit) return hit.name;
      }
      return undefined;
    },
  };
  return events.map((e) => {
    let ticket: string | undefined;
    if ("ticket" in e) {
      const board = boardById(e.ticket.boardId);
      const n = numbersByBoard.get(e.ticket.boardId)?.get(e.ticket.id);
      ticket = board && n ? `${board.prefix}-${n}` : e.ticket.title;
    }
    return {
      at: new Date(e.at).toISOString(),
      who: look.member(e.actor.userId) ?? e.actor.userId,
      via: e.actor.via,
      type: e.type,
      ...(ticket ? { ticket } : {}),
      ...("ticket" in e ? { title: e.ticket.title } : {}),
      text: describeEvent(e, look),
    };
  });
}

function presentEntry(e: EodEntry) {
  return { date: e.date, author: e.authorEmail, content: e.content, createdAt: e.createdAt, updatedAt: e.updatedAt };
}

function presentBoard(b: Board) {
  return {
    slug: b.slug,
    title: b.title,
    prefix: b.prefix,
    columns: b.columns,
    initialStatus: b.initialStatus,
    builtInFields: [
      { key: "priority", label: "Priority", options: PRIORITIES },
      { key: "assignee", label: "Assignee", type: "member" },
    ],
    fields: activeFields(b).map((f) => ({
      id: f.id,
      label: f.label,
      type: f.type,
      required: !!f.required,
      ...(f.type === "select" ? { options: f.options.map((o) => o.label) } : {}),
      ...(f.type === "tags" ? { multiSelect: true, hint: "Tag names; see list_tags." } : {}),
      ...(f.type === "project" ? { hint: "A project name; created if it doesn't exist." } : {}),
      ...(f.type === "member" ? { hint: 'A member email, userId, or "me".' } : {}),
    })),
    features: b.features,
  };
}

const dateSchema = z
  .string()
  .refine(isValidDateKey, "Must be a real date in YYYY-MM-DD format.")
  .describe("Date as YYYY-MM-DD (UTC). Defaults to today.");

const fieldsSchema = z
  .record(z.string(), z.union([z.string(), z.array(z.string())]))
  .optional()
  .describe(
    'The board\'s own fields, keyed by field id or label (see list_boards), e.g. {"Provider": "Razorpay"} or {"LOS": ["Richpay"]}. "" or [] clears an optional field.'
  );

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

// ---- tools ------------------------------------------------------------------

const WORKSPACE_ARG = z
  .string()
  .optional()
  .describe('Workspace to act in: its name (e.g. "Personal") or id, from list_workspaces. Default: the one the user last used.');

export function registerTools(server: McpServer, userId: string): void {
  // Every tool below gets the optional `workspace` argument (read by handler()).
  const register = server.registerTool.bind(server);
  const tools = {
    registerTool: ((name: string, config: { inputSchema?: Record<string, z.ZodType> }, cb: unknown) =>
      register(
        name,
        { ...config, inputSchema: { ...(config.inputSchema ?? {}), workspace: WORKSPACE_ARG } } as never,
        cb as never
      )) as McpServer["registerTool"],
  };

  // -- identity & overview --

  server.registerTool(
    "list_workspaces",
    {
      title: "List workspaces",
      description:
        "Lists every workspace the user belongs to (id, name, kind, the user's role) and marks the default one (the user's last-used workspace), which tools use when no `workspace` is passed.",
      annotations: READ,
    },
    async () => {
      try {
        const [all, me] = await Promise.all([listWorkspaces(userId), getUserContext(userId)]);
        return ok(all.map((w) => ({ id: w.id, name: w.name, kind: w.kind, role: w.role, default: w.id === me?.orgId })));
      } catch (err) {
        console.error("[mcp] tool list_workspaces failed:", err);
        return fail("Something went wrong. Try again.");
      }
    }
  );

  tools.registerTool(
    "whoami",
    {
      title: "Who am I",
      description: "Returns the signed-in user (id, email), the workspace this call acts in (the `workspace` argument, else the last-used one), and today's date (UTC, YYYY-MM-DD).",
      annotations: READ,
    },
    handler(userId, "whoami", async (_args: unknown, me) => {
      const org = await getOrg(me.orgId);
      return ok({
        userId: me.userId,
        email: me.email,
        workspace: org ? { id: org.id, name: workspaceLabel(org), kind: org.kind } : { id: me.orgId },
        today: todayDateKey(),
      });
    })
  );

  tools.registerTool(
    "get_stats",
    {
      title: "Workspace stats",
      description:
        "Overview of the workspace: ticket counts per board and status, open tickets assigned to you, project and member counts, and whether your EOD for today (UTC) is filled in.",
      annotations: READ,
    },
    handler(userId, "get_stats", async (_args: unknown, me) => {
      const today = todayDateKey();
      const boards = await listBoards(me.orgId);
      const [perBoard, projects, members, todayEntry, mine] = await Promise.all([
        Promise.all(boards.map(async (b) => ({ board: b, tickets: await listTickets(me.orgId, b) }))),
        listProjects(me.orgId),
        listMembers(me.orgId),
        getEntry(me.orgId, me.userId, today),
        getEntriesPage(me.orgId, me.userId, 0, 1),
      ]);

      const lastColumn = (b: Board) => b.columns[b.columns.length - 1].id;
      return ok({
        today,
        eodFilledToday: todayEntry !== null,
        myEodCount: mine.total,
        projects: projects.length,
        members: members.length,
        boards: perBoard.map(({ board, tickets }) => ({
          board: board.slug,
          title: board.title,
          total: tickets.length,
          byStatus: Object.fromEntries(
            board.columns.map((c) => [c.id, tickets.filter((t) => t.status === c.id).length])
          ),
          assignedToMeNotDone: tickets.filter(
            (t) => t.assigneeId === me.userId && t.status !== lastColumn(board)
          ).length,
        })),
      });
    })
  );

  tools.registerTool(
    "list_boards",
    {
      title: "List boards",
      description:
        "Lists this workspace's ticket boards with their slug, ticket id prefix, columns (valid status values, in order), the initial status for new tickets, built-in and board-specific fields, and whether conversation/payloads are enabled.",
      annotations: READ,
    },
    handler(userId, "list_boards", async (_args: unknown, me) => ok((await listBoards(me.orgId)).map(presentBoard)))
  );

  tools.registerTool(
    "create_board",
    {
      title: "Create board",
      description: `Creates a new ticket board in the workspace from a template. Templates: ${BOARD_TEMPLATES.map((t) => `"${t.id}" (${t.description})`).join("; ")}. The URL slug and ticket prefix are derived from the title unless given. Returns the board as list_boards shows it.`,
      inputSchema: {
        title: z.string().min(1).max(40).describe("Board name, e.g. Hiring."),
        template: z
          .enum(BOARD_TEMPLATES.map((t) => t.id) as [string, ...string[]])
          .optional()
          .describe('Template to start from. Default "kanban".'),
        slug: z.string().optional().describe("URL name (lowercase letters, numbers, dashes). Must be unused."),
        prefix: z.string().optional().describe("Ticket id prefix, 2–6 capital letters (e.g. HIR -> HIR-1). Must be unused."),
      },
      annotations: WRITE,
    },
    handler(userId, "create_board", async (args, me) => {
      if (!(await can(me, "board.create"))) throw new ToolError("You don't have permission to create boards.");
      const result = await createBoard(me.orgId, args, { userId: me.userId, via: "mcp" });
      if ("error" in result) throw new ToolError(result.error);
      return ok(presentBoard(result));
    })
  );

  const opSchema = z.discriminatedUnion("op", [
    z.object({ op: z.literal("rename"), title: z.string() }),
    z.object({ op: z.literal("setSlug"), slug: z.string() }),
    z.object({ op: z.literal("setPrefix"), prefix: z.string().describe("Old prefix keeps working for existing ids.") }),
    z.object({ op: z.literal("setFeatures"), conversation: z.boolean().optional(), payloads: z.boolean().optional() }),
    z.object({ op: z.literal("addColumn"), label: z.string() }),
    z.object({ op: z.literal("renameColumn"), id: z.string().describe("Column id."), label: z.string() }),
    z.object({ op: z.literal("reorderColumns"), ids: z.array(z.string()).describe("Every column id, in the new order.") }),
    z.object({
      op: z.literal("removeColumn"),
      id: z.string(),
      moveTo: z.string().describe("Column id its tickets move to."),
    }),
    z.object({ op: z.literal("setInitialStatus"), id: z.string().describe("Column new tickets start in.") }),
    z.object({
      op: z.literal("addField"),
      field: z.object({
        label: z.string(),
        type: z.enum(FIELD_TYPES as [FieldDef["type"], ...FieldDef["type"][]]),
        required: z.boolean().optional(),
        options: z.array(z.string()).optional().describe("Choices, for type select."),
      }),
    }),
    z.object({ op: z.literal("updateField"), id: z.string(), label: z.string().optional(), required: z.boolean().optional() }),
    z.object({
      op: z.literal("setOptions"),
      id: z.string(),
      options: z
        .array(z.object({ id: z.string().optional(), label: z.string() }))
        .describe("Full list of choices. Keep an option's id to keep tickets' values when renaming."),
    }),
    z.object({ op: z.literal("archiveField"), id: z.string() }),
    z.object({ op: z.literal("restoreField"), id: z.string() }),
    z.object({ op: z.literal("archive") }),
    z.object({ op: z.literal("restore") }),
  ]);

  tools.registerTool(
    "update_board",
    {
      title: "Update board",
      description:
        "Changes a board's setup with a list of operations applied in order: rename, setSlug, setPrefix, setFeatures, addColumn, renameColumn, reorderColumns, removeColumn (moves its tickets to another column), setInitialStatus, addField, updateField, setOptions, archiveField, restoreField, archive, restore. Ids come from list_boards (column ids, field ids). Renames never touch tickets. Archived boards are hidden with their tickets until restored.",
      inputSchema: {
        board: z.string().min(1).describe("Board slug (archived boards too, to restore them)."),
        ops: z.array(opSchema).min(1).max(50),
      },
      annotations: { ...WRITE, destructiveHint: true },
    },
    handler(userId, "update_board", async (args, me) => {
      const board = await getBoardBySlug(me.orgId, args.board.trim().toLowerCase());
      if (!board) {
        const slugs = (await listBoards(me.orgId)).map((b) => b.slug);
        throw new ToolError(`Unknown board "${args.board}". Use one of: ${slugs.join(", ")}.`);
      }
      const ops = args.ops as BoardOp[];
      for (const action of new Set(ops.map(opAction))) {
        if (!(await can(me, action))) throw new ToolError("You don't have permission to change this board.");
      }
      const result = await updateBoard(me.orgId, board.id, ops, undefined, { userId: me.userId, via: "mcp" });
      if ("error" in result) throw new ToolError(result.error);
      return ok({ ...presentBoard(result), archived: !!result.archivedAt, archivedFields: result.fields.filter((f) => f.archivedAt).map((f) => ({ id: f.id, label: f.label })) });
    })
  );

  // -- tickets --

  tools.registerTool(
    "list_tickets",
    {
      title: "List tickets",
      description:
        "Lists tickets on one board, oldest first, with optional filters. Returns at most `limit` tickets (default 50, max 200) plus the total that matched.",
      inputSchema: {
        board: z.string().min(1).describe("Board slug (see list_boards)."),
        status: z.string().optional().describe("Only tickets in this column id (e.g. in_progress)."),
        priority: z.enum(PRIORITIES).optional().describe("Only tickets with this priority."),
        assignee: z
          .string()
          .optional()
          .describe('Only tickets assigned to this member (email or userId). Use "me" for yourself, "none" for unassigned.'),
        project: z.string().optional().describe("Only tickets in this project (name or id). Boards with a project field."),
        tags: z
          .array(z.string())
          .optional()
          .describe("Only tickets with ANY of these tags (names or ids), in the board's first tags field unless tag_field is given."),
        tag_field: z.string().optional().describe("Which tags field `tags` filters on (id or label)."),
        query: z.string().optional().describe("Case-insensitive text match on title and description."),
        highlighted: z
          .boolean()
          .optional()
          .describe("true: only the cards you highlighted on this board; false: only the ones you didn't. Highlights are personal."),
        limit: z.number().int().min(1).max(200).optional().describe("Max tickets to return. Default 50."),
      },
      annotations: READ,
    },
    handler(userId, "list_tickets", async (args, me) => {
      const board = await boardOrThrow(me.orgId, args.board);
      const [tickets, l] = await Promise.all([listTickets(me.orgId, board), lookups(me.orgId, board)]);

      let filtered = tickets;
      if (args.status) {
        if (!board.columns.some((c) => c.id === args.status)) {
          throw new ToolError(`Invalid status "${args.status}". Columns: ${board.columns.map((c) => c.id).join(", ")}.`);
        }
        filtered = filtered.filter((t) => t.status === args.status);
      }
      if (args.priority) filtered = filtered.filter((t) => t.priority === args.priority);
      if (args.assignee) {
        const a = args.assignee.trim().toLowerCase();
        if (a === "none") filtered = filtered.filter((t) => !t.assigneeId);
        else {
          const target = a === "me" ? me.userId : resolveMember(l.members, args.assignee).userId;
          filtered = filtered.filter((t) => t.assigneeId === target);
        }
      }
      if (args.project) {
        const field = activeFields(board).find((f) => f.type === "project");
        if (!field) throw new ToolError(`The ${board.slug} board has no project field.`);
        const p = args.project.trim().toLowerCase();
        const project = l.projects.find((x) => x.id === args.project || x.name.toLowerCase() === p);
        if (!project) throw new ToolError(`Project "${args.project}" not found. Call list_projects.`);
        filtered = filtered.filter((t) => fieldValue(t, field) === project.id);
      }
      if (args.tags?.length) {
        const { field } = await tagFieldOrThrow(me.orgId, board.slug, args.tag_field);
        const catalog = l.tags[field.id] ?? [];
        const ids = args.tags.map((name) => {
          const tag = catalog.find((t) => t.id === tagIdFor(name));
          if (!tag) throw new ToolError(`Unknown ${field.label} tag "${name}". Call list_tags.`);
          return tag.id;
        });
        filtered = filtered.filter((t) => fieldList(t, field).some((id) => ids.includes(id)));
      }
      if (args.highlighted !== undefined) {
        const mine = new Set(await listHighlights(me.orgId, board.id, me.userId));
        filtered = filtered.filter((t) => mine.has(t.id) === args.highlighted);
      }
      if (args.query) {
        const q = args.query.toLowerCase();
        filtered = filtered.filter(
          (t) => t.title.toLowerCase().includes(q) || (t.description ?? "").toLowerCase().includes(q)
        );
      }

      const limit = args.limit ?? 50;
      return ok({
        board: board.slug,
        total: filtered.length,
        returned: Math.min(limit, filtered.length),
        tickets: filtered.slice(0, limit).map((t) => present(board, t, l)),
      });
    })
  );

  const ticketRef = {
    ticket: z.string().min(1).describe('Ticket id like "SUP-42". A number or uuid also works together with "board".'),
    board: z.string().optional().describe("Board slug. Only needed when `ticket` is not a prefixed id."),
  };

  tools.registerTool(
    "get_ticket",
    {
      title: "Get ticket",
      description:
        "Returns one ticket with all its fields, its conversation messages and API payloads (on boards that have them), and its recent history (newest first).",
      inputSchema: ticketRef,
      annotations: READ,
    },
    handler(userId, "get_ticket", async (args, me) => {
      const { board, ticket } = await resolveTicket(me.orgId, args.ticket, args.board);
      const [detail, l, mine] = await Promise.all([
        getTicketDetail(me.orgId, board, ticket.id),
        lookups(me.orgId, board),
        listHighlights(me.orgId, board.id, me.userId),
      ]);
      return ok({
        ...present(board, ticket, l),
        highlighted: mine.includes(ticket.id),
        messages: detail?.messages ?? [],
        payloads: (detail?.payloads ?? []).map(toClientPayload),
        history: await presentEvents(me.orgId, (detail?.history ?? []).slice(0, 20)),
      });
    })
  );

  tools.registerTool(
    "create_ticket",
    {
      title: "Create ticket",
      description:
        "Creates a ticket on a board in the board's initial column. Returns the new ticket with its id (e.g. GEN-7). Board-specific fields go in `fields` (see list_boards for which are required). `provider`, `project` and `tags` are shortcuts for the board's field of that kind.",
      inputSchema: {
        board: z.string().min(1).describe("Board slug (see list_boards)."),
        title: z.string().min(1).describe("Ticket title."),
        description: z.string().optional().describe("Freeform notes (markdown)."),
        priority: z.enum(PRIORITIES).optional().describe("Priority."),
        assignee: z.string().optional().describe('Assignee email or userId, or "me".'),
        fields: fieldsSchema,
        project: z.string().optional().describe("Shortcut: project name for the board's project field; created if it doesn't exist."),
        provider: z.string().optional().describe("Shortcut: the Provider field (api board)."),
        tags: z.array(z.string()).optional().describe("Shortcut: tag names for the board's first tags field (e.g. LOS names on the los board). Must exist; see list_tags."),
      },
      annotations: WRITE,
    },
    handler(userId, "create_ticket", async (args, me) => {
      const board = await boardOrThrow(me.orgId, args.board);
      const l = await lookups(me.orgId);

      const fields = fieldsInput(board, args.fields, me, l.members);
      legacyFieldArgs(board, args, fields);
      const input: Record<string, unknown> = {
        title: args.title,
        description: args.description,
        priority: args.priority,
        fields,
      };
      if (args.assignee) {
        input.assigneeId = args.assignee.trim().toLowerCase() === "me" ? me.userId : resolveMember(l.members, args.assignee).userId;
      }

      const result = await createTicket(me.orgId, board, input, { userId: me.userId, via: "mcp" });
      if ("error" in result) throw new ToolError(result.error);
      return ok(present(board, result, await lookups(me.orgId, board)));
    })
  );

  tools.registerTool(
    "update_ticket",
    {
      title: "Update ticket",
      description:
        'Edits a ticket. Only what you pass changes. `status` moves it to another column (see list_boards). Pass "" for description, priority or assignee to clear it; board fields go in `fields`.',
      inputSchema: {
        ...ticketRef,
        status: z.string().optional().describe("New column id."),
        title: z.string().optional().describe("New title (cannot be empty)."),
        description: z.string().optional().describe('New description; "" clears it.'),
        priority: z.enum([...PRIORITIES, ""]).optional().describe('New priority; "" clears it.'),
        assignee: z.string().optional().describe('Assignee email or userId, "me", or "" to unassign.'),
        fields: fieldsSchema,
        tags: z
          .array(z.string())
          .optional()
          .describe("Shortcut: replaces the tags in the board's first tags field (names or ids); [] removes all."),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    handler(userId, "update_ticket", async (args, me) => {
      const { board, ticket } = await resolveTicket(me.orgId, args.ticket, args.board);
      const edits: TicketEdits = {
        status: args.status,
        title: args.title,
        description: args.description,
        priority: args.priority,
      };
      if (args.assignee !== undefined) {
        const a = args.assignee.trim();
        edits.assigneeId =
          a === "" ? "" : a.toLowerCase() === "me" ? me.userId : resolveMember(await listMembers(me.orgId), a).userId;
      }
      if (args.fields !== undefined || args.tags !== undefined) {
        const fields = fieldsInput(board, args.fields, me, await listMembers(me.orgId));
        legacyFieldArgs(board, { tags: args.tags }, fields);
        edits.fields = fields;
      }

      const result = await updateTicket(me.orgId, board, ticket.id, edits, { userId: me.userId, via: "mcp" });
      if (result === null) throw new ToolError(`Ticket ${args.ticket} not found.`);
      if ("error" in result) throw new ToolError(result.error);

      // Re-read rather than merging the old ticket over the result: a merge would
      // bring back a value that was just cleared.
      const fresh = await getTicket(me.orgId, board, ticket.id);
      return ok(present(board, fresh ?? result, await lookups(me.orgId, board)));
    })
  );

  tools.registerTool(
    "delete_ticket",
    {
      title: "Delete ticket",
      description:
        "Permanently deletes a ticket with its messages and payloads. Cannot be undone. Requires confirm: true.",
      inputSchema: {
        ...ticketRef,
        confirm: z.literal(true).describe("Must be true to delete."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    handler(userId, "delete_ticket", async (args, me) => {
      if (args.confirm !== true) throw new ToolError("Pass confirm: true to delete.");
      const { board, ticket } = await resolveTicket(me.orgId, args.ticket, args.board);
      const removed = await removeTicket(me.orgId, board.id, ticket.id, { userId: me.userId, via: "mcp" });
      if (!removed) throw new ToolError(`Ticket ${args.ticket} not found.`);
      return ok({ deleted: ticketLabel(board, ticket) || ticket.id, title: ticket.title });
    })
  );

  tools.registerTool(
    "highlight_ticket",
    {
      title: "Highlight ticket",
      description: `Highlights a card on its board for you only (teammates don't see it), or removes the highlight with highlighted: false. At most ${MAX_HIGHLIGHTS_PER_BOARD} per board: unhighlight one first when full. Returns your highlighted cards on that board, oldest first.`,
      inputSchema: {
        ...ticketRef,
        highlighted: z.boolean().optional().describe("true (default) to highlight, false to remove the highlight."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    handler(userId, "highlight_ticket", async (args, me) => {
      const { board, ticket } = await resolveTicket(me.orgId, args.ticket, args.board);
      const result = await setHighlight(me.orgId, board.id, me.userId, ticket.id, args.highlighted ?? true);
      if (result === null) throw new ToolError(`Ticket ${args.ticket} not found.`);
      if ("error" in result) throw new ToolError(result.error);

      const byId = new Map((await listTickets(me.orgId, board)).map((t) => [t.id, t]));
      return ok({
        board: board.slug,
        max: MAX_HIGHLIGHTS_PER_BOARD,
        highlighted: result.highlighted.flatMap((id) => {
          const t = byId.get(id);
          return t ? [{ id: ticketLabel(board, t) || t.id, title: t.title }] : [];
        }),
      });
    })
  );

  tools.registerTool(
    "add_ticket_message",
    {
      title: "Add ticket message",
      description:
        'Adds a message to a ticket\'s conversation (boards with conversation enabled, e.g. support). kind "request" is what the other side asked; "response" is what we replied. Max 5000 characters. You are recorded as the author.',
      inputSchema: {
        ...ticketRef,
        kind: z.enum(["request", "response"]).describe("request = from the other side, response = our reply."),
        body: z.string().min(1).describe("Message text."),
      },
      annotations: WRITE,
    },
    handler(userId, "add_ticket_message", async (args, me) => {
      const { board, ticket } = await resolveTicket(me.orgId, args.ticket, args.board);
      const result = await addMessage(me.orgId, board, ticket.id, { kind: args.kind, body: args.body }, {
        userId: me.userId,
        email: me.email,
        via: "mcp",
      });
      if (result === null) throw new ToolError(`Ticket ${args.ticket} not found.`);
      if ("error" in result) throw new ToolError(result.error);
      return ok({ ticket: ticketLabel(board, ticket), message: result.message, messageCount: result.count });
    })
  );

  tools.registerTool(
    "add_ticket_payload",
    {
      title: "Add ticket payload",
      description:
        "Attaches an API request/response pair to a ticket (boards with payloads enabled, e.g. api and support). At least one body is required; bodies are stored as raw text (max 100KB each).",
      inputSchema: {
        ...ticketRef,
        request_body: z.string().optional().describe("Request body (raw text, often JSON)."),
        request_method: z.string().optional().describe("HTTP method, e.g. POST."),
        request_url: z.string().optional().describe("Request URL."),
        response_body: z.string().optional().describe("Response body (raw text)."),
        response_status: z.number().int().min(100).max(599).optional().describe("HTTP status code."),
      },
      annotations: WRITE,
    },
    handler(userId, "add_ticket_payload", async (args, me) => {
      const { board, ticket } = await resolveTicket(me.orgId, args.ticket, args.board);
      const result = await addPayload(
        me.orgId,
        board,
        ticket.id,
        {
          request: { body: args.request_body, method: args.request_method, url: args.request_url },
          response: { body: args.response_body, status: args.response_status },
        },
        { userId: me.userId, via: "mcp" }
      );
      if (result === null) throw new ToolError(`Ticket ${args.ticket} not found.`);
      if ("error" in result) throw new ToolError(result.error);
      return ok({ ticket: ticketLabel(board, ticket), payload: toClientPayload(result.payload), payloadCount: result.count });
    })
  );

  tools.registerTool(
    "list_activity",
    {
      title: "List activity",
      description:
        "What happened in the workspace: ticket created / moved / assigned / edited / deleted, messages and payloads added, EODs saved, boards changed — oldest first, with who did it and whether via the app (web) or an agent (mcp). Defaults to the last 24 hours. Activity is recorded from when this feature shipped onward.",
      inputSchema: {
        hours: z.number().int().min(1).max(24 * 31).optional().describe("Look back this many hours from now. Default 24."),
        date: dateSchema.optional().describe("Instead of `hours`: one UTC day, YYYY-MM-DD."),
        board: z.string().optional().describe("Only this board's ticket activity (slug)."),
        types: z.array(z.string()).optional().describe('Only these event types, e.g. ["ticket.status_changed"].'),
        limit: z.number().int().min(1).max(500).optional().describe("Max events (most recent kept). Default 200."),
      },
      annotations: READ,
    },
    handler(userId, "list_activity", async (args, me) => {
      const now = Date.now();
      const [from, to] = args.date
        ? [Date.parse(`${args.date}T00:00:00.000Z`), Date.parse(`${args.date}T00:00:00.000Z`) + 24 * 60 * 60 * 1000]
        : [now - (args.hours ?? 24) * 60 * 60 * 1000, now + 1];
      let events = await listOrgEvents(me.orgId, from, to);
      if (args.board) {
        const board = await boardOrThrow(me.orgId, args.board);
        events = events.filter((e) => "ticket" in e && e.ticket.boardId === board.id);
      }
      if (args.types?.length) events = events.filter((e) => args.types!.includes(e.type));
      const limit = args.limit ?? 200;
      const total = events.length;
      events = events.slice(-limit);
      return ok({
        from: new Date(from).toISOString(),
        to: new Date(Math.min(to, now)).toISOString(),
        total,
        returned: events.length,
        events: await presentEvents(me.orgId, events),
      });
    })
  );

  // -- tags --

  tools.registerTool(
    "list_tags",
    {
      title: "List tags",
      description:
        "Lists the tags (id, name) of a board's tags field, e.g. the LOS field on the los board, which says which LOS a ticket affects. Defaults to the first board with a tags field. A field's default tags are created on first use.",
      inputSchema: {
        board: z.string().optional().describe("Board slug. Defaults to the first board with a tags field."),
        field: z.string().optional().describe("Tags field id or label. Defaults to the board's first tags field."),
      },
      annotations: READ,
    },
    handler(userId, "list_tags", async (args, me) => {
      const { board, field } = await tagFieldOrThrow(me.orgId, args.board, args.field);
      const tags = await listTags(me.orgId, board, field);
      return ok({ board: board.slug, field: field.id, label: field.label, tags: tags.map((t) => ({ id: t.id, name: t.name })) });
    })
  );

  tools.registerTool(
    "create_tag",
    {
      title: "Create tag",
      description:
        "Adds a tag to a board's tags field (e.g. a new LOS on the los board). Names are unique per field, case-insensitive; adding an existing name returns the existing tag. Max 30 characters.",
      inputSchema: {
        name: z.string().min(1).describe("Tag name, e.g. Richpay."),
        board: z.string().optional().describe("Board slug. Defaults to the first board with a tags field."),
        field: z.string().optional().describe("Tags field id or label. Defaults to the board's first tags field."),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    handler(userId, "create_tag", async (args, me) => {
      const { board, field } = await tagFieldOrThrow(me.orgId, args.board, args.field);
      const result = await createTag(me.orgId, board, field, args.name, me.userId);
      if ("error" in result) throw new ToolError(result.error);
      return ok({ board: board.slug, field: field.id, created: result.created, tag: { id: result.tag.id, name: result.tag.name } });
    })
  );

  // -- projects & members --

  tools.registerTool(
    "list_projects",
    {
      title: "List projects",
      description: "Lists the workspace's projects (id, name, createdAt), oldest first.",
      annotations: READ,
    },
    handler(userId, "list_projects", async (_args: unknown, me) =>
      ok((await listProjects(me.orgId)).map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt })))
    )
  );

  tools.registerTool(
    "create_project",
    {
      title: "Create project",
      description: "Creates a project. Names are unique per workspace (case-insensitive).",
      inputSchema: { name: z.string().min(1).describe("Project name.") },
      annotations: WRITE,
    },
    handler(userId, "create_project", async (args, me) => {
      const name = args.name.trim();
      if (!name) throw new ToolError("Project name is required.");
      if (await findProjectByName(me.orgId, name)) throw new ToolError("A project with that name already exists.");
      const p = await createProject(me.orgId, name, me.userId);
      return ok({ id: p.id, name: p.name, createdAt: p.createdAt });
    })
  );

  tools.registerTool(
    "list_members",
    {
      title: "List members",
      description: "Lists the workspace's members (userId, email). Use these as ticket assignees.",
      annotations: READ,
    },
    handler(userId, "list_members", async (_args: unknown, me) =>
      ok((await listMembers(me.orgId)).map((m) => ({ ...m, isMe: m.userId === me.userId })))
    )
  );

  // -- EOD --

  tools.registerTool(
    "get_eod",
    {
      title: "Get EOD",
      description:
        "Returns one EOD entry for a day (YYYY-MM-DD, default today UTC): yours by default, or a teammate's via `member`. Returns entry: null if none was written.",
      inputSchema: {
        date: dateSchema.optional(),
        member: z.string().optional().describe("Teammate email or userId. Defaults to you."),
      },
      annotations: READ,
    },
    handler(userId, "get_eod", async (args, me) => {
      const date = args.date ?? todayDateKey();
      let who = me.userId;
      if (args.member) who = resolveMember(await listMembers(me.orgId), args.member).userId;
      const entry = await getEntry(me.orgId, who, date);
      return ok({ date, entry: entry ? presentEntry(entry) : null });
    })
  );

  tools.registerTool(
    "list_eod_entries",
    {
      title: "List EOD entries",
      description: `Lists EOD entries newest first, ${ENTRIES_PAGE_SIZE} per page by default. scope "team" (default) is the whole workspace's feed; "mine" is only yours. Pages start at 1.`,
      inputSchema: {
        scope: z.enum(["team", "mine"]).optional().describe('"team" (default) or "mine".'),
        page: z.number().int().min(1).optional().describe("Page number, starting at 1. Default 1."),
        page_size: z.number().int().min(1).max(50).optional().describe(`Entries per page. Default ${ENTRIES_PAGE_SIZE}, max 50.`),
      },
      annotations: READ,
    },
    handler(userId, "list_eod_entries", async (args, me) => {
      const page = (args.page ?? 1) - 1;
      const size = args.page_size ?? ENTRIES_PAGE_SIZE;
      const result =
        args.scope === "mine"
          ? await getEntriesPage(me.orgId, me.userId, page, size)
          : await getOrgEntriesPage(me.orgId, page, size);
      return ok({
        scope: args.scope ?? "team",
        page: page + 1,
        pageSize: size,
        total: result.total,
        totalPages: result.totalPages,
        entries: result.entries.map(presentEntry),
      });
    })
  );

  tools.registerTool(
    "save_eod",
    {
      title: "Save EOD",
      description:
        "Writes your EOD for a day (YYYY-MM-DD, default today UTC). Today's and yesterday's entries replace the existing text, or with append: true add to the end of it. An older day can only be written if it has no entry yet; future days are rejected.",
      inputSchema: {
        content: z.string().min(1).describe("The EOD text (markdown)."),
        date: dateSchema.optional(),
        append: z.boolean().optional().describe("Add to the existing entry (today or yesterday) instead of replacing it. Default false."),
      },
      annotations: WRITE,
    },
    handler(userId, "save_eod", async (args, me) => {
      const result = await saveEntry({ ...me, via: "mcp" }, { content: args.content, date: args.date, append: args.append });
      if ("error" in result) throw new ToolError(result.error);
      return ok({ saved: true, entry: presentEntry(result.entry) });
    })
  );
}
