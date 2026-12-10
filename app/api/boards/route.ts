import { requireSession } from "@/lib/dal";
import { readJson, storeError } from "@/lib/board-api";
import { requireCan, roleOf } from "@/lib/authz";
import { boardPermissions } from "@/lib/permissions";
import { BOARD_TEMPLATES } from "@/lib/board-templates";
import { createBoard, listBoards } from "@/lib/boards-store";

// The workspace's boards (tab order), what the caller may do with them, and
// the templates a new board can start from.
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const [boards, role] = await Promise.all([listBoards(session.orgId), roleOf(session)]);
  return Response.json({
    boards,
    permissions: boardPermissions(role),
    templates: BOARD_TEMPLATES.map(({ id, name, description }) => ({ id, name, description })),
  });
}

// Creates a board: { title, template?, slug?, prefix? }.
export async function POST(request: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const allowed = await requireCan(session, "board.create");
  if (allowed !== true) return allowed;

  const body = await readJson(request);
  if (!body) return Response.json({ error: "Invalid request body." }, { status: 400 });

  const result = await createBoard(session.orgId, body, { userId: session.userId });
  if ("error" in result) return storeError(result);
  return Response.json({ board: result }, { status: 201 });
}
