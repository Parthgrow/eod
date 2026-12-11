import { requireSession } from "@/lib/dal";
import { readJson } from "@/lib/board-api";
import { requireCan, roleOf } from "@/lib/authz";
import { roleCan } from "@/lib/permissions";
import { validateAiSettingsPatch } from "@/lib/ai/settings";
import { getAiSettings, getMonthUsage, updateAiSettings } from "@/lib/ai/stores";
import { getGateway } from "@/lib/ai/gateway";

// The workspace's AI settings, this month's estimated usage, and whether this
// deployment can call a model at all (never reveals the key itself).
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const [settings, usage, role] = await Promise.all([
    getAiSettings(session.orgId),
    getMonthUsage(session.orgId),
    roleOf(session),
  ]);
  return Response.json({
    settings,
    usage,
    provider: getGateway().name, // "anthropic" | "fake" | "off"
    canManage: roleCan(role, "ai.manage"),
  });
}

// Partial update: { enabled?, timezone?, digestHour?, monthlyBudgetUsd? }.
export async function PATCH(request: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const allowed = await requireCan(session, "ai.manage");
  if (allowed !== true) return allowed;

  const body = await readJson(request);
  if (!body) return Response.json({ error: "Invalid request body." }, { status: 400 });
  const patch = validateAiSettingsPatch(body);
  if ("error" in patch) return Response.json({ error: patch.error }, { status: 400 });

  const settings = await updateAiSettings(session.orgId, patch, { userId: session.userId });
  return Response.json({ settings });
}
