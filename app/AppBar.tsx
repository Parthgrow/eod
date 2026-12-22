import Link from "next/link";
import { getSession } from "@/lib/session";
import { listWorkspaces } from "@/lib/workspaces";
import WorkspaceSwitcher from "@/app/WorkspaceSwitcher";
import Logo from "@/app/Logo";

// The slim bar above every signed-in page: which workspace you're in, a way to
// switch or create one, and its settings. Renders nothing when signed out.
export default async function AppBar() {
  const session = await getSession();
  if (!session?.orgId) return null;
  const workspaces = await listWorkspaces(session.userId);
  if (workspaces.length === 0) return null;

  return (
    <header className="w-full border-b border-zinc-200 dark:border-zinc-800 bg-white/80 dark:bg-zinc-950/80 backdrop-blur">
      <div className="mx-auto flex h-12 max-w-6xl items-center justify-between gap-4 px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/" className="rounded-md" aria-label="jiraai home">
            <Logo size={22} wordClass="text-[17px]" />
          </Link>
          <span className="text-zinc-300 dark:text-zinc-700">/</span>
          <WorkspaceSwitcher
            workspaces={workspaces.map((w) => ({ id: w.id, name: w.name, kind: w.kind, role: w.role }))}
            current={session.orgId}
          />
        </div>
        <nav className="flex items-center gap-4 text-sm text-zinc-500">
          <Link href="/board" className="hover:text-black dark:hover:text-white">
            Boards
          </Link>
          <Link href="/settings/workspace" className="hover:text-black dark:hover:text-white">
            Workspace
          </Link>
          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 rounded-full border border-sun/50 bg-sun/10 px-3 py-1 font-medium text-sun hover:bg-sun/20 transition-colors"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-sun" />
            Connect Claude
          </Link>
        </nav>
      </div>
    </header>
  );
}
