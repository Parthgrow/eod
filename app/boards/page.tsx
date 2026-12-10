import Link from "next/link";
import { verifySession } from "@/lib/dal";
import { roleOf } from "@/lib/authz";
import { boardPermissions } from "@/lib/permissions";
import { listAllBoards } from "@/lib/boards-store";
import BoardsList from "@/app/boards/BoardsList";

// Every board in the workspace, archived ones included: reorder the tabs, open a
// board's settings, or restore an archived board.
export default async function BoardsPage() {
  const session = await verifySession();
  const [boards, role] = await Promise.all([listAllBoards(session.orgId), roleOf(session)]);
  const permissions = boardPermissions(role);

  return (
    <div className="flex flex-col flex-1 bg-zinc-50 font-sans dark:bg-black min-h-screen">
      <main className="flex flex-1 w-full max-w-2xl mx-auto flex-col gap-6 py-12 px-6">
        <div className="w-full flex items-center justify-between">
          <h1 className="text-lg font-medium text-black dark:text-zinc-50">All boards</h1>
          <div className="flex items-center gap-4 text-sm">
            {permissions.canCreate && (
              <Link href="/boards/new" className="text-zinc-500 hover:text-black dark:hover:text-white">
                + New board
              </Link>
            )}
            <Link href="/board" className="text-zinc-500 hover:text-black dark:hover:text-white">
              Back
            </Link>
          </div>
        </div>
        <BoardsList
          initial={boards.map((b) => ({ id: b.id, slug: b.slug, title: b.title, prefix: b.prefix, archived: !!b.archivedAt }))}
          canReorder={permissions.canReorder}
        />
      </main>
    </div>
  );
}
