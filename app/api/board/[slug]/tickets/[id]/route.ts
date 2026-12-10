import { boardContext, notFound, readJson, storeError } from "@/lib/board-api";
import { tagFields } from "@/lib/boards";
import { updateTicket, removeTicket, type TicketEdits } from "@/lib/tickets-store";
import { toClientTicket } from "@/lib/tickets";

type Params = { params: Promise<{ slug: string; id: string }> };

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

export async function PATCH(request: Request, { params }: Params) {
  const { slug, id } = await params;
  const ctx = await boardContext(slug);
  if (ctx instanceof Response) return ctx;

  const body = await readJson(request);
  if (!body) return Response.json({ error: "Invalid request body." }, { status: 400 });

  // A move (status) and an edit (anything else) share this one handler; only
  // the keys the client sends are applied.
  const edits: TicketEdits = {
    status: str(body.status),
    title: str(body.title),
    description: str(body.description),
    priority: str(body.priority),
    assigneeId: str(body.assigneeId),
    fields: body.fields as Record<string, unknown> | undefined,
  };
  // Older clients sent `tags` at the top level; that meant the board's first tags field.
  const firstTags = tagFields(ctx.board)[0];
  if (body.tags !== undefined && edits.fields === undefined && firstTags) {
    edits.fields = { [firstTags.id]: body.tags };
  }

  const result = await updateTicket(ctx.session.orgId, ctx.board, id, edits, { userId: ctx.session.userId });
  if (result === null) return notFound("Ticket");
  if ("error" in result) return storeError(result);
  return Response.json({ ticket: toClientTicket(result) });
}

export async function DELETE(_request: Request, { params }: Params) {
  const { slug, id } = await params;
  const ctx = await boardContext(slug);
  if (ctx instanceof Response) return ctx;

  const removed = await removeTicket(ctx.session.orgId, ctx.board.id, id, { userId: ctx.session.userId });
  if (!removed) return notFound("Ticket");
  return Response.json({ ok: true });
}
