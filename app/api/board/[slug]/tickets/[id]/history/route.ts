import { boardContext, notFound } from "@/lib/board-api";
import { ticketExists } from "@/lib/tickets-store";
import { listTicketHistory } from "@/lib/events/log";

type Params = { params: Promise<{ slug: string; id: string }> };

// A ticket's activity history, newest first (see lib/events).
export async function GET(_request: Request, { params }: Params) {
  const { slug, id } = await params;
  const ctx = await boardContext(slug);
  if (ctx instanceof Response) return ctx;
  if (!(await ticketExists(ctx.session.orgId, ctx.board.id, id))) return notFound("Ticket");

  return Response.json({ history: await listTicketHistory(ctx.session.orgId, id) });
}
