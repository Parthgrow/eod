"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

type Row = { id: string; slug: string; title: string; prefix: string; archived: boolean };

const ghostCls = "text-xs text-zinc-500 hover:text-black dark:hover:text-white disabled:opacity-30";

export default function BoardsList({ initial, canReorder }: { initial: Row[]; canReorder: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function move(index: number, dir: -1 | 1) {
    const next = [...rows];
    [next[index], next[index + dir]] = [next[index + dir], next[index]];
    setBusy(true);
    setError(null);
    const res = await fetch("/api/boards/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: next.map((r) => r.id) }),
    });
    setBusy(false);
    if (res.ok) {
      setRows(next);
      router.refresh();
    } else {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Couldn't reorder, try again.");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <ul className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <li
            key={r.id}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-4 py-3"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-black dark:text-zinc-50 truncate">
                {r.archived ? (
                  r.title
                ) : (
                  <Link href={`/board/${r.slug}`} className="hover:underline">
                    {r.title}
                  </Link>
                )}
                {r.archived && (
                  <span className="ml-2 rounded-full bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-normal text-zinc-500">
                    Archived
                  </span>
                )}
              </p>
              <p className="text-xs text-zinc-400">
                /board/{r.slug} · {r.prefix}-…
              </p>
            </div>
            {canReorder && (
              <>
                <button type="button" className={ghostCls} disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                  ↑
                </button>
                <button
                  type="button"
                  className={ghostCls}
                  disabled={busy || i === rows.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label="Move down"
                >
                  ↓
                </button>
              </>
            )}
            <Link href={`/board/${r.slug}/settings`} className={ghostCls}>
              {r.archived ? "Restore…" : "Settings"}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
