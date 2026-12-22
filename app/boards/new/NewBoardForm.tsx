"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { slugify, suggestPrefix } from "@/lib/boards";

type TemplateCard = { id: string; name: string; description: string; columns: string[]; fields: string[] };

const inputCls =
  "w-full rounded-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-4 py-2 text-sm outline-none focus:border-black dark:focus:border-sun";
const btnCls =
  "rounded-full bg-sun text-night hover:bg-amber-400 transition-colors px-4 py-2 text-sm font-medium disabled:opacity-50";

export default function NewBoardForm({ templates }: { templates: TemplateCard[] }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState(templates[0]?.id ?? "kanban");
  // Left untouched, slug and prefix follow the title; editing them pins them.
  const [slug, setSlug] = useState<string | null>(null);
  const [prefix, setPrefix] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shownSlug = slug ?? slugify(title);
  const shownPrefix = prefix ?? (title.trim() ? suggestPrefix(title) : "");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setError(null);
    const res = await fetch("/api/boards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Only send slug / prefix if the person set them; otherwise the server
      // derives them and makes them unique.
      body: JSON.stringify({
        title: title.trim(),
        template,
        ...(slug !== null ? { slug } : {}),
        ...(prefix !== null ? { prefix } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { board?: { slug: string }; error?: string };
    if (res.ok && body.board) {
      router.push(`/board/${body.board.slug}`);
      router.refresh();
      return;
    }
    setError(body.error ?? "Couldn't create the board, try again.");
    setSaving(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-zinc-500">Board name</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Hiring, Sales pipeline, Bugs"
          maxLength={40}
          autoFocus
          className={inputCls}
        />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-xs font-medium text-zinc-500">Start from</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {templates.map((t) => {
            const on = template === t.id;
            return (
              <label
                key={t.id}
                className={
                  "cursor-pointer rounded-xl border p-3 flex flex-col gap-1 transition-colors " +
                  (on
                    ? "border-black dark:border-white bg-white dark:bg-zinc-900"
                    : "border-zinc-200 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/60 hover:border-zinc-400")
                }
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="template"
                    value={t.id}
                    checked={on}
                    onChange={() => setTemplate(t.id)}
                    className="accent-black dark:accent-white"
                  />
                  <span className="text-sm font-medium text-black dark:text-zinc-50">{t.name}</span>
                </span>
                <span className="text-xs text-zinc-500">{t.description}</span>
                <span className="text-[11px] text-zinc-400">
                  {t.columns.join(" → ")}
                  {t.fields.length > 0 && ` · Fields: ${t.fields.join(", ")}`}
                </span>
              </label>
            );
          })}
        </div>
        <p className="text-xs text-zinc-400">You can rename columns and add or remove fields after creating it.</p>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-zinc-500">URL</span>
          <span className="flex items-center gap-1 text-sm text-zinc-400">
            /board/
            <input
              value={shownSlug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              placeholder="hiring"
              className={inputCls}
            />
          </span>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-zinc-500">Ticket prefix</span>
          <span className="flex items-center gap-2 text-sm text-zinc-400">
            <input
              value={shownPrefix}
              onChange={(e) => setPrefix(e.target.value.toUpperCase())}
              placeholder="HIR"
              maxLength={6}
              className={inputCls}
            />
            <span className="shrink-0">{shownPrefix ? `${shownPrefix}-1` : ""}</span>
          </span>
        </label>
      </div>

      <div className="flex items-center gap-3">
        <button type="submit" disabled={saving || !title.trim()} className={btnCls}>
          {saving ? "Creating..." : "Create board"}
        </button>
        {error && <span className="text-sm text-red-600 dark:text-red-400">{error}</span>}
      </div>
    </form>
  );
}
