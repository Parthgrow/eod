import { redirect } from "next/navigation";
import { verifySession } from "@/lib/dal";
import { listBoards } from "@/lib/boards-store";

// /board opens the workspace's first board. (Middleware handles auth before we get here.)
export default async function BoardsIndexPage() {
  const session = await verifySession();
  const [first] = await listBoards(session.orgId);
  redirect(first ? `/board/${first.slug}` : "/");
}
