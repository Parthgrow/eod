import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { previewInvite } from "@/lib/invites";
import JoinButton from "@/app/join/[token]/JoinButton";

const REASONS = {
  invalid: "This invite link isn't valid. Check you copied all of it.",
  expired: "This invite link has expired. Ask whoever sent it for a new one.",
  used_up: "This invite link has been used up. Ask whoever sent it for a new one.",
  revoked: "This invite link was revoked. Ask whoever sent it for a new one.",
} as const;

// Where an invite link lands. Signed-out visitors are sent to sign in (or sign
// up, with any email) and come back here afterwards.
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const session = await getSession();
  if (!session?.userId) redirect(`/login?next=${encodeURIComponent(`/join/${token}`)}`);

  const preview = await previewInvite(token, session.userId);

  return (
    <div className="flex flex-1 items-center justify-center bg-zinc-50 dark:bg-black px-6 py-16">
      <div className="w-full max-w-sm flex flex-col gap-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8">
        {preview.ok ? (
          <>
            <h1 className="text-xl font-semibold text-black dark:text-zinc-50">Join {preview.workspaceName}</h1>
            <p className="text-sm text-zinc-500">
              {preview.invitedBy} invited you to their workspace on jiraai. You&apos;ll join as a member, signed in as{" "}
              <span className="font-medium text-zinc-700 dark:text-zinc-300">{session.email}</span>.
            </p>
            {preview.alreadyMember ? (
              <p className="text-sm text-zinc-500">You&apos;re already a member.</p>
            ) : null}
            <JoinButton token={token} label={preview.alreadyMember ? `Open ${preview.workspaceName}` : `Join ${preview.workspaceName}`} />
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-black dark:text-zinc-50">Can&apos;t join</h1>
            <p className="text-sm text-zinc-500">{REASONS[preview.reason]}</p>
            <Link href="/" className="text-sm underline text-zinc-600 dark:text-zinc-300">
              Go to your workspace
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
