// One-off: store each org's boards, seed an admin per org, and convert old-shape
// tickets. The app works without it; this tidies the data. Safe to re-run.
//
//   Dry run (default, writes nothing):
//     npx tsx --conditions=react-server --env-file=.env scripts/migrate-boards.ts
//   Apply:
//     npx tsx --conditions=react-server --env-file=.env scripts/migrate-boards.ts --apply
//   One org only:
//     ... scripts/migrate-boards.ts --org finaxle.com [--apply]
//
// `--conditions=react-server` turns the `server-only` imports in lib/ into no-ops.
import { listOrgIds, migrateOrg } from "@/lib/migrations/boards-v2";

async function main() {
  const apply = process.argv.includes("--apply");
  const orgFlag = process.argv.indexOf("--org");
  const only = orgFlag >= 0 ? process.argv[orgFlag + 1] : undefined;

  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    throw new Error("Missing KV_REST_API_URL / KV_REST_API_TOKEN (pass --env-file=.env).");
  }

  const orgIds = only ? [only] : await listOrgIds();
  console.log(`${apply ? "APPLYING" : "DRY RUN (pass --apply to write)"} — ${orgIds.length} org(s)\n`);

  const totals = { boardsStored: 0, admins: 0, converted: 0, skipped: 0 };
  for (const orgId of orgIds) {
    const r = await migrateOrg(orgId, apply);
    const verb = apply ? "" : "would ";
    console.log(`org ${orgId}`);
    console.log(`  boards:  ${r.boards.stored ? `${verb}store ${r.boards.ids.join(", ")}` : `already stored (${r.boards.ids.join(", ")})`}`);
    console.log(`  admin:   ${r.admin ? (r.admin.changed ? `${verb}make ${r.admin.userId} admin` : `${r.admin.userId} already admin`) : "no members"}`);
    console.log(`  tickets: ${r.tickets.checked} checked, ${r.tickets.converted} ${verb}convert${r.tickets.skipped ? `, ${r.tickets.skipped} skipped (edited meanwhile)` : ""}`);
    if (r.boards.stored) totals.boardsStored++;
    if (r.admin?.changed) totals.admins++;
    totals.converted += r.tickets.converted;
    totals.skipped += r.tickets.skipped;
  }
  console.log(
    `\n${apply ? "Done" : "Would do"}: boards stored for ${totals.boardsStored} org(s), ${totals.admins} admin(s) set, ${totals.converted} ticket(s) converted${totals.skipped ? `, ${totals.skipped} skipped` : ""}.`
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
