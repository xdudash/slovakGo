/**
 * Lets one email register in several language apps.
 *
 *   npx tsx scripts/migrate-apps.ts            # dry run: shows the plan, changes nothing
 *   npx tsx scripts/migrate-apps.ts --apply    # rebuilds the users table in one transaction
 *
 * `users.email` was unique across the whole table. SQLite cannot drop that constraint,
 * so the table is rebuilt with the same columns and rows, then `UNIQUE (app, email)`
 * takes its place. Existing accounts become Slovak (`app = 'sk'`).
 *
 * Back up the database first. Safe to run again: a migrated database is left alone.
 */
import { createClient, type Client, type InStatement } from "@libsql/client";
import { config } from "dotenv";
import { pathToFileURL } from "node:url";

export interface MigrationResult { status: "already" | "planned" | "done"; users: number; columns: number }

export async function migrateApps(db: Client, apply: boolean): Promise<MigrationResult> {
  const one = async (sql: string) => (await db.execute(sql)).rows[0];
  const count = async () => Number((await one("SELECT COUNT(*) AS n FROM users"))?.n ?? 0);
  const names = async () => (await db.execute("SELECT name FROM pragma_table_info('users')")).rows.map(r => String(r.name));

  const users = await count();
  const hasApp = (await names()).includes("app");
  if (!hasApp && apply) await db.execute("ALTER TABLE users ADD COLUMN app TEXT NOT NULL DEFAULT 'sk'");

  const create = String((await one("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'"))?.sql ?? "");
  const relaxed = create.replace(/(\bemail\s+TEXT\b[^,]*?)\s+UNIQUE\b/i, "$1");
  const columns = await names();
  if (relaxed === create) {
    if (/\bUNIQUE\b/i.test(create)) throw new Error("Unexpected UNIQUE constraint in the users table; nothing was rebuilt");
    if (apply) await db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_app_email ON users(app, email)");
    return { status: "already", users, columns: columns.length };
  }
  if (!apply) return { status: "planned", users, columns: columns.length };

  const target = relaxed.replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?["'`[]?users["'`\]]?/i, "CREATE TABLE users_new");
  if (target === relaxed) throw new Error("Could not read the users table definition; nothing was rebuilt");
  const objects = (await db.execute("SELECT sql FROM sqlite_master WHERE tbl_name = 'users' AND type IN ('index', 'trigger') AND sql IS NOT NULL")).rows;
  const list = columns.map(c => `"${c}"`).join(", ");
  const statements: InStatement[] = [
    "DROP TABLE IF EXISTS users_new",
    target,
    `INSERT INTO users_new (${list}) SELECT ${list} FROM users`,
    "DROP TABLE users",
    "ALTER TABLE users_new RENAME TO users",
    ...objects.map(o => String(o.sql)),
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_app_email ON users(app, email)",
  ];
  // migrate() runs one transaction with foreign keys off, as SQLite requires for a rebuild.
  await db.migrate(statements);

  const after = await count();
  const kept = await names();
  if (after < users || kept.length !== columns.length) {
    throw new Error(`Check failed: users ${users} -> ${after}, columns ${columns.length} -> ${kept.length}. Restore the backup.`);
  }
  return { status: "done", users: after, columns: kept.length };
}

async function main() {
  config({ path: ".env.local" });
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) throw new Error("TURSO_DATABASE_URL is required (.env.local); nothing was changed");
  const result = await migrateApps(createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN }), process.argv.includes("--apply"));
  const label = { already: "✓ already migrated", planned: "dry run — users table will be rebuilt. Re-run with --apply.", done: "✓ migrated" }[result.status];
  console.log(`${label} (${result.users} users, ${result.columns} columns)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
