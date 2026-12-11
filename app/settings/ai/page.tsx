import Link from "next/link";
import { verifySession } from "@/lib/dal";
import { roleOf } from "@/lib/authz";
import { roleCan } from "@/lib/permissions";
import { getOrg } from "@/lib/org-store";
import { getAiSettings, getMonthUsage } from "@/lib/ai/stores";
import { getGateway } from "@/lib/ai/gateway";
import AiSettingsForm from "@/app/settings/ai/AiSettingsForm";

export default async function AiSettingsPage() {
  const session = await verifySession();
  const [org, settings, usage, role] = await Promise.all([
    getOrg(session.orgId),
    getAiSettings(session.orgId),
    getMonthUsage(session.orgId),
    roleOf(session),
  ]);

  return (
    <div className="flex flex-col flex-1 bg-zinc-50 font-sans dark:bg-black min-h-screen">
      <main className="flex flex-1 w-full max-w-2xl mx-auto flex-col gap-6 py-12 px-6">
        <div className="w-full flex items-center justify-between">
          <div>
            <h1 className="text-lg font-medium text-black dark:text-zinc-50">AI settings</h1>
            {org && <p className="text-xs text-zinc-500">{org.name}</p>}
          </div>
          <div className="flex items-center gap-4 text-sm">
            <Link href="/settings" className="text-zinc-500 hover:text-black dark:hover:text-white">
              Connect Claude
            </Link>
            <Link href="/" className="text-zinc-500 hover:text-black dark:hover:text-white">
              Back
            </Link>
          </div>
        </div>
        <AiSettingsForm
          initial={settings}
          usage={usage}
          provider={getGateway().name}
          canManage={roleCan(role, "ai.manage")}
        />
      </main>
    </div>
  );
}
