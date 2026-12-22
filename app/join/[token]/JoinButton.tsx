"use client";

import { useState } from "react";

export default function JoinButton({ token, label }: { token: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/join/${encodeURIComponent(token)}`, { method: "POST" });
    if (res.ok) {
      window.location.assign("/board");
      return;
    }
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setError(body.error ?? "Couldn't join, try again.");
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={join}
        disabled={busy}
        className="rounded-full bg-sun text-night hover:bg-amber-400 transition-colors px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {busy ? "Joining..." : label}
      </button>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
