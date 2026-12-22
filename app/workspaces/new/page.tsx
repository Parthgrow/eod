import { verifySession } from "@/lib/dal";
import NewWorkspaceForm from "@/app/workspaces/new/NewWorkspaceForm";

export default async function NewWorkspacePage() {
  await verifySession();
  return (
    <div className="flex flex-col flex-1 bg-zinc-50 font-sans dark:bg-black">
      <main className="flex w-full max-w-md mx-auto flex-col gap-6 py-12 px-6">
        <div>
          <h1 className="text-lg font-medium text-black dark:text-zinc-50">Create a workspace</h1>
          <p className="mt-1 text-sm text-zinc-500">
            A shared space for your team: its own boards, tickets, EODs and members. You&apos;ll be its admin and can
            invite people with a link — any email works.
          </p>
        </div>
        <NewWorkspaceForm />
      </main>
    </div>
  );
}
