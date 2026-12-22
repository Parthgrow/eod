"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Board, FieldDef, FieldType } from "@/lib/boards";
import type { BoardOp } from "@/lib/board-ops";
import type { BoardPermissions } from "@/lib/permissions";

// Edits one board. Every change is sent as a small list of operations together
// with the board version this page loaded; the server refuses a stale version
// (someone else saved meanwhile) instead of overwriting their change.

const inputCls =
  "rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm outline-none focus:border-black dark:focus:border-sun disabled:opacity-60";
const btnCls =
  "rounded-full bg-sun text-night hover:bg-amber-400 transition-colors px-3 py-1 text-xs font-medium disabled:opacity-40";
const ghostCls = "text-xs text-zinc-500 hover:text-black dark:hover:text-white disabled:opacity-40";
const dangerCls = "text-xs text-zinc-500 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40";
const sectionCls =
  "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 flex flex-col gap-4";

const TYPE_LABELS: Record<FieldType, string> = {
  text: "Text",
  select: "Single choice",
  tags: "Tags (multi-select)",
  member: "Member",
  project: "Project",
};

export default function BoardSettings({
  initial,
  columnCounts,
  permissions,
}: {
  initial: Board;
  columnCounts: Record<string, number>;
  permissions: BoardPermissions;
}) {
  const router = useRouter();
  const [board, setBoard] = useState(initial);
  const [counts, setCounts] = useState(columnCounts);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canEdit = permissions.canEdit && !board.archivedAt;

  // Sends operations; returns true on success.
  async function apply(ops: BoardOp[], done?: string): Promise<boolean> {
    if (ops.length === 0) return true;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/boards/${board.slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: board.version, ops }),
    });
    const body = (await res.json().catch(() => ({}))) as { board?: Board; error?: string };
    setBusy(false);
    if (!res.ok || !body.board) {
      setError(body.error ?? "Couldn't save, try again.");
      return false;
    }
    // Tickets in a removed column now sit in the column they were moved to.
    for (const op of ops) {
      if (op.op === "removeColumn") {
        setCounts((c) => ({ ...c, [op.moveTo]: (c[op.moveTo] ?? 0) + (c[op.id] ?? 0), [op.id]: 0 }));
      }
    }
    const slugChanged = body.board.slug !== board.slug;
    setBoard(body.board);
    setNotice(done ?? "Saved.");
    if (slugChanged) router.replace(`/board/${body.board.slug}/settings`);
    router.refresh();
    return true;
  }

  return (
    <div className="flex flex-col gap-6">
      {board.archivedAt && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          This board is archived. Its tickets are kept but hidden. Restore it to use or edit it again.
        </div>
      )}
      {!permissions.canEdit && (
        <p className="text-sm text-zinc-500">You can view this board&apos;s settings but not change them.</p>
      )}
      {(error || notice) && (
        <p className={"text-sm " + (error ? "text-red-600 dark:text-red-400" : "text-zinc-500")} role="status">
          {error ?? notice}
        </p>
      )}

      <GeneralSection board={board} disabled={!canEdit || busy} apply={apply} />
      <ColumnsSection board={board} counts={counts} disabled={!canEdit || busy} apply={apply} />
      <FieldsSection board={board} disabled={!canEdit || busy} apply={apply} />

      {permissions.canArchive && (
        <section className={sectionCls}>
          <h2 className="text-sm font-medium text-black dark:text-zinc-50">
            {board.archivedAt ? "Restore board" : "Archive board"}
          </h2>
          <p className="text-xs text-zinc-500">
            {board.archivedAt
              ? "Brings the board and its tickets back into the tabs."
              : "Hides the board and its tickets from everyone. Nothing is deleted; you can restore it from All boards."}
          </p>
          <div>
            {board.archivedAt ? (
              <button type="button" className={btnCls} disabled={busy} onClick={() => apply([{ op: "restore" }], "Restored.")}>
                Restore board
              </button>
            ) : (
              <button
                type="button"
                className="rounded-full border border-red-300 dark:border-red-900 px-3 py-1 text-xs font-medium text-red-700 dark:text-red-300 disabled:opacity-40"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm(`Archive "${board.title}"? Its tickets will be hidden until it's restored.`)) return;
                  if (await apply([{ op: "archive" }], "Archived.")) router.push("/boards");
                }}
              >
                Archive board
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

type Apply = (ops: BoardOp[], done?: string) => Promise<boolean>;

function GeneralSection({ board, disabled, apply }: { board: Board; disabled: boolean; apply: Apply }) {
  const [title, setTitle] = useState(board.title);
  const [slug, setSlug] = useState(board.slug);
  const [prefix, setPrefix] = useState(board.prefix);
  const [conversation, setConversation] = useState(board.features.conversation);
  const [payloads, setPayloads] = useState(board.features.payloads);

  const ops: BoardOp[] = [];
  if (title.trim() !== board.title) ops.push({ op: "rename", title });
  if (slug.trim() !== board.slug) ops.push({ op: "setSlug", slug });
  if (prefix.trim().toUpperCase() !== board.prefix) ops.push({ op: "setPrefix", prefix });
  if (conversation !== board.features.conversation || payloads !== board.features.payloads) {
    ops.push({ op: "setFeatures", conversation, payloads });
  }

  return (
    <section className={sectionCls}>
      <h2 className="text-sm font-medium text-black dark:text-zinc-50">General</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-zinc-500">Name</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={40} disabled={disabled} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-zinc-500">URL: /board/…</span>
          <input value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} disabled={disabled} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-zinc-500">Ticket prefix</span>
          <input
            value={prefix}
            onChange={(e) => setPrefix(e.target.value.toUpperCase())}
            maxLength={6}
            disabled={disabled}
            className={inputCls}
          />
        </label>
      </div>
      {(board.prefixAliases ?? []).length > 0 && (
        <p className="text-xs text-zinc-400">
          Earlier prefixes still work: {(board.prefixAliases ?? []).map((p) => `${p}-…`).join(", ")}
        </p>
      )}
      <div className="flex flex-wrap gap-5 text-sm text-zinc-700 dark:text-zinc-300">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={conversation} onChange={(e) => setConversation(e.target.checked)} disabled={disabled} />
          Conversation on tickets
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={payloads} onChange={(e) => setPayloads(e.target.checked)} disabled={disabled} />
          API payloads on tickets
        </label>
      </div>
      <div>
        <button type="button" className={btnCls} disabled={disabled || ops.length === 0} onClick={() => apply(ops)}>
          Save
        </button>
      </div>
    </section>
  );
}

function ColumnsSection({
  board,
  counts,
  disabled,
  apply,
}: {
  board: Board;
  counts: Record<string, number>;
  disabled: boolean;
  apply: Apply;
}) {
  const [newLabel, setNewLabel] = useState("");
  const ids = board.columns.map((c) => c.id);

  function move(index: number, dir: -1 | 1) {
    const next = [...ids];
    [next[index], next[index + dir]] = [next[index + dir], next[index]];
    void apply([{ op: "reorderColumns", ids: next }]);
  }

  return (
    <section className={sectionCls}>
      <div>
        <h2 className="text-sm font-medium text-black dark:text-zinc-50">Columns</h2>
        <p className="text-xs text-zinc-500">The stages a ticket moves through, left to right. New tickets start in the marked column.</p>
      </div>
      <ul className="flex flex-col gap-2">
        {board.columns.map((c, i) => (
          <ColumnRow
            key={c.id}
            board={board}
            columnId={c.id}
            label={c.label}
            count={counts[c.id] ?? 0}
            first={i === 0}
            last={i === board.columns.length - 1}
            disabled={disabled}
            apply={apply}
            onMove={(dir) => move(i, dir)}
          />
        ))}
      </ul>
      <form
        className="flex items-center gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (newLabel.trim() && (await apply([{ op: "addColumn", label: newLabel }], "Column added."))) setNewLabel("");
        }}
      >
        <input
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          placeholder="New column"
          maxLength={40}
          disabled={disabled}
          className={inputCls}
        />
        <button type="submit" className={btnCls} disabled={disabled || !newLabel.trim()}>
          Add column
        </button>
      </form>
    </section>
  );
}

function ColumnRow({
  board,
  columnId,
  label,
  count,
  first,
  last,
  disabled,
  apply,
  onMove,
}: {
  board: Board;
  columnId: string;
  label: string;
  count: number;
  first: boolean;
  last: boolean;
  disabled: boolean;
  apply: Apply;
  onMove: (dir: -1 | 1) => void;
}) {
  const [draft, setDraft] = useState(label);
  const [removing, setRemoving] = useState(false);
  const others = board.columns.filter((c) => c.id !== columnId);
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? "");
  const isStart = board.initialStatus === columnId;

  return (
    <li className="flex flex-col gap-2 rounded-xl border border-zinc-100 dark:border-zinc-800 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={40} disabled={disabled} className={inputCls} />
        {draft.trim() !== label && (
          <button
            type="button"
            className={btnCls}
            disabled={disabled || !draft.trim()}
            onClick={() => apply([{ op: "renameColumn", id: columnId, label: draft }])}
          >
            Save
          </button>
        )}
        <span className="text-xs text-zinc-400">
          {count} ticket{count === 1 ? "" : "s"}
        </span>
        <label className="flex items-center gap-1 text-xs text-zinc-500">
          <input
            type="radio"
            name="initial-status"
            checked={isStart}
            disabled={disabled}
            onChange={() => apply([{ op: "setInitialStatus", id: columnId }])}
          />
          New tickets start here
        </label>
        <span className="ml-auto flex items-center gap-3">
          <button type="button" className={ghostCls} disabled={disabled || first} onClick={() => onMove(-1)} aria-label="Move left">
            ↑
          </button>
          <button type="button" className={ghostCls} disabled={disabled || last} onClick={() => onMove(1)} aria-label="Move right">
            ↓
          </button>
          <button
            type="button"
            className={dangerCls}
            disabled={disabled || others.length === 0}
            onClick={() => setRemoving((v) => !v)}
          >
            Remove
          </button>
        </span>
      </div>
      {removing && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
          <span>
            {count > 0 ? `Move its ${count} ticket${count === 1 ? "" : "s"} to` : "Tickets moved here later go to"}
          </span>
          <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} disabled={disabled} className={inputCls}>
            {others.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="rounded-full border border-red-300 dark:border-red-900 px-3 py-1 text-xs font-medium text-red-700 dark:text-red-300 disabled:opacity-40"
            disabled={disabled || !moveTo}
            onClick={() => apply([{ op: "removeColumn", id: columnId, moveTo }], "Column removed.")}
          >
            Remove column
          </button>
          <button type="button" className={ghostCls} onClick={() => setRemoving(false)}>
            Cancel
          </button>
        </div>
      )}
    </li>
  );
}

function FieldsSection({ board, disabled, apply }: { board: Board; disabled: boolean; apply: Apply }) {
  const active = board.fields.filter((f) => !f.archivedAt);
  const archived = board.fields.filter((f) => f.archivedAt);

  return (
    <section className={sectionCls}>
      <div>
        <h2 className="text-sm font-medium text-black dark:text-zinc-50">Fields</h2>
        <p className="text-xs text-zinc-500">
          Extra details on this board&apos;s tickets. Title, description, status, priority and assignee are always there.
        </p>
      </div>
      {active.length === 0 && <p className="text-xs text-zinc-400">No extra fields yet.</p>}
      <ul className="flex flex-col gap-2">
        {active.map((f) => (
          <FieldRow key={f.id} field={f} disabled={disabled} apply={apply} />
        ))}
      </ul>
      <AddField disabled={disabled} apply={apply} />
      {archived.length > 0 && (
        <details className="text-xs text-zinc-500">
          <summary className="cursor-pointer">Archived fields ({archived.length})</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {archived.map((f) => (
              <li key={f.id} className="flex items-center gap-3">
                <span>
                  {f.label} · {TYPE_LABELS[f.type]}
                </span>
                <button
                  type="button"
                  className={ghostCls}
                  disabled={disabled}
                  onClick={() => apply([{ op: "restoreField", id: f.id }], "Field restored.")}
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function FieldRow({ field, disabled, apply }: { field: FieldDef; disabled: boolean; apply: Apply }) {
  const [label, setLabel] = useState(field.label);
  const [required, setRequired] = useState(!!field.required);
  const changed = label.trim() !== field.label || required !== !!field.required;

  return (
    <li className="flex flex-col gap-2 rounded-xl border border-zinc-100 dark:border-zinc-800 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} disabled={disabled} className={inputCls} />
        <span className="rounded-full bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-600 dark:text-zinc-300">
          {TYPE_LABELS[field.type]}
        </span>
        <label className="flex items-center gap-1 text-xs text-zinc-500">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} disabled={disabled} />
          Required
        </label>
        {changed && (
          <button
            type="button"
            className={btnCls}
            disabled={disabled || !label.trim()}
            onClick={() => apply([{ op: "updateField", id: field.id, label, required }])}
          >
            Save
          </button>
        )}
        <button
          type="button"
          className={`${dangerCls} ml-auto`}
          disabled={disabled}
          onClick={() => {
            if (window.confirm(`Archive "${field.label}"? It disappears from forms and cards; ticket values are kept and come back if you restore it.`)) {
              void apply([{ op: "archiveField", id: field.id }], "Field archived.");
            }
          }}
        >
          Archive
        </button>
      </div>
      {field.type === "select" && <OptionsEditor field={field} disabled={disabled} apply={apply} />}
    </li>
  );
}

function OptionsEditor({
  field,
  disabled,
  apply,
}: {
  field: Extract<FieldDef, { type: "select" }>;
  disabled: boolean;
  apply: Apply;
}) {
  const [options, setOptions] = useState<{ id?: string; label: string }[]>(field.options);
  const [newOption, setNewOption] = useState("");
  const changed =
    options.length !== field.options.length ||
    options.some((o, i) => o.id !== field.options[i]?.id || o.label.trim() !== field.options[i]?.label);

  return (
    <div className="flex flex-col gap-1.5 pl-2">
      <span className="text-[11px] text-zinc-400">Choices (renaming keeps existing tickets&apos; values)</span>
      <div className="flex flex-wrap items-center gap-2">
        {options.map((o, i) => (
          <span key={o.id ?? `new-${i}`} className="flex items-center gap-1">
            <input
              value={o.label}
              onChange={(e) => setOptions((prev) => prev.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              maxLength={40}
              disabled={disabled}
              className={`${inputCls} w-32`}
            />
            <button
              type="button"
              className={dangerCls}
              disabled={disabled || options.length <= 1}
              onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
              aria-label={`Remove ${o.label}`}
            >
              ×
            </button>
          </span>
        ))}
        <input
          value={newOption}
          onChange={(e) => setNewOption(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newOption.trim()) {
              e.preventDefault();
              setOptions((prev) => [...prev, { label: newOption.trim() }]);
              setNewOption("");
            }
          }}
          placeholder="+ choice (Enter)"
          maxLength={40}
          disabled={disabled}
          className={`${inputCls} w-36`}
        />
        {changed && (
          <button
            type="button"
            className={btnCls}
            disabled={disabled}
            onClick={() => apply([{ op: "setOptions", id: field.id, options }])}
          >
            Save choices
          </button>
        )}
      </div>
    </div>
  );
}

function AddField({ disabled, apply }: { disabled: boolean; apply: Apply }) {
  const [label, setLabel] = useState("");
  const [type, setType] = useState<FieldType>("text");
  const [required, setRequired] = useState(false);
  const [options, setOptions] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const field = {
      label,
      type,
      required,
      ...(type === "select" ? { options: options.split(",").map((o) => o.trim()).filter(Boolean) } : {}),
    };
    if (await apply([{ op: "addField", field }], "Field added.")) {
      setLabel("");
      setRequired(false);
      setOptions("");
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2 border-t border-zinc-100 dark:border-zinc-800 pt-3">
      <input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="New field name"
        maxLength={40}
        disabled={disabled}
        className={inputCls}
      />
      <select value={type} onChange={(e) => setType(e.target.value as FieldType)} disabled={disabled} className={inputCls}>
        {(Object.keys(TYPE_LABELS) as FieldType[]).map((t) => (
          <option key={t} value={t}>
            {TYPE_LABELS[t]}
          </option>
        ))}
      </select>
      {type === "select" && (
        <input
          value={options}
          onChange={(e) => setOptions(e.target.value)}
          placeholder="Choices, comma separated"
          disabled={disabled}
          className={inputCls}
        />
      )}
      <label className="flex items-center gap-1 text-xs text-zinc-500">
        <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} disabled={disabled} />
        Required
      </label>
      <button
        type="submit"
        className={btnCls}
        disabled={disabled || !label.trim() || (type === "select" && !options.trim())}
      >
        Add field
      </button>
    </form>
  );
}
