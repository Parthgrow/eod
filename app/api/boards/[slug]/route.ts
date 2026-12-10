import { requireSession } from "@/lib/dal";
import { readJson, storeError } from "@/lib/board-api";
import { requireCan } from "@/lib/authz";
import { opAction, type BoardOp } from "@/lib/board-ops";
import { getBoardBySlug, updateBoard } from "@/lib/boards-store";

type Params = { params: Promise<{ slug: string }> };

// One board's definition, archived boards included (settings can restore them).
export async function GET(_request: Request, { params }: Params) {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const { slug } = await params;
  const board = await getBoardBySlug(session.orgId, slug);
  if (!board) return Response.json({ error: "Unknown board." }, { status: 404 });
  return Response.json({ board });
}

// Edits a board: { version, ops: BoardOp[] } (see lib/board-ops.ts). `version`
// is the board version the editor loaded; a stale one gets a 409.
export async function PATCH(request: Request, { params }: Params) {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const { slug } = await params;
  const board = await getBoardBySlug(session.orgId, slug);
  if (!board) return Response.json({ error: "Unknown board." }, { status: 404 });

  const body = await readJson(request);
  if (!body || !Array.isArray(body.ops)) {
    return Response.json({ error: "Send { version, ops: [...] }." }, { status: 400 });
  }
  const ops = body.ops as BoardOp[];
  if (ops.some((op) => !op || typeof op !== "object")) {
    return Response.json({ error: "Invalid operation." }, { status: 400 });
  }

  for (const action of new Set(ops.map(opAction))) {
    const allowed = await requireCan(session, action);
    if (allowed !== true) return allowed;
  }

  const version = typeof body.version === "number" ? body.version : undefined;
  const result = await updateBoard(session.orgId, board.id, ops, version, { userId: session.userId });
  if ("error" in result) return storeError(result);
  return Response.json({ board: result });
}
