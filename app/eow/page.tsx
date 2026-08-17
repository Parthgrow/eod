import Link from "next/link";
import { verifySession } from "@/lib/dal";
import { getOrgEowEntriesPage, EOW_PAGE_SIZE } from "@/lib/eow";
import EowList from "@/app/eow/EowList";

export default async function EowPage() {
  const session = await verifySession();
  const initialPage = await getOrgEowEntriesPage(session.orgId, 0, EOW_PAGE_SIZE);

  return (
    <div className="flex flex-col flex-1 items-center bg-zinc-50 font-sans dark:bg-black min-h-screen">
      <main className="flex flex-1 w-full max-w-xl flex-col gap-6 py-12 px-6">
        <div className="w-full flex items-center justify-between">
          <h1 className="text-lg font-medium text-black dark:text-zinc-50">Team EOW&apos;s</h1>
          <Link href="/" className="text-sm text-zinc-500 hover:text-black dark:hover:text-white">
            Back
          </Link>
        </div>
        <EowList initialPage={initialPage} />
      </main>
    </div>
  );
}
