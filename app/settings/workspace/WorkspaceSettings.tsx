"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Member = { userId: string; email: string; role: "admin" | "member"; joinedAt: number };
type Invite = {
  id: string;
  hint: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  uses: number;
  maxUses?: number;
  status: "active" | "expired" | "used_up" | "revoked";
};

const cardCls = "rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 flex flex-col gap-4";
const btnCls = "rounded-full bg-sun text-night hover:bg-amber-400 transition-colors px-4 py-1.5 text-sm font-medium disabled:opacity-40";
const inputCls =
  "rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-1.5 text-sm outline-none focus:border-black dark:focus:border-sun disabled:opacity-60";
const ghostCls = "text-xs text-zinc-500 hover:text-black dark:hover:text-white disabled:opacity-40";
const dangerCls = "text-xs text-zinc-500 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40";

const STATUS_LABEL: Record<Invite["status"], string> = { active: "Active", expired: "Expired", used_up: "Used up", revoked: "Revoked" };

async function call(url: string, method: string, body?: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return res.ok ? { ok: true, data } : { ok: false, error: (data.error as string) ?? "Something went wrong, try again." };
}

export default function WorkspaceSettings({
  workspace,
  me,
  members,
  invites,
  canInvite,
  canManage,
}: {
  workspace: { id: string; name: string; kind: "personal" | "team"; autoJoinDomain?: string };
  me: string;
  members: Member[];
  invites: Invite[];
  canInvite: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(workspace.name);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [newLink, setNewLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const personal = workspace.kind === "personal";
  const emailOf = (id: string) => members.find((m) => m.userId === id)?.email.split("@")[0] ?? "someone";

  async function run(fn: () => ReturnType<typeof call>, done: string, after?: (data: Record<string, unknown>) => void) {
    setBusy(true);
    setMessage(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) return setMessage({ error: true, text: r.error });
    setMessage({ error: false, text: done });
    after?.(r.data);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-lg font-medium text-black dark:text-zinc-50">{workspace.name}</h1>
        <p className="text-xs text-zinc-500">
          {personal
            ? "Your personal workspace — only you can see it. To work with others, create a team workspace from the switcher above."
            : workspace.autoJoinDomain
              ? `Company workspace — anyone who signs up with an @${workspace.autoJoinDomain} email joins automatically.`
              : "Team workspace"}
        </p>
      </div>

      {message && (
        <p className={"text-sm " + (message.error ? "text-red-600 dark:text-red-400" : "text-zinc-500")} role="status">
          {message.text}
        </p>
      )}

      {canManage && (
        <section className={cardCls}>
          <h2 className="text-sm font-medium text-black dark:text-zinc-50">Name</h2>
          <div className="flex items-center gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} disabled={busy} className={inputCls} />
            <button
              type="button"
              className={btnCls}
              disabled={busy || !name.trim() || name.trim() === workspace.name}
              onClick={() => run(() => call("/api/workspaces/current", "PATCH", { name }), "Renamed.")}
            >
              Save
            </button>
          </div>
        </section>
      )}

      {canInvite && (
        <section className={cardCls}>
          <div>
            <h2 className="text-sm font-medium text-black dark:text-zinc-50">Invite people</h2>
            <p className="text-xs text-zinc-500">
              Anyone with the link can join as a member, with any email. Links last 7 days; revoke one any time.
            </p>
          </div>
          <div>
            <button
              type="button"
              className={btnCls}
              disabled={busy}
              onClick={() =>
                run(
                  () => call("/api/workspaces/current/invites", "POST", {}),
                  "Invite link created. Copy it now — it won't be shown again.",
                  (d) => {
                    setNewLink(String(d.url));
                    setCopied(false);
                  }
                )
              }
            >
              Create invite link
            </button>
          </div>
          {newLink && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-lg bg-zinc-100 dark:bg-zinc-800 px-3 py-2 text-xs text-black dark:text-zinc-100">
                  {newLink}
                </code>
                <button
                  type="button"
                  className={btnCls}
                  onClick={async () => {
                    await navigator.clipboard.writeText(newLink).catch(() => {});
                    setCopied(true);
                  }}
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="text-xs text-zinc-400">Treat it like a password: whoever has it can join.</p>
            </div>
          )}
          {invites.length > 0 && (
            <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
              {invites.map((i) => (
                <li key={i.id} className="flex items-center gap-3 py-2 text-sm">
                  <span className="font-mono text-xs text-zinc-500">{i.hint}…</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-zinc-500">
                    by {i.createdBy === me ? "you" : emailOf(i.createdBy)} · {i.uses} joined
                    {i.maxUses ? ` of ${i.maxUses}` : ""} ·{" "}
                    {i.status === "active" ? `expires ${new Date(i.expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}` : STATUS_LABEL[i.status]}
                  </span>
                  {i.status === "active" && (i.createdBy === me || canManage) && (
                    <button
                      type="button"
                      className={dangerCls}
                      disabled={busy}
                      onClick={() => run(() => call(`/api/workspaces/current/invites/${i.id}`, "DELETE"), "Link revoked.")}
                    >
                      Revoke
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className={cardCls}>
        <h2 className="text-sm font-medium text-black dark:text-zinc-50">Members ({members.length})</h2>
        <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
          {members.map((m) => (
            <li key={m.userId} className="flex items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-200">
                {m.email}
                {m.userId === me && <span className="ml-1 text-xs text-zinc-400">(you)</span>}
              </span>
              {canManage && m.userId !== me ? (
                <select
                  value={m.role}
                  disabled={busy}
                  onChange={(e) =>
                    run(() => call(`/api/workspaces/current/members/${m.userId}`, "PATCH", { role: e.target.value }), "Role changed.")
                  }
                  className={inputCls}
                  aria-label={`Role of ${m.email}`}
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
              ) : (
                <span className="text-xs text-zinc-400">{personal ? "" : m.role === "admin" ? "Admin" : "Member"}</span>
              )}
              {canManage && m.userId !== me && (
                <button
                  type="button"
                  className={dangerCls}
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(`Remove ${m.email} from ${workspace.name}? They lose access right away.`)) return;
                    void run(() => call(`/api/workspaces/current/members/${m.userId}`, "DELETE"), "Removed.");
                  }}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {!personal && (
        <section className={cardCls}>
          <h2 className="text-sm font-medium text-black dark:text-zinc-50">Leave workspace</h2>
          <p className="text-xs text-zinc-500">You&apos;ll lose access to its boards and EODs until someone invites you again.</p>
          <div>
            <button
              type="button"
              className="rounded-full border border-red-300 dark:border-red-900 px-3 py-1 text-xs font-medium text-red-700 dark:text-red-300 disabled:opacity-40"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm(`Leave ${workspace.name}?`)) return;
                setBusy(true);
                const r = await call("/api/workspaces/current/leave", "POST");
                if (r.ok) return window.location.assign("/");
                setBusy(false);
                setMessage({ error: true, text: r.error });
              }}
            >
              Leave {workspace.name}
            </button>
          </div>
        </section>
      )}
      {!personal && !canInvite && <p className="text-xs text-zinc-400">Ask an admin for an invite link to add people.</p>}
      <p className="text-xs text-zinc-400">
        <button type="button" className={ghostCls} onClick={() => router.push("/workspaces/new")}>
          + Create another workspace
        </button>
      </p>
    </div>
  );
}
