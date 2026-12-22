"use client";

import { useState } from "react";

type Status = "idle" | "saving" | "saved" | "error";

const inputClass =
  "w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-5 py-3 text-sm outline-none focus:border-black dark:focus:border-sun resize-none";
const buttonClass =
  "rounded-full bg-sun text-night hover:bg-amber-400 transition-colors px-4 py-2 text-sm font-medium disabled:opacity-50";

export default function EowForm({
  currentWeekKey,
  currentWeekRange,
  initialCurrentContent,
  previousWeekKey,
  previousWeekRange,
  initialPreviousContent,
}: {
  currentWeekKey: string;
  currentWeekRange: string;
  initialCurrentContent: string;
  previousWeekKey: string;
  previousWeekRange: string;
  initialPreviousContent: string;
}) {
  // This week: editable, saving upserts the entry.
  const [value, setValue] = useState(initialCurrentContent);
  const [status, setStatus] = useState<Status>("idle");

  // Previous week: also editable (upsert), hidden behind a button.
  const [showPrevious, setShowPrevious] = useState(false);
  const [pValue, setPValue] = useState(initialPreviousContent);
  const [pStatus, setPStatus] = useState<Status>("idle");

  async function saveEntry(content: string, weekKey: string) {
    return fetch("/api/eow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, weekKey }),
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!value.trim()) return;

    setStatus("saving");
    const res = await saveEntry(value, currentWeekKey);
    setStatus(res.ok ? "saved" : "error");
  }

  async function handlePreviousSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pValue.trim()) return;

    setPStatus("saving");
    const res = await saveEntry(pValue, previousWeekKey);
    setPStatus(res.ok ? "saved" : "error");
  }

  return (
    <div className="w-full flex flex-col gap-6">
      <form onSubmit={handleSubmit} className="w-full flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
            This week · {currentWeekRange}
          </h2>
        </div>
        <textarea
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setStatus("idle");
          }}
          placeholder="Write this week's summary here"
          rows={4}
          className={inputClass}
        />
        <div className="flex items-center gap-3">
          <button type="submit" disabled={status === "saving" || !value.trim()} className={buttonClass}>
            {status === "saving" ? "Saving..." : "Save"}
          </button>
          {status === "saved" && <span className="text-sm text-zinc-500">Saved</span>}
          {status === "error" && (
            <span className="text-sm text-red-600 dark:text-red-400">Couldn&apos;t save, try again.</span>
          )}
        </div>
      </form>

      <div className="w-full border-t border-zinc-200 dark:border-zinc-800 pt-4">
        {!showPrevious ? (
          <button
            type="button"
            onClick={() => setShowPrevious(true)}
            className="text-sm font-medium text-zinc-500 hover:text-black dark:hover:text-white"
          >
            {initialPreviousContent ? "Edit previous week's EOW" : "+ Add previous week's EOW"}
          </button>
        ) : (
          <div className="w-full flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
                Previous week · {previousWeekRange}
              </h2>
              <button
                type="button"
                onClick={() => setShowPrevious(false)}
                className="text-xs text-zinc-400 hover:text-black dark:hover:text-white"
              >
                Hide
              </button>
            </div>

            <form onSubmit={handlePreviousSubmit} className="w-full flex flex-col gap-4">
              <textarea
                value={pValue}
                onChange={(e) => {
                  setPValue(e.target.value);
                  setPStatus("idle");
                }}
                placeholder="Write the previous week's summary here"
                rows={4}
                className={inputClass}
              />
              <div className="flex items-center gap-3">
                <button type="submit" disabled={pStatus === "saving" || !pValue.trim()} className={buttonClass}>
                  {pStatus === "saving" ? "Saving..." : "Save"}
                </button>
                {pStatus === "saved" && <span className="text-sm text-zinc-500">Saved</span>}
                {pStatus === "error" && (
                  <span className="text-sm text-red-600 dark:text-red-400">Couldn&apos;t save, try again.</span>
                )}
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
