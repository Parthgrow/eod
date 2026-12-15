"use client";

import { useMemo, useState } from "react";
import { activeFields, PRIORITIES, tagFields, ticketLabel, type Board as BoardDef } from "@/lib/boards";
import { fieldList, fieldText, isBlank, type FieldValue, type Ticket } from "@/lib/tickets";
import { HIGHLIGHT_LIMIT_MESSAGE, MAX_HIGHLIGHTS_PER_BOARD } from "@/lib/highlights";
import TicketPanel from "@/app/board/[slug]/TicketPanel";
import { TagChip, type TagOption } from "@/app/board/[slug]/Tags";
import {
  displayValue,
  FieldInput,
  localPart,
  type FieldContext,
  type Member,
  type ProjectOption,
} from "@/app/board/[slug]/fields";

// What a card / panel edit sends. Only the keys present change; "" or [] clears
// an optional value. `fields` is keyed by board field id.
export type TicketEdits = {
  title?: string;
  description?: string;
  priority?: string;
  assigneeId?: string;
  fields?: Record<string, FieldValue>;
};

const inputCls =
  "rounded-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-4 py-2 text-sm outline-none focus:border-black dark:focus:border-white";
const btnCls =
  "rounded-full bg-black dark:bg-white text-white dark:text-black px-4 py-2 text-sm font-medium disabled:opacity-50";
// Descriptions are multi-line, so they get a squared-off box rather than a pill.
const textareaCls =
  "w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-4 py-2.5 text-sm outline-none resize-y focus:border-black dark:focus:border-white";
const cardInputCls =
  "w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2 py-1 text-sm outline-none focus:border-black dark:focus:border-white";

// A PATCH response is the raw ticket JSON, which doesn't carry the derived id /
// counts — keep those from the copy we already have.
function withDerived(old: Ticket, updated: Ticket): Ticket {
  return {
    ...updated,
    number: old.number,
    messageCount: old.messageCount,
    payloadCount: old.payloadCount,
  };
}

export default function Board({
  board,
  initial,
  members,
  projects,
  tags,
  currentUserId,
  initialOpenNumber,
  initialHighlights = [],
}: {
  board: BoardDef;
  initial: Ticket[];
  members: Member[];
  projects: ProjectOption[];
  tags: Record<string, TagOption[]>; // each tags field's list, by field id
  currentUserId: string;
  initialOpenNumber?: number; // from ?ticket=SUP-42, opens that ticket's panel
  initialHighlights?: string[]; // this user's highlighted ticket ids, oldest first
}) {
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState<Set<string>>(new Set());

  // Highlighted cards are personal to the signed-in user (at most 10 per board).
  // Only ids still on the board count, so deleting a card frees its slot at once.
  const [highlighted, setHighlighted] = useState<string[]>(initialHighlights);
  const [highlightError, setHighlightError] = useState<string | null>(null);
  const liveHighlights = highlighted.filter((id) => items.some((t) => t.id === id));
  const highlightedSet = new Set(liveHighlights);
  const highlightsFull = liveHighlights.length >= MAX_HIGHLIGHTS_PER_BOARD;

  const [openId, setOpenId] = useState<string | null>(
    () => (initialOpenNumber ? initial.find((t) => t.number === initialOpenNumber)?.id : undefined) ?? null
  );
  const openTicket = openId ? items.find((t) => t.id === openId) ?? null : null;

  // Keep the URL in step with the panel so it can be shared / survives a refresh.
  // replaceState (not router.push) — opening a panel shouldn't re-render the page.
  function openPanel(ticket: Ticket) {
    setOpenId(ticket.id);
    const label = ticketLabel(board, ticket);
    if (label) window.history.replaceState(null, "", `?ticket=${label}`);
  }

  function closePanel() {
    setOpenId(null);
    window.history.replaceState(null, "", window.location.pathname);
  }

  function updateCounts(ticketId: string, counts: { messageCount?: number; payloadCount?: number }) {
    setItems((prev) => prev.map((t) => (t.id === ticketId ? { ...t, ...counts } : t)));
  }

  const fields = useMemo(() => activeFields(board), [board]);
  const plainFields = useMemo(() => fields.filter((f) => f.type !== "tags"), [fields]);
  const tagFieldList = useMemo(() => tagFields(board), [board]);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [newPriority, setNewPriority] = useState("");
  const [newAssignee, setNewAssignee] = useState("");
  const [newValues, setNewValues] = useState<Record<string, FieldValue>>({});
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Each tags field's list grows when someone adds a tag from a picker.
  const [tagCatalogs, setTagCatalogs] = useState(tags);
  const tagMaps = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(tagCatalogs).map(([fieldId, list]) => [fieldId, new Map(list.map((t) => [t.id, t]))])
      ) as Record<string, Map<string, TagOption>>,
    [tagCatalogs]
  );
  // Tag filters are multi-select per tags field: a card shows if it has any of the chosen tags.
  const [tagFilters, setTagFilters] = useState<Record<string, string[]>>({});

  async function createTag(fieldId: string, name: string): Promise<TagOption | string> {
    const res = await fetch(`/api/board/${board.slug}/tags`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, field: fieldId }),
    });
    const body = (await res.json().catch(() => ({}))) as { tag?: TagOption; error?: string };
    if (!res.ok || !body.tag) return body.error ?? "Couldn't add the tag, try again.";
    const tag = { id: body.tag.id, name: body.tag.name };
    setTagCatalogs((prev) => {
      const list = prev[fieldId] ?? [];
      return list.some((t) => t.id === tag.id) ? prev : { ...prev, [fieldId]: [...list, tag] };
    });
    return tag;
  }

  const projectsMap = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const membersMap = useMemo(() => new Map(members.map((m) => [m.userId, m.email])), [members]);

  // Earlier values of each text field, offered as suggestions while typing.
  const suggestionLists = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const f of plainFields) {
      if (f.type !== "text") continue;
      const values = items.map((t) => fieldText(t, f)).filter(Boolean);
      out[f.id] = Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
    }
    return out;
  }, [items, plainFields]);
  const suggestions = (fieldId: string) => suggestionLists[fieldId] ?? [];

  const ctx: FieldContext = {
    members,
    membersMap,
    projects,
    projectsMap,
    tagCatalogs,
    onCreateTag: createTag,
    suggestions,
  };

  // Quick filter on the board's first text / select field, else on priority.
  // (Reference fields — member / project — aren't offered here.)
  const filterField = plainFields.find((f) => f.type === "text" || f.type === "select");
  const filterKey = (t: Ticket) => (filterField ? displayValue(filterField, t, ctx) : t.priority ?? "");
  const [filterValue, setFilterValue] = useState<string | null>(null);
  const filterOptions = Array.from(new Set(items.map(filterKey).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );
  const activeFilter = filterValue && filterOptions.includes(filterValue) ? filterValue : null;

  const activeTagFilters = Object.fromEntries(
    tagFieldList.map((f) => [f.id, (tagFilters[f.id] ?? []).filter((id) => tagMaps[f.id]?.has(id))])
  ) as Record<string, string[]>;
  const visible = items.filter(
    (t) =>
      (!activeFilter || filterKey(t) === activeFilter) &&
      tagFieldList.every((f) => {
        const wanted = activeTagFilters[f.id];
        return wanted.length === 0 || fieldList(t, f).some((id) => wanted.includes(id));
      })
  );

  function setBusyId(id: string, on: boolean) {
    setBusy((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function setNewValue(fieldId: string, value: FieldValue) {
    setNewValues((v) => ({ ...v, [fieldId]: value }));
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    for (const f of fields) {
      if (f.required && isBlank(newValues[f.id])) {
        setAddError(`${f.label} is required.`);
        return;
      }
    }

    setAdding(true);
    setAddError(null);
    const res = await fetch(`/api/board/${board.slug}/tickets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: title.trim(),
        description: description.trim(),
        priority: newPriority,
        assigneeId: newAssignee,
        fields: newValues,
      }),
    });
    if (res.ok) {
      const { ticket } = (await res.json()) as { ticket: Ticket };
      setItems((prev) => [...prev, ticket]);
      setTitle("");
      setDescription("");
      setNewPriority("");
      setNewAssignee("");
      setNewValues({});
    } else {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setAddError(body.error ?? "Couldn't add, try again.");
    }
    setAdding(false);
  }

  async function setStatus(ticket: Ticket, status: string) {
    setBusyId(ticket.id, true);
    const res = await fetch(`/api/board/${board.slug}/tickets/${ticket.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      const { ticket: updated } = (await res.json()) as { ticket: Ticket };
      setItems((prev) => prev.map((t) => (t.id === ticket.id ? withDerived(t, updated) : t)));
    }
    setBusyId(ticket.id, false);
  }

  function move(ticket: Ticket, dir: -1 | 1) {
    const idx = board.columns.findIndex((c) => c.id === ticket.status);
    const next = board.columns[idx + dir];
    if (next) void setStatus(ticket, next.id);
  }

  // An edit from a card or the panel. Returns an error message, or null on
  // success, so the editor can stay open and show what went wrong.
  async function saveEdits(ticket: Ticket, edits: TicketEdits): Promise<string | null> {
    setBusyId(ticket.id, true);
    const res = await fetch(`/api/board/${board.slug}/tickets/${ticket.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(edits),
    });
    setBusyId(ticket.id, false);

    if (res.ok) {
      const { ticket: updated } = (await res.json()) as { ticket: Ticket };
      setItems((prev) => prev.map((t) => (t.id === ticket.id ? withDerived(t, updated) : t)));
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return body.error ?? "Couldn't save, try again.";
  }

  async function toggleHighlight(ticket: Ticket, on: boolean) {
    if (on && highlightsFull) {
      setHighlightError(HIGHLIGHT_LIMIT_MESSAGE);
      return;
    }
    setHighlightError(null);
    setHighlighted((prev) => (on ? [...prev.filter((id) => id !== ticket.id), ticket.id] : prev.filter((id) => id !== ticket.id)));

    const res = await fetch(`/api/board/${board.slug}/tickets/${ticket.id}/highlight`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ highlighted: on }),
    });
    const body = (await res.json().catch(() => ({}))) as { highlighted?: string[]; error?: string };
    if (res.ok && body.highlighted) {
      setHighlighted(body.highlighted);
      return;
    }
    // Undo just this card's change; other toggles in flight keep theirs.
    setHighlighted((prev) => (on ? prev.filter((id) => id !== ticket.id) : [...prev, ticket.id]));
    setHighlightError(body.error ?? "Couldn't update the highlight, try again.");
  }

  async function remove(ticket: Ticket) {
    setBusyId(ticket.id, true);
    const res = await fetch(`/api/board/${board.slug}/tickets/${ticket.id}`, { method: "DELETE" });
    if (res.ok) {
      setItems((prev) => prev.filter((t) => t.id !== ticket.id));
      if (openId === ticket.id) closePanel();
    } else setBusyId(ticket.id, false);
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={handleAdd} className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title"
            className={inputCls}
          />
          {plainFields.map((f) => (
            <FieldInput
              key={f.id}
              field={f}
              value={newValues[f.id] ?? ""}
              onChange={(v) => setNewValue(f.id, v)}
              ctx={ctx}
              className={inputCls}
            />
          ))}
          <select
            value={newPriority}
            onChange={(e) => setNewPriority(e.target.value)}
            aria-label="Priority"
            className={inputCls}
          >
            <option value="">Priority</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select
            value={newAssignee}
            onChange={(e) => setNewAssignee(e.target.value)}
            aria-label="Assignee"
            className={inputCls}
          >
            <option value="">Assignee</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.email}
              </option>
            ))}
          </select>
          <button type="submit" disabled={adding || !title.trim()} className={btnCls}>
            {adding ? "Adding..." : "+ Add ticket"}
          </button>
          {addError && <span className="text-sm text-red-600 dark:text-red-400">{addError}</span>}
        </div>
        {tagFieldList.map((f) => (
          <FieldInput
            key={f.id}
            field={f}
            value={newValues[f.id] ?? []}
            onChange={(v) => setNewValue(f.id, v)}
            ctx={ctx}
            className={inputCls}
          />
        ))}
        {/* The description only appears once there's something to describe. */}
        {title.trim() && (
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Description (optional)"
            rows={3}
            className={`${textareaCls} max-w-2xl`}
          />
        )}
      </form>

      {filterOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Chip active={activeFilter === null} onClick={() => setFilterValue(null)}>
            All
          </Chip>
          {filterOptions.map((o) => (
            <Chip key={o} active={activeFilter === o} onClick={() => setFilterValue(o)}>
              {o}
            </Chip>
          ))}
        </div>
      )}

      {tagFieldList.map((f) => {
        const catalog = tagCatalogs[f.id] ?? [];
        const active = activeTagFilters[f.id];
        const setActive = (ids: string[]) => setTagFilters((prev) => ({ ...prev, [f.id]: ids }));
        if (catalog.length === 0) return null;
        return (
          <div key={f.id} className="flex flex-wrap items-center gap-2" role="group" aria-label={`Filter by ${f.label}`}>
            <span className="text-xs text-zinc-500">Filter by {f.label}</span>
            <Chip active={active.length === 0} onClick={() => setActive([])}>
              All
            </Chip>
            {catalog.map((t) => {
              const on = active.includes(t.id);
              return (
                <Chip
                  key={t.id}
                  active={on}
                  onClick={() => setActive(on ? active.filter((id) => id !== t.id) : [...active, t.id])}
                >
                  {t.name}
                </Chip>
              );
            })}
          </div>
        );
      })}

      {(liveHighlights.length > 0 || highlightError) && (
        <div className="flex flex-wrap items-center gap-3 text-xs" aria-live="polite">
          <span className="rounded-full border border-amber-300 bg-amber-100 px-3 py-1 font-medium text-amber-800 dark:border-amber-500/60 dark:bg-amber-900/40 dark:text-amber-200">
            {liveHighlights.length} of {MAX_HIGHLIGHTS_PER_BOARD} highlighted
          </span>
          <span className="text-zinc-500">Only you see your highlights.</span>
          {highlightError && <span className="text-red-600 dark:text-red-400">{highlightError}</span>}
        </div>
      )}

      <div className="flex gap-4 overflow-x-auto pb-4">
        {board.columns.map((col, colIdx) => {
          const cards = visible.filter((t) => t.status === col.id);
          return (
            <section key={col.id} className="shrink-0 w-64 flex flex-col gap-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{col.label}</h2>
                <span className="text-xs text-zinc-400">{cards.length}</span>
              </div>
              <div className="flex flex-col gap-2 min-h-8">
                {cards.map((ticket) => (
                  <Card
                    key={ticket.id}
                    ticket={ticket}
                    board={board}
                    ctx={ctx}
                    tagMaps={tagMaps}
                    busy={busy.has(ticket.id)}
                    highlighted={highlightedSet.has(ticket.id)}
                    highlightLocked={highlightsFull && !highlightedSet.has(ticket.id)}
                    onHighlight={toggleHighlight}
                    canLeft={colIdx > 0}
                    canRight={colIdx < board.columns.length - 1}
                    onMove={move}
                    onRemove={remove}
                    onSave={saveEdits}
                    onOpen={openPanel}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>

      {openTicket && (
        <TicketPanel
          key={openTicket.id}
          board={board}
          ticket={openTicket}
          ctx={ctx}
          currentUserId={currentUserId}
          busy={busy.has(openTicket.id)}
          onClose={closePanel}
          onSaveEdits={saveEdits}
          onSetStatus={setStatus}
          onRemove={remove}
          onCounts={updateCounts}
        />
      )}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        "rounded-full px-3 py-1 text-xs font-medium border transition-colors " +
        (active
          ? "bg-black text-white border-black dark:bg-white dark:text-black dark:border-white"
          : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-800")
      }
    >
      {children}
    </button>
  );
}

function Card({
  ticket,
  board,
  ctx,
  tagMaps,
  busy,
  highlighted,
  highlightLocked,
  onHighlight,
  canLeft,
  canRight,
  onMove,
  onRemove,
  onSave,
  onOpen,
}: {
  ticket: Ticket;
  board: BoardDef;
  ctx: FieldContext;
  tagMaps: Record<string, Map<string, TagOption>>;
  busy: boolean;
  highlighted: boolean;
  highlightLocked: boolean; // the user already has the maximum and this card isn't one of them
  onHighlight: (ticket: Ticket, on: boolean) => void;
  canLeft: boolean;
  canRight: boolean;
  onMove: (ticket: Ticket, dir: -1 | 1) => void;
  onRemove: (ticket: Ticket) => void;
  onSave: (ticket: Ticket, edits: TicketEdits) => Promise<string | null>;
  onOpen: (ticket: Ticket) => void;
}) {
  const assigneeEmail = ticket.assigneeId ? ctx.membersMap.get(ticket.assigneeId) : undefined;
  const description = ticket.description ?? "";
  const label = ticketLabel(board, ticket);
  const fields = activeFields(board);
  const tagFieldList = fields.filter((f) => f.type === "tags");

  const tagsOf = (t: Ticket) => Object.fromEntries(tagFieldList.map((f) => [f.id, fieldList(t, f)]));

  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(ticket.title);
  const [draftDescription, setDraftDescription] = useState(description);
  const [draftPriority, setDraftPriority] = useState(ticket.priority ?? "");
  const [draftTags, setDraftTags] = useState<Record<string, string[]>>(() => tagsOf(ticket));
  const [editError, setEditError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  // Only long descriptions get clamped on the card — short ones never need the toggle.
  const clampable = description.length > 140 || description.split("\n").length > 3;

  function startEditing() {
    setDraftTitle(ticket.title);
    setDraftDescription(description);
    setDraftPriority(ticket.priority ?? "");
    setDraftTags(tagsOf(ticket));
    setEditError(null);
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setEditError(null);
  }

  async function submitEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!draftTitle.trim()) {
      setEditError("Title is required.");
      return;
    }
    // An empty description clears it; the server drops the field entirely.
    const error = await onSave(ticket, {
      title: draftTitle.trim(),
      description: draftDescription.trim(),
      ...(draftPriority !== (ticket.priority ?? "") ? { priority: draftPriority } : {}),
      ...(tagFieldList.length ? { fields: draftTags } : {}),
    });
    if (error) setEditError(error);
    else cancelEditing();
  }

  if (editing) {
    return (
      <form
        onSubmit={submitEdit}
        className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 flex flex-col gap-2"
      >
        <input
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          placeholder="Title"
          autoFocus
          className={cardInputCls}
        />
        <select
          value={draftPriority}
          onChange={(e) => setDraftPriority(e.target.value)}
          className={cardInputCls}
        >
          <option value="">No priority</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p.toUpperCase()}
            </option>
          ))}
          {/* Keep a pre-existing value that isn't one of the current options
              (e.g. an older "high") selectable, so editing doesn't silently drop it. */}
          {draftPriority && !(PRIORITIES as readonly string[]).includes(draftPriority) && (
            <option value={draftPriority}>{draftPriority}</option>
          )}
        </select>
        {tagFieldList.map((f) => (
          <FieldInput
            key={f.id}
            field={f}
            value={draftTags[f.id] ?? []}
            onChange={(v) => setDraftTags((prev) => ({ ...prev, [f.id]: Array.isArray(v) ? v : [] }))}
            ctx={ctx}
            className={cardInputCls}
            scope={`card-${ticket.id}`}
          />
        ))}
        <textarea
          value={draftDescription}
          onChange={(e) => setDraftDescription(e.target.value)}
          placeholder="Description"
          rows={4}
          className={`${cardInputCls} resize-y`}
        />
        {editError && <p className="text-xs text-red-600 dark:text-red-400">{editError}</p>}
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={busy || !draftTitle.trim()}
            className="rounded-full bg-black dark:bg-white text-white dark:text-black px-3 py-1 text-xs font-medium disabled:opacity-50"
          >
            {busy ? "Saving..." : "Save"}
          </button>
          <button
            type="button"
            onClick={cancelEditing}
            disabled={busy}
            className="text-xs text-zinc-500 hover:text-black dark:hover:text-white disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <div
      data-highlighted={highlighted || undefined}
      className={
        "rounded-xl border p-3 flex flex-col gap-2 transition-colors " +
        (highlighted
          ? "border-amber-400 bg-amber-100 ring-2 ring-amber-300/70 shadow-sm dark:border-amber-500 dark:bg-amber-900/40 dark:ring-amber-500/40"
          : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900")
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {label && <p className="text-[11px] font-medium text-zinc-400">{label}</p>}
          {fields.map((f) => {
            if (f.type === "tags") {
              const ids = fieldList(ticket, f);
              return ids.length > 0 ? (
                <div key={f.id} className="mb-1 flex flex-wrap gap-1" aria-label={f.label}>
                  {ids.map((id) => {
                    const tag = tagMaps[f.id]?.get(id);
                    return tag ? <TagChip key={id} tag={tag} /> : null;
                  })}
                </div>
              ) : null;
            }
            const val = displayValue(f, ticket, ctx);
            return val ? (
              <p key={f.id} className="text-xs text-zinc-500">
                {val}
              </p>
            ) : null;
          })}
          <p className="text-sm text-black dark:text-zinc-50 break-words">{ticket.title}</p>
          {description && (
            <>
              <p
                className={
                  "mt-1 text-xs text-zinc-500 dark:text-zinc-400 whitespace-pre-wrap break-words " +
                  (clampable && !expanded ? "line-clamp-3" : "")
                }
              >
                {description}
              </p>
              {clampable && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="mt-0.5 text-xs text-zinc-400 hover:text-black dark:hover:text-white"
                >
                  {expanded ? "Show less" : "Show more"}
                </button>
              )}
            </>
          )}
        </div>
        <div className="shrink-0 flex items-center gap-2 leading-none">
          <input
            type="checkbox"
            checked={highlighted}
            onChange={(e) => onHighlight(ticket, e.target.checked)}
            disabled={highlightLocked}
            aria-label={`Highlight ${label || "card"}`}
            title={
              highlightLocked
                ? `You already have ${MAX_HIGHLIGHTS_PER_BOARD} highlighted. Untick one to highlight this card.`
                : highlighted
                  ? "Remove highlight"
                  : "Highlight this card (only you see it)"
            }
            className="accent-amber-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
          />
          <button
            type="button"
            onClick={() => onOpen(ticket)}
            aria-label="Open ticket details"
            title="Open details"
            className="text-sm text-zinc-400 hover:text-black dark:hover:text-white"
          >
            ⤢
          </button>
          <button
            type="button"
            onClick={startEditing}
            disabled={busy}
            aria-label="Edit ticket"
            className="text-xs text-zinc-400 hover:text-black dark:hover:text-white disabled:opacity-40"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => onRemove(ticket)}
            disabled={busy}
            aria-label="Delete ticket"
            className="text-zinc-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
          >
            ×
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {ticket.priority && (
            <span className="shrink-0 rounded-full border border-zinc-300 dark:border-zinc-700 px-2 py-0.5 text-xs font-medium uppercase text-zinc-600 dark:text-zinc-300">
              {ticket.priority}
            </span>
          )}
          {assigneeEmail && (
            <span className="rounded-full bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 text-xs text-zinc-600 dark:text-zinc-300 truncate">
              {localPart(assigneeEmail)}
            </span>
          )}
          {board.features.conversation && (ticket.messageCount ?? 0) > 0 && (
            <span className="shrink-0 text-xs text-zinc-400" title="Messages">
              💬 {ticket.messageCount}
            </span>
          )}
          {board.features.payloads && (ticket.payloadCount ?? 0) > 0 && (
            <span className="shrink-0 text-xs text-zinc-400" title="Payloads">
              ⇄ {ticket.payloadCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onMove(ticket, -1)}
            disabled={busy || !canLeft}
            aria-label="Move to previous status"
            className="rounded-full border border-zinc-200 dark:border-zinc-800 px-2 py-0.5 text-xs text-zinc-600 dark:text-zinc-300 disabled:opacity-30 hover:border-zinc-400"
          >
            ←
          </button>
          <button
            type="button"
            onClick={() => onMove(ticket, 1)}
            disabled={busy || !canRight}
            aria-label="Move to next status"
            className="rounded-full border border-zinc-200 dark:border-zinc-800 px-2 py-0.5 text-xs text-zinc-600 dark:text-zinc-300 disabled:opacity-30 hover:border-zinc-400"
          >
            →
          </button>
        </div>
      </div>
    </div>
  );
}
