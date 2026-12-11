"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { AiSettings } from "@/lib/ai/settings";

type Usage = { month: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number };

const inputCls =
  "rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm outline-none focus:border-black dark:focus:border-white disabled:opacity-60";
const btnCls =
  "rounded-full bg-black dark:bg-white text-white dark:text-black px-4 py-1.5 text-sm font-medium disabled:opacity-40";
const cardCls = "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 flex flex-col gap-4";

const COMMON_ZONES = ["Asia/Kolkata", "UTC", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Asia/Singapore", "Asia/Dubai"];

function hourLabel(h: number): string {
  return `${String(h).padStart(2, "0")}:00`;
}

export default function AiSettingsForm({
  initial,
  usage,
  provider,
  canManage,
}: {
  initial: AiSettings;
  usage: Usage;
  provider: "anthropic" | "fake" | "off";
  canManage: boolean;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  const zones = useMemo(() => {
    const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : COMMON_ZONES;
    return Array.from(new Set([draft.timezone, ...COMMON_ZONES, ...all]));
  }, [draft.timezone]);

  const dirty =
    draft.timezone !== saved.timezone || draft.digestHour !== saved.digestHour || draft.monthlyBudgetUsd !== saved.monthlyBudgetUsd;

  async function save(patch: Partial<AiSettings>, done: string) {
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/ai/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const body = (await res.json().catch(() => ({}))) as { settings?: AiSettings; error?: string };
    setBusy(false);
    if (!res.ok || !body.settings) {
      setMessage({ error: true, text: body.error ?? "Couldn't save, try again." });
      return;
    }
    setSaved(body.settings);
    setDraft(body.settings);
    setMessage({ error: false, text: done });
    router.refresh();
  }

  const disabled = !canManage || busy;
  const budgetUsedPct = saved.monthlyBudgetUsd > 0 ? Math.min(100, (usage.costUsd / saved.monthlyBudgetUsd) * 100) : 100;

  return (
    <div className="flex flex-col gap-6">
      {provider !== "anthropic" && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          {provider === "fake"
            ? "This server uses a fake model (development mode): AI features return sample output and cost nothing."
            : "No Anthropic API key is set up on the server yet, so AI features will show their non-AI version (plain lists, no summaries)."}
        </div>
      )}
      {!canManage && <p className="text-sm text-zinc-500">You can see these settings but not change them.</p>}
      {message && (
        <p className={"text-sm " + (message.error ? "text-red-600 dark:text-red-400" : "text-zinc-500")} role="status">
          {message.text}
        </p>
      )}

      <section className={cardCls}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-medium text-black dark:text-zinc-50">AI features</h2>
            <p className="mt-1 text-xs text-zinc-500">
              {`${saved.enabled ? "On" : "Off"} for this workspace. The first feature is a morning digest of what moved yesterday, what's blocked and who's on what.`}
            </p>
          </div>
          <button
            type="button"
            className={`${btnCls} shrink-0 whitespace-nowrap`}
            disabled={disabled}
            onClick={() => {
              if (!saved.enabled && !window.confirm("Turn AI on? Ticket titles, EOD text and member names for each day will be sent to Anthropic (Claude) to write the digest.")) return;
              void save({ enabled: !saved.enabled }, saved.enabled ? "AI turned off." : "AI turned on.");
            }}
          >
            {saved.enabled ? "Turn off" : "Turn on"}
          </button>
        </div>
        <p className="text-xs text-zinc-400">
          When on, the day&apos;s ticket titles and changes, EOD text and member names are sent to Anthropic&apos;s API
          (model: Claude Opus 5.5) to write summaries. Nothing is sent while it&apos;s off.
        </p>
      </section>

      <section className={cardCls}>
        <h2 className="text-sm font-medium text-black dark:text-zinc-50">Schedule and budget</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 sm:col-span-1">
            <span className="text-xs text-zinc-500">Time zone</span>
            <select
              value={draft.timezone}
              onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}
              disabled={disabled}
              className={inputCls}
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-zinc-500">Digest ready at</span>
            <select
              value={draft.digestHour}
              onChange={(e) => setDraft({ ...draft, digestHour: Number(e.target.value) })}
              disabled={disabled}
              className={inputCls}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {hourLabel(h)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-zinc-500">Monthly budget (USD)</span>
            <input
              type="number"
              min={0}
              max={500}
              step={1}
              value={draft.monthlyBudgetUsd}
              onChange={(e) => setDraft({ ...draft, monthlyBudgetUsd: Number(e.target.value) })}
              disabled={disabled}
              className={inputCls}
            />
          </label>
        </div>
        <p className="text-xs text-zinc-400">
          Past the budget, AI features keep working but show their non-AI version until next month.
        </p>
        <div>
          <button
            type="button"
            className={btnCls}
            disabled={disabled || !dirty}
            onClick={() =>
              save(
                { timezone: draft.timezone, digestHour: draft.digestHour, monthlyBudgetUsd: draft.monthlyBudgetUsd },
                "Saved."
              )
            }
          >
            Save
          </button>
        </div>
      </section>

      <section className={cardCls}>
        <h2 className="text-sm font-medium text-black dark:text-zinc-50">Usage this month ({usage.month})</h2>
        <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div className="h-full bg-black dark:bg-white" style={{ width: `${budgetUsedPct}%` }} />
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          ${usage.costUsd.toFixed(2)} of ${saved.monthlyBudgetUsd.toFixed(2)} · {usage.calls} call{usage.calls === 1 ? "" : "s"} ·{" "}
          {(usage.inputTokens + usage.outputTokens).toLocaleString()} tokens
        </p>
        <p className="text-xs text-zinc-400">An estimate from list prices; your Anthropic Console shows the actual bill.</p>
      </section>
    </div>
  );
}
