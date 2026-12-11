import { boardContext, readJson, storeError } from "@/lib/board-api";
import { listTickets, createTicket } from "@/lib/tickets-store";
import { toClientTicket } from "@/lib/tickets";

type Params = { params: Promise<{ slug: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { slug } = await params;
  const ctx = await boardContext(slug);
  if (ctx instanceof Response) return ctx;

  const tickets = await listTickets(ctx.session.orgId, ctx.board);
  return Response.json({ tickets: tickets.map(toClientTicket) });
}

export async function POST(request: Request, { params }: Params) {
  const { slug } = await params;
  const ctx = await boardContext(slug);
  if (ctx instanceof Response) return ctx;

  const input = await readJson(request);
  if (!input) return Response.json({ error: "Invalid request body." }, { status: 400 });

  const result = await createTicket(ctx.session.orgId, ctx.board, input, { userId: ctx.session.userId });
  if ("error" in result) return storeError(result);
  return Response.json({ ticket: toClientTicket(result) });
}
