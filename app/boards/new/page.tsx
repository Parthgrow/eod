import Link from "next/link";
import { redirect } from "next/navigation";
import { verifySession } from "@/lib/dal";
import { roleOf } from "@/lib/authz";
import { roleCan } from "@/lib/permissions";
import { BOARD_TEMPLATES } from "@/lib/board-templates";
import NewBoardForm from "@/app/boards/new/NewBoardForm";

export default async function NewBoardPage() {
  const session = await verifySession();
  if (!roleCan(await roleOf(session), "board.create")) redirect("/board");

  return (
    <div className="flex flex-col flex-1 bg-zinc-50 font-sans dark:bg-black min-h-screen">
      <main className="flex flex-1 w-full max-w-2xl mx-auto flex-col gap-6 py-12 px-6">
        <div className="w-full flex items-center justify-between">
          <h1 className="text-lg font-medium text-black dark:text-zinc-50">New board</h1>
          <Link href="/board" className="text-sm text-zinc-500 hover:text-black dark:hover:text-white">
            Back
          </Link>
        </div>
        <NewBoardForm
          templates={BOARD_TEMPLATES.map((t) => ({
            id: t.id,
            name: t.name,
            description: t.description,
            columns: t.shape.columns.map((c) => c.label),
            fields: t.shape.fields.map((f) => f.label),
          }))}
        />
      </main>
    </div>
  );
}
