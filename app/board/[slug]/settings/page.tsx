import Link from "next/link";
import { notFound } from "next/navigation";
import { verifySession } from "@/lib/dal";
import { roleOf } from "@/lib/authz";
import { boardPermissions } from "@/lib/permissions";
import { getBoardBySlug } from "@/lib/boards-store";
import { listTickets } from "@/lib/tickets-store";
import BoardSettings from "@/app/board/[slug]/settings/BoardSettings";

export default async function BoardSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const session = await verifySession();
  const { slug } = await params;

  const [board, role] = await Promise.all([getBoardBySlug(session.orgId, slug), roleOf(session)]);
  if (!board) notFound();

  // How many tickets sit in each column, so removing one can say what moves.
  const tickets = await listTickets(session.orgId, board);
  const counts: Record<string, number> = {};
  for (const t of tickets) counts[t.status] = (counts[t.status] ?? 0) + 1;

  return (
    <div className="flex flex-col flex-1 bg-zinc-50 font-sans dark:bg-black min-h-screen">
      <main className="flex flex-1 w-full max-w-3xl mx-auto flex-col gap-6 py-12 px-6">
        <div className="w-full flex items-center justify-between gap-4">
          <div>
            <h1 className="text-lg font-medium text-black dark:text-zinc-50">Board settings</h1>
            <p className="text-xs text-zinc-500">{board.title}</p>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <Link href="/boards" className="text-zinc-500 hover:text-black dark:hover:text-white">
              All boards
            </Link>
            {!board.archivedAt && (
              <Link href={`/board/${board.slug}`} className="text-zinc-500 hover:text-black dark:hover:text-white">
                Back to board
              </Link>
            )}
          </div>
        </div>
        <BoardSettings initial={board} columnCounts={counts} permissions={boardPermissions(role)} />
      </main>
    </div>
  );
}
