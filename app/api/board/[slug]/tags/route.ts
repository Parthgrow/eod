import { boardContext, readJson, storeError } from "@/lib/board-api";
import { createTag, listTags, resolveTagField } from "@/lib/tags-store";

type Params = { params: Promise<{ slug: string }> };

// A tags field's list. `?field=<field id>` picks the field; without it, the
// board's first tags field (e.g. LOS on the los board).
export async function GET(request: Request, { params }: Params) {
  const { slug } = await params;
  const ctx = await boardContext(slug);
  if (ctx instanceof Response) return ctx;

  const field = resolveTagField(ctx.board, new URL(request.url).searchParams.get("field"));
  if ("error" in field) return storeError(field);

  const tags = await listTags(ctx.session.orgId, ctx.board, field);
  return Response.json({ field: field.id, tags });
}

// Adds a tag ({ name, field? }). Adding a name that already exists returns the existing tag (200).
export async function POST(request: Request, { params }: Params) {
  const { slug } = await params;
  const ctx = await boardContext(slug);
  if (ctx instanceof Response) return ctx;

  const body = await readJson(request);
  if (!body) return Response.json({ error: "Invalid request body." }, { status: 400 });

  const field = resolveTagField(ctx.board, typeof body.field === "string" ? body.field : null);
  if ("error" in field) return storeError(field);

  const result = await createTag(ctx.session.orgId, ctx.board, field, body.name, ctx.session.userId);
  if ("error" in result) return storeError(result);
  return Response.json(result, { status: result.created ? 201 : 200 });
}
