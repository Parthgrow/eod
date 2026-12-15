import { boardContext, notFound, readJson, storeError } from "@/lib/board-api";
import { MAX_HIGHLIGHTS_PER_BOARD } from "@/lib/highlights";
import { setHighlight } from "@/lib/highlights-store";

type Params = { params: Promise<{ slug: string; id: string }> };

// Highlights are personal: the user always comes from the session, so nobody
// can change another person's highlights.
export async function PUT(request: Request, { params }: Params) {
  const { slug, id } = await params;
  const ctx = await boardContext(slug);
  if (ctx instanceof Response) return ctx;

  const body = await readJson(request);
  if (!body || typeof body.highlighted !== "boolean") {
    return Response.json({ error: "Send { highlighted: true | false }." }, { status: 400 });
  }

  const result = await setHighlight(ctx.session.orgId, ctx.board.id, ctx.session.userId, id, body.highlighted);
  if (result === null) return notFound("Ticket");
  if ("error" in result) return storeError(result);
  return Response.json({ ...result, max: MAX_HIGHLIGHTS_PER_BOARD });
}
