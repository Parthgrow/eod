import { kv } from "@vercel/kv";
import { requireAgentAuth, requireSession } from "@/lib/dal";
import { eowEntryKey, eowIndexKey, orgEowIndexKey, orgMembersKey, userKey } from "@/lib/kv-keys";
import {
  currentWeekKey,
  eodDatesInWeek,
  isValidWeekKey,
  weekRange,
  type EowEntry,
} from "@/lib/eow";

export async function GET(request: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;

  const weekParam = new URL(request.url).searchParams.get("week");
  if (weekParam && !isValidWeekKey(weekParam)) {
    return Response.json({ error: "Invalid week." }, { status: 400 });
  }

  const weekKey = weekParam ?? currentWeekKey();
  const entry = await kv.get<EowEntry>(eowEntryKey(session.userId, weekKey));

  return Response.json({ entry });
}

// Writes (creates or overwrites) a weekly summary. Two callers, same shape:
// - the agent (x-api-key header): orgId/userId come from the body, since the
//   agent writes on behalf of whichever member it's summarizing.
// - a logged-in user (session cookie): orgId/userId come from the session,
//   same trust model as /api/eod, so someone can only write their own EOW.
// v1-manual entry is a stand-in until the agent is wired up; the API shape
// doesn't change when that happens, only which auth path gets used.
export async function POST(request: Request) {
  const body = (await request.json()) as {
    orgId?: string;
    userId?: string;
    weekKey?: string;
    content?: string;
  };

  const usingAgentKey = request.headers.get("x-api-key") !== null;

  let orgId: string;
  let userId: string;
  let authorEmail: string;
  let generatedBy: EowEntry["generatedBy"];

  if (usingAgentKey) {
    const auth = await requireAgentAuth(request);
    if (auth instanceof Response) return auth;

    if (!body.orgId || !body.userId) {
      return Response.json({ error: "orgId and userId are required." }, { status: 400 });
    }
    const [isMember, user] = await Promise.all([
      kv.sismember(orgMembersKey(body.orgId), body.userId),
      kv.hgetall<{ email?: string }>(userKey(body.userId)),
    ]);
    if (!isMember || !user?.email) {
      return Response.json({ error: "Unknown user for this org." }, { status: 400 });
    }
    orgId = body.orgId;
    userId = body.userId;
    authorEmail = user.email;
    generatedBy = "agent";
  } else {
    const session = await requireSession();
    if (session instanceof Response) return session;
    orgId = session.orgId;
    userId = session.userId;
    authorEmail = session.email;
    generatedBy = "manual";
  }

  const trimmed = (body.content ?? "").trim();
  if (!trimmed) {
    return Response.json({ error: "Content is required." }, { status: 400 });
  }
  if (body.weekKey !== undefined && !isValidWeekKey(body.weekKey)) {
    return Response.json({ error: "Invalid week." }, { status: 400 });
  }

  const weekKey = body.weekKey ?? currentWeekKey();
  const { startDate, endDate } = weekRange(weekKey);
  const existing = await kv.get<EowEntry>(eowEntryKey(userId, weekKey));
  const sourceDates = await eodDatesInWeek(userId, weekKey);

  const now = Date.now();
  const entry: EowEntry = {
    userId,
    authorEmail,
    orgId,
    weekKey,
    startDate,
    endDate,
    content: trimmed,
    sourceDates,
    generatedBy,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  const score = Number(startDate.replaceAll("-", ""));
  await Promise.all([
    kv.set(eowEntryKey(userId, weekKey), entry),
    kv.zadd(eowIndexKey(userId), { score, member: weekKey }),
    kv.zadd(orgEowIndexKey(orgId), { score, member: `${weekKey}#${userId}` }),
  ]);

  return Response.json({ entry });
}
