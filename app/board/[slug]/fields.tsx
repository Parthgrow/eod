"use client";

// One place that knows how each field type is edited and shown, so the add form,
// the card and the side panel render any board's fields the same way.

import type { FieldDef } from "@/lib/boards";
import { fieldValue, type FieldValue, type Ticket } from "@/lib/tickets";
import { TagPicker, type TagOption } from "@/app/board/[slug]/Tags";

export type Member = { userId: string; email: string };
export type ProjectOption = { id: string; name: string };

export type FieldContext = {
  members: Member[];
  membersMap: Map<string, string>; // userId -> email
  projects: ProjectOption[];
  projectsMap: Map<string, string>; // projectId -> name
  tagCatalogs: Record<string, TagOption[]>; // tags field id -> its tags
  onCreateTag: (fieldId: string, name: string) => Promise<TagOption | string>;
  suggestions: (fieldId: string) => string[]; // earlier values, offered on text fields
};

export const localPart = (email: string) => email.split("@")[0];

// What a field's form control holds. Same as the stored value, except a project
// field holds the project's *name* (typing a new name creates the project).
export function toInputValue(field: FieldDef, ticket: Ticket | null, ctx: FieldContext): FieldValue {
  const v = ticket ? fieldValue(ticket, field) : undefined;
  if (field.type === "tags") return Array.isArray(v) ? v : [];
  const s = typeof v === "string" ? v : "";
  if (field.type === "project") return s ? ctx.projectsMap.get(s) ?? "" : "";
  return s;
}

export function sameValue(a: FieldValue, b: FieldValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = Array.isArray(a) ? a : [];
    const y = Array.isArray(b) ? b : [];
    return x.length === y.length && x.every((v) => y.includes(v));
  }
  return a.trim() === b.trim();
}

// A non-tags field's value as text for a card, or "" when it has none.
export function displayValue(field: FieldDef, ticket: Ticket, ctx: FieldContext): string {
  const v = fieldValue(ticket, field);
  if (typeof v !== "string" || !v) return "";
  switch (field.type) {
    case "select":
      return field.options.find((o) => o.id === v)?.label ?? "";
    case "member": {
      const email = ctx.membersMap.get(v);
      return email ? localPart(email) : "";
    }
    case "project":
      return ctx.projectsMap.get(v) ?? "";
    case "text":
      return v;
    default:
      return "";
  }
}

// The form control for one field. `emptyLabel` is the "nothing chosen" text a
// select shows (the add form uses the field's name, the panel "None").
export function FieldInput({
  field,
  value,
  onChange,
  ctx,
  className,
  emptyLabel,
  placeholder,
  scope = "form",
}: {
  field: FieldDef;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  ctx: FieldContext;
  className: string;
  emptyLabel?: string;
  placeholder?: string;
  scope?: string; // keeps datalist ids unique when several forms are on screen
}) {
  const text = typeof value === "string" ? value : "";
  const listId = `dl-${scope}-${field.id}`;

  switch (field.type) {
    case "tags":
      return (
        <TagPicker
          label={field.label}
          tags={ctx.tagCatalogs[field.id] ?? []}
          value={Array.isArray(value) ? value : []}
          onChange={onChange}
          onCreate={(name) => ctx.onCreateTag(field.id, name)}
        />
      );
    case "select":
      return (
        <select value={text} onChange={(e) => onChange(e.target.value)} className={className} aria-label={field.label}>
          <option value="">{emptyLabel ?? field.label}</option>
          {field.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "member":
      return (
        <select value={text} onChange={(e) => onChange(e.target.value)} className={className} aria-label={field.label}>
          <option value="">{emptyLabel ?? field.label}</option>
          {ctx.members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.email}
            </option>
          ))}
        </select>
      );
    case "project":
      return (
        <span>
          <input
            list={listId}
            value={text}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder ?? field.label}
            aria-label={field.label}
            className={className}
          />
          <datalist id={listId}>
            {ctx.projects.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
        </span>
      );
    case "text":
      return (
        <span>
          <input
            list={listId}
            value={text}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder ?? field.label}
            aria-label={field.label}
            className={className}
          />
          <datalist id={listId}>
            {ctx.suggestions(field.id).map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </span>
      );
  }
}
