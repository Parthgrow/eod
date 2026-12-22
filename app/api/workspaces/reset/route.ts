import { redirect } from "next/navigation";
import { getSession, createSession } from "@/lib/session";
import { ensureDefaults } from "@/lib/workspaces";

// Reached when the session's workspace no longer has this user (they left or
// were removed). ensureDefaults picks a workspace they're still in — creating
// their personal one if needed, so this can't loop — and the cookie is re-issued.
export async function GET() {
  const session = await getSession();
  if (!session?.userId || !session.email) redirect("/login");
  const orgId = await ensureDefaults({ id: session.userId, email: session.email });
  await createSession({ id: session.userId, email: session.email }, orgId);
  redirect("/");
}
