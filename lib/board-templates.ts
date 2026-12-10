// Board definitions that live in code: the four boards every org used to share
// (before boards became data), and later the templates "New board" starts from.
// Pure — no KV.

import type { Board } from "@/lib/boards";

// The original catalog, unchanged: same board ids, column ids, prefixes and
// field ids, so every existing ticket (and every SUP-42 style id) stays valid.
// Field ids are the property names older tickets stored these values under
// ("provider", "projectId", "tags"), which is what lets normalizeTicket() read
// them without a data migration.
export const LEGACY_BOARDS: readonly Board[] = [
  {
    id: "integrations",
    slug: "api",
    title: "API integrations",
    prefix: "API",
    columns: [
      { id: "pending", label: "Pending" },
      { id: "procurement", label: "Procurement" },
      { id: "uat_access_given", label: "UAT access given" },
      { id: "uat_tested", label: "UAT tested" },
      { id: "production_tested", label: "Production tested" },
      { id: "prod_live", label: "Prod live" },
    ],
    initialStatus: "pending",
    fields: [{ id: "provider", label: "Provider", type: "text", required: true }],
    features: { conversation: false, payloads: true },
    version: 1,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "support",
    slug: "support",
    title: "Support",
    prefix: "SUP",
    columns: [
      { id: "open", label: "Open" },
      { id: "in_progress", label: "In progress" },
      { id: "waiting", label: "Waiting" },
      { id: "resolved", label: "Resolved" },
      { id: "closed", label: "Closed" },
    ],
    initialStatus: "open",
    fields: [],
    features: { conversation: true, payloads: true },
    version: 1,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "general",
    slug: "general",
    title: "General",
    prefix: "GEN",
    columns: [
      { id: "todo", label: "To do" },
      { id: "in_progress", label: "In progress" },
      { id: "done", label: "Done" },
    ],
    initialStatus: "todo",
    fields: [{ id: "projectId", label: "Project", type: "project" }],
    features: { conversation: false, payloads: false },
    version: 1,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    // Several LOS instances run on one codebase, so a card is tagged with the
    // LOS(es) it affects instead of living on a board per LOS.
    id: "los",
    slug: "los",
    title: "LOS & CRM",
    prefix: "LOS",
    columns: [
      { id: "todo", label: "To do" },
      { id: "in_progress", label: "In progress" },
      { id: "testing", label: "Testing" },
      { id: "done", label: "Done" },
    ],
    initialStatus: "todo",
    fields: [{ id: "tags", label: "LOS", type: "tags", defaults: ["Richpay", "Richman", "Kuberloan"] }],
    features: { conversation: false, payloads: false },
    version: 1,
    createdAt: 0,
    updatedAt: 0,
  },
];

export const GENERAL_BOARD_ID = "general";

// Which of the original boards an org starts with, until it has its own boards
// stored. A team workspace keeps all four, exactly as before. A personal (solo)
// workspace gets General, plus any other original board it already has tickets
// on — so nobody loses tickets, and nobody gets someone else's LOS names.
export function legacyBoardsFor(
  orgKind: "team" | "personal" | undefined,
  ticketCounts: Record<string, number>
): Board[] {
  return LEGACY_BOARDS.filter(
    (b) => orgKind !== "personal" || b.id === GENERAL_BOARD_ID || (ticketCounts[b.id] ?? 0) > 0
  ).map(cloneBoard);
}

export function cloneBoard(board: Board): Board {
  return structuredClone(board) as Board;
}

// ---- templates for new boards -------------------------------------------------

export type BoardTemplateId = "kanban" | "support" | "pipeline" | "tagged" | "blank";

// The parts of a board a template decides; title, slug and prefix come from the
// person creating it. Ids only need to be unique within the board.
export type BoardShape = Pick<Board, "columns" | "initialStatus" | "fields" | "features">;

export type BoardTemplate = { id: BoardTemplateId; name: string; description: string; shape: BoardShape };

export const BOARD_TEMPLATES: readonly BoardTemplate[] = [
  {
    id: "kanban",
    name: "Kanban",
    description: "To do, In progress, Done. A plain task board.",
    shape: {
      columns: [
        { id: "todo", label: "To do" },
        { id: "in_progress", label: "In progress" },
        { id: "done", label: "Done" },
      ],
      initialStatus: "todo",
      fields: [],
      features: { conversation: false, payloads: false },
    },
  },
  {
    id: "support",
    name: "Support desk",
    description: "Requests from customers, with a conversation and API payloads on each ticket.",
    shape: {
      columns: [
        { id: "open", label: "Open" },
        { id: "in_progress", label: "In progress" },
        { id: "waiting", label: "Waiting" },
        { id: "resolved", label: "Resolved" },
        { id: "closed", label: "Closed" },
      ],
      initialStatus: "open",
      fields: [{ id: "f_customer", label: "Customer", type: "text" }],
      features: { conversation: true, payloads: true },
    },
  },
  {
    id: "pipeline",
    name: "Pipeline",
    description: "Stages from backlog to live, with an owner and an external partner per ticket.",
    shape: {
      columns: [
        { id: "backlog", label: "Backlog" },
        { id: "in_progress", label: "In progress" },
        { id: "testing", label: "Testing" },
        { id: "live", label: "Live" },
      ],
      initialStatus: "backlog",
      fields: [
        { id: "f_partner", label: "Partner", type: "text" },
        { id: "f_owner", label: "Owner", type: "member" },
      ],
      features: { conversation: false, payloads: true },
    },
  },
  {
    id: "tagged",
    name: "Tagged",
    description: "A task board where each ticket can carry several tags (like the LOS board).",
    shape: {
      columns: [
        { id: "todo", label: "To do" },
        { id: "in_progress", label: "In progress" },
        { id: "testing", label: "Testing" },
        { id: "done", label: "Done" },
      ],
      initialStatus: "todo",
      fields: [{ id: "f_tags", label: "Tags", type: "tags" }],
      features: { conversation: false, payloads: false },
    },
  },
  {
    id: "blank",
    name: "Blank",
    description: "Two columns, no extra fields. Shape it yourself.",
    shape: {
      columns: [
        { id: "todo", label: "To do" },
        { id: "done", label: "Done" },
      ],
      initialStatus: "todo",
      fields: [],
      features: { conversation: false, payloads: false },
    },
  },
];

export function getTemplate(id: string): BoardTemplate | undefined {
  return BOARD_TEMPLATES.find((t) => t.id === id);
}
