"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

type Option = { id: string; name: string; kind: "personal" | "team"; role: "admin" | "member" };

// Dropdown of the workspaces you're in. Switching re-issues the session and
// reloads the home page (the page you were on may not exist in the other one).
export default function WorkspaceSwitcher({ workspaces, current }: { workspaces: Option[]; current: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const active = workspaces.find((w) => w.id === current);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function switchTo(id: string) {
    if (id === current) return setOpen(false);
    setBusy(id);
    setError(null);
    const res = await fetch("/api/workspaces/switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId: id }),
    });
    if (res.ok) {
      window.location.assign("/");
      return;
    }
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setError(body.error ?? "Couldn't switch, try again.");
    setBusy(null);
  }

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex max-w-[16rem] items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
      >
        <span className="truncate">{active?.name ?? "Workspace"}</span>
        <span aria-hidden className="text-xs text-zinc-400">
          ▾
        </span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-50 mt-1 w-64 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-zinc-900"
        >
          {workspaces.map((w) => (
            <button
              key={w.id}
              type="button"
              role="menuitem"
              disabled={busy !== null}
              onClick={() => switchTo(w.id)}
              className={
                "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm disabled:opacity-50 " +
                (w.id === current
                  ? "bg-zinc-100 text-black dark:bg-zinc-800 dark:text-white"
                  : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60")
              }
            >
              <span className="truncate">{w.name}</span>
              <span className="shrink-0 text-[11px] text-zinc-400">
                {busy === w.id ? "Opening…" : w.id === current ? "Current" : w.role === "admin" && w.kind !== "personal" ? "Admin" : ""}
              </span>
            </button>
          ))}
          <div className="my-1 h-px bg-zinc-100 dark:bg-zinc-800" />
          <Link
            href="/workspaces/new"
            onClick={() => setOpen(false)}
            className="block rounded-lg px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
          >
            + Create workspace
          </Link>
          {error && <p className="px-3 py-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
        </div>
      )}
    </div>
  );
}
