import { verifySession } from "@/lib/dal";
import { roleOf } from "@/lib/authz";
import { roleCan } from "@/lib/permissions";
import { autoJoinDomainOf, workspaceLabel } from "@/lib/org";
import { getWorkspace, listMembersWithRoles } from "@/lib/workspaces";
import { listPublicInvites } from "@/lib/invites";
import WorkspaceSettings from "@/app/settings/workspace/WorkspaceSettings";

export default async function WorkspaceSettingsPage() {
  const session = await verifySession();
  const [org, role, members] = await Promise.all([
    getWorkspace(session.orgId),
    roleOf(session),
    listMembersWithRoles(session.orgId),
  ]);
  if (!org) return null;

  const personal = org.kind === "personal";
  const canInvite = !personal && roleCan(role, "workspace.invite");
  const canManage = !personal && roleCan(role, "workspace.manage");
  const invites = canInvite ? await listPublicInvites(session.orgId) : [];

  return (
    <div className="flex flex-col flex-1 bg-zinc-50 font-sans dark:bg-black">
      <main className="flex w-full max-w-2xl mx-auto flex-col gap-6 py-12 px-6">
        <WorkspaceSettings
          workspace={{ id: org.id, name: workspaceLabel(org), kind: org.kind, autoJoinDomain: autoJoinDomainOf(org) }}
          me={session.userId}
          members={members}
          invites={invites}
          canInvite={canInvite}
          canManage={canManage}
        />
      </main>
    </div>
  );
}
