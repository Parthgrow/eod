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

// Agent-only: writes (creates or overwrites) a weekly summary on behalf of a
// user. There is no browser-facing equivalent — EOW content only ever comes
// from here.
export async function POST(request: Request) {
  const auth = await requireAgentAuth(request);
  if (auth instanceof Response) return auth;

  const { orgId, userId, weekKey: weekInput, content } = (await request.json()) as {
    orgId?: string;
    userId?: string;
    weekKey?: string;
    content?: string;
  };

  const trimmed = (content ?? "").trim();
  if (!trimmed) {
    return Response.json({ error: "Content is required." }, { status: 400 });
  }
  if (!orgId || !userId) {
    return Response.json({ error: "orgId and userId are required." }, { status: 400 });
  }
  if (weekInput !== undefined && !isValidWeekKey(weekInput)) {
    return Response.json({ error: "Invalid week." }, { status: 400 });
  }

  const [isMember, user] = await Promise.all([
    kv.sismember(orgMembersKey(orgId), userId),
    kv.hgetall<{ email?: string }>(userKey(userId)),
  ]);
  if (!isMember || !user?.email) {
    return Response.json({ error: "Unknown user for this org." }, { status: 400 });
  }

  const weekKey = weekInput ?? currentWeekKey();
  const { startDate, endDate } = weekRange(weekKey);
  const existing = await kv.get<EowEntry>(eowEntryKey(userId, weekKey));
  const sourceDates = await eodDatesInWeek(userId, weekKey);

  const now = Date.now();
  const entry: EowEntry = {
    userId,
    authorEmail: user.email,
    orgId,
    weekKey,
    startDate,
    endDate,
    content: trimmed,
    sourceDates,
    generatedBy: "agent",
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
