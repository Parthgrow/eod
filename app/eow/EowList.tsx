"use client";

import { useState } from "react";
import type { EowPage } from "@/lib/eow";

export default function EowList({ initialPage }: { initialPage: EowPage }) {
  const [data, setData] = useState(initialPage);
  const [loading, setLoading] = useState(false);

  async function goToPage(page: number) {
    if (page < 0 || page >= data.totalPages || loading) return;
    setLoading(true);
    const res = await fetch(`/api/eow/entries?page=${page}`);
    if (res.ok) {
      setData(await res.json());
    }
    setLoading(false);
  }

  return (
    <div className="flex flex-col gap-4">
      {data.entries.length === 0 ? (
        <p className="text-sm text-zinc-500">No EOW&apos;s yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.entries.map((entry) => (
            <li
              key={`${entry.userId}#${entry.weekKey}`}
              className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4"
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-xs text-zinc-500">
                  {entry.weekKey} · {entry.startDate}–{entry.endDate}
                </p>
                <p className="text-xs text-zinc-400 truncate">{entry.authorEmail}</p>
              </div>
              <p className="text-sm text-black dark:text-zinc-50 whitespace-pre-wrap">{entry.content}</p>
            </li>
          ))}
        </ul>
      )}

      {data.totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            onClick={() => goToPage(data.page - 1)}
            disabled={data.page === 0 || loading}
            className="text-sm text-zinc-500 hover:text-black dark:hover:text-white disabled:opacity-30"
          >
            Previous
          </button>
          <span className="text-xs text-zinc-400">
            Page {data.page + 1} of {data.totalPages}
          </span>
          <button
            type="button"
            onClick={() => goToPage(data.page + 1)}
            disabled={data.page >= data.totalPages - 1 || loading}
            className="text-sm text-zinc-500 hover:text-black dark:hover:text-white disabled:opacity-30"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
