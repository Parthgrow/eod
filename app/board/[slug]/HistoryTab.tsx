"use client";

import { useEffect, useMemo, useState } from "react";
import type { Board } from "@/lib/boards";
import type { DomainEvent } from "@/lib/events/types";
import { describeEvent, type Lookup } from "@/lib/events/describe";
import { localPart, type FieldContext } from "@/app/board/[slug]/fields";

// A ticket's activity, newest first: who did what, when, and whether it came
// from the app or from Claude over MCP.

function relativeTime(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d}d ago` : new Date(ms).toLocaleDateString();
}

export default function HistoryTab({
  endpoint,
  board,
  ctx,
  version,
}: {
  endpoint: string;
  board: Board;
  ctx: FieldContext;
  version: string;
}) {
  const [events, setEvents] = useState<DomainEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    fetch(`${endpoint}/history`)
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as { history?: DomainEvent[]; error?: string };
        if (cancelled) return;
        if (!res.ok || !body.history) setError(body.error ?? "Couldn't load the history.");
        else {
          setEvents(body.history);
          setError(null);
          setNow(Date.now());
        }
      })
      .catch(() => !cancelled && setError("Network error, try again."));
    return () => {
      cancelled = true;
    };
  }, [endpoint, version]);

  const look: Lookup = useMemo(
    () => ({
      board: (id) => (id === board.id ? board : undefined),
      member: (userId) => {
        const email = ctx.membersMap.get(userId);
        return email ? localPart(email) : undefined;
      },
      project: (id) => ctx.projectsMap.get(id),
      tag: (fieldId, tagId) => ctx.tagCatalogs[fieldId]?.find((t) => t.id === tagId)?.name,
    }),
    [board, ctx.membersMap, ctx.projectsMap, ctx.tagCatalogs]
  );

  if (error) return <p className="text-sm text-red-600 dark:text-red-400">{error}</p>;
  if (!events) return <p className="text-sm text-zinc-500">Loading...</p>;
  if (events.length === 0) {
    return <p className="text-sm text-zinc-500">No activity recorded yet. Changes from now on show up here.</p>;
  }

  return (
    <ol className="flex flex-col gap-2">
      {events.map((e) => (
        <li key={e.id} className="flex items-start gap-2 text-sm">
          <span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-300 dark:bg-zinc-700" />
          <span className="min-w-0 text-zinc-700 dark:text-zinc-300">
            <span className="font-medium text-black dark:text-zinc-50">{look.member(e.actor.userId) ?? "Someone"}</span>{" "}
            {describeEvent(e, look)}
            {e.actor.via === "mcp" && (
              <span className="ml-1.5 rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                via Claude
              </span>
            )}
            <span className="ml-1.5 text-xs text-zinc-400" title={new Date(e.at).toLocaleString()}>
              {relativeTime(e.at, now)}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}
