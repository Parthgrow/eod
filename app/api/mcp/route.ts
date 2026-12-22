import { requireMcpIdentity } from "@/lib/mcp/auth";
import { handleMcpRequest, methodNotAllowed } from "@/lib/mcp/http";

// Remote MCP endpoint (Streamable HTTP, stateless).
// Auth: `Authorization: Bearer <token>`, a token generated on /settings.
export async function POST(req: Request) {
  const identity = await requireMcpIdentity(req);
  if (identity instanceof Response) return identity;
  return handleMcpRequest(req, identity);
}

export async function GET() {
  return methodNotAllowed();
}

export async function DELETE() {
  return methodNotAllowed();
}
