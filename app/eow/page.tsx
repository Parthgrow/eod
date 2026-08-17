import Link from "next/link";
import { kv } from "@vercel/kv";
import { verifySession } from "@/lib/dal";
import { eowEntryKey } from "@/lib/kv-keys";
import {
  currentWeekKey as getCurrentWeekKey,
  previousWeekKey as getPreviousWeekKey,
  weekRange,
  getOrgEowEntriesPage,
  EOW_PAGE_SIZE,
  type EowEntry,
} from "@/lib/eow";
import EowForm from "@/app/eow/EowForm";
import EowList from "@/app/eow/EowList";

function formatRange(weekKey: string): string {
  const { startDate, endDate } = weekRange(weekKey);
  return `${startDate}–${endDate}`;
}

export default async function EowPage() {
  const session = await verifySession();
  const currentWeekKey = getCurrentWeekKey();
  const previousWeekKey = getPreviousWeekKey();

  const [initialPage, currentEntry, previousEntry] = await Promise.all([
    getOrgEowEntriesPage(session.orgId, 0, EOW_PAGE_SIZE),
    kv.get<EowEntry>(eowEntryKey(session.userId, currentWeekKey)),
    kv.get<EowEntry>(eowEntryKey(session.userId, previousWeekKey)),
  ]);

  return (
    <div className="flex flex-col flex-1 items-center bg-zinc-50 font-sans dark:bg-black min-h-screen">
      <main className="flex flex-1 w-full max-w-xl flex-col gap-6 py-12 px-6">
        <div className="w-full flex items-center justify-between">
          <h1 className="text-lg font-medium text-black dark:text-zinc-50">Team EOW&apos;s</h1>
          <Link href="/" className="text-sm text-zinc-500 hover:text-black dark:hover:text-white">
            Back
          </Link>
        </div>
        <EowForm
          currentWeekKey={currentWeekKey}
          currentWeekRange={formatRange(currentWeekKey)}
          initialCurrentContent={currentEntry?.content ?? ""}
          previousWeekKey={previousWeekKey}
          previousWeekRange={formatRange(previousWeekKey)}
          initialPreviousContent={previousEntry?.content ?? ""}
        />
        <EowList initialPage={initialPage} />
      </main>
    </div>
  );
}
