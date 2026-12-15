import Link from "next/link";
import { notFound } from "next/navigation";
import { verifySession } from "@/lib/dal";
import { roleOf } from "@/lib/authz";
import { boardPermissions } from "@/lib/permissions";
import { getBoardBySlug, listBoards } from "@/lib/boards-store";
import { listTickets } from "@/lib/tickets-store";
import { toClientTicket } from "@/lib/tickets";
import { listMembers } from "@/lib/org-store";
import { listProjects } from "@/lib/projects-store";
import { listBoardTags } from "@/lib/tags-store";
import { listHighlights } from "@/lib/highlights-store";
import Board from "@/app/board/[slug]/Board";
import BoardTabs from "@/app/board/BoardTabs";

export default async function BoardPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ ticket?: string }>;
}) {
  const session = await verifySession();
  const { slug } = await params;
  const { ticket: ticketParam } = await searchParams;

  // ?ticket=SUP-42 deep-links straight into that ticket's side panel.
  const openMatch = /^[A-Za-z]+-(\d+)$/.exec(ticketParam ?? "");
  const initialOpenNumber = openMatch ? Number(openMatch[1]) : undefined;

  const [board, boards, role] = await Promise.all([
    getBoardBySlug(session.orgId, slug),
    listBoards(session.orgId),
    roleOf(session),
  ]);
  const permissions = boardPermissions(role);
  if (!board || board.archivedAt) notFound();

  const [tickets, members, projects, tags, highlights] = await Promise.all([
    listTickets(session.orgId, board),
    listMembers(session.orgId), // for member pickers + card resolution
    listProjects(session.orgId), // for project pickers + card resolution
    listBoardTags(session.orgId, board), // each tags field's list, by field id
    listHighlights(session.orgId, board.id, session.userId), // this user's highlighted cards only
  ]);

  return (
    <div className="flex flex-col flex-1 bg-zinc-50 font-sans dark:bg-black min-h-screen">
      <main className="flex flex-1 w-full max-w-6xl mx-auto flex-col gap-6 py-12 px-6">
        <div className="w-full flex items-center justify-between gap-4">
          <BoardTabs boards={boards} activeSlug={board.slug} canCreate={permissions.canCreate} />
          <div className="flex shrink-0 items-center gap-4 text-sm">
            <Link href={`/board/${board.slug}/settings`} className="text-zinc-500 hover:text-black dark:hover:text-white">
              Settings
            </Link>
            <Link href="/" className="text-zinc-500 hover:text-black dark:hover:text-white">
              Back
            </Link>
          </div>
        </div>
        <Board
          board={board}
          initial={tickets.map(toClientTicket)}
          members={members}
          projects={projects.map((p) => ({ id: p.id, name: p.name }))}
          tags={Object.fromEntries(
            Object.entries(tags).map(([fieldId, list]) => [fieldId, list.map((t) => ({ id: t.id, name: t.name }))])
          )}
          currentUserId={session.userId}
          initialOpenNumber={initialOpenNumber}
          initialHighlights={highlights}
        />
      </main>
    </div>
  );
}
