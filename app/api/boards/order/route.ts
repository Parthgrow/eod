import { requireSession } from "@/lib/dal";
import { readJson, storeError } from "@/lib/board-api";
import { requireCan } from "@/lib/authz";
import { reorderBoards } from "@/lib/boards-store";

// Sets the tab order: { ids: boardId[] } listing every board, archived ones included.
export async function PUT(request: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const allowed = await requireCan(session, "board.reorder");
  if (allowed !== true) return allowed;

  const body = await readJson(request);
  if (!body) return Response.json({ error: "Invalid request body." }, { status: 400 });

  const result = await reorderBoards(session.orgId, body.ids);
  if ("error" in result) return storeError(result);
  return Response.json({ boards: result });
}
