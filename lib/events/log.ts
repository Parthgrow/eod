import "server-only";
import { kv } from "@vercel/kv";
import { orgEventsDayKey, ticketHistoryKey } from "@/lib/kv-keys";
import type { Actor, DomainEvent, NewEvent } from "@/lib/events/types";

// The activity log's storage. Writes are best-effort: an event that fails to
// save is logged and dropped — it never fails the change that caused it (the
// ticket / EOD / board write has already happened by then).

const DAY_RETENTION_S = 90 * 24 * 60 * 60; // org day keys
export const TICKET_HISTORY_MAX = 200; // per ticket, newest kept
const DELETED_TICKET_RETENTION_S = 30 * 24 * 60 * 60;

export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10); // UTC day
}

export async function recordEvents(orgId: string, actor: Actor, events: NewEvent[]): Promise<void> {
  if (events.length === 0) return;
  try {
    const at = Date.now();
    const pipe = kv.pipeline();
    const touchedDays = new Set<string>();
    events.forEach((e, i) => {
      const event = {
        ...e,
        id: crypto.randomUUID(),
        v: 1,
        at: at + i, // keeps order within one change, and makes members unique
        orgId,
        actor: { userId: actor.userId, via: actor.via ?? "web" },
      } as DomainEvent;
      const day = dayOf(event.at);
      pipe.zadd(orgEventsDayKey(orgId, day), { score: event.at, member: event });
      touchedDays.add(day);
      if ("ticket" in event) {
        const key = ticketHistoryKey(orgId, event.ticket.id);
        pipe.lpush(key, event);
        pipe.ltrim(key, 0, TICKET_HISTORY_MAX - 1);
        // A deleted ticket's history is kept a while (for digests), then goes.
        if (event.type === "ticket.deleted") pipe.expire(key, DELETED_TICKET_RETENTION_S);
      }
    });
    for (const day of touchedDays) pipe.expire(orgEventsDayKey(orgId, day), DAY_RETENTION_S);
    await pipe.exec();
  } catch (err) {
    console.error("[events] failed to record", events.map((e) => e.type), err);
  }
}

export async function recordEvent(orgId: string, actor: Actor, event: NewEvent): Promise<void> {
  return recordEvents(orgId, actor, [event]);
}

// Everything in [fromMs, toMs), oldest first. Reads one key per UTC day covered.
export async function listOrgEvents(orgId: string, fromMs: number, toMs: number): Promise<DomainEvent[]> {
  const days: string[] = [];
  for (let d = Date.parse(`${dayOf(fromMs)}T00:00:00.000Z`); d < toMs; d += 24 * 60 * 60 * 1000) days.push(dayOf(d));
  const chunks = await Promise.all(
    days.map((day) =>
      kv.zrange<DomainEvent[]>(orgEventsDayKey(orgId, day), fromMs, `(${toMs}`, { byScore: true })
    )
  );
  return chunks.flat().sort((a, b) => a.at - b.at);
}

// A ticket's history, newest first.
export async function listTicketHistory(orgId: string, ticketId: string, limit = 50): Promise<DomainEvent[]> {
  return kv.lrange<DomainEvent>(ticketHistoryKey(orgId, ticketId), 0, Math.min(limit, TICKET_HISTORY_MAX) - 1);
}
