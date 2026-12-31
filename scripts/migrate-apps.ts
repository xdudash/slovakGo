/**
 *   npm run migrate:apps               # dry run: shows the plan, changes nothing
 *   npm run migrate:apps -- --apply    # saves a copy and rebuilds the users table
 *
 * The admin panel does the same before loading a course. What and why: api/_lib/migrateApps.ts.
 */
import { createClient } from "@libsql/client";
import { config } from "dotenv";
import { migrateApps } from "../api/_lib/migrateApps";

async function main() {
  config({ path: ".env.local" });
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) throw new Error("TURSO_DATABASE_URL is required (.env.local); nothing was changed");
  const result = await migrateApps(createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN }), process.argv.includes("--apply"));
  const label = { already: "✓ already migrated", planned: "dry run — users table will be rebuilt. Re-run with --apply.", done: "✓ migrated" }[result.status];
  console.log(`${label} (${result.users} users, ${result.columns} columns)`);
}

main().catch((err) => { console.error(err); process.exit(1); });
