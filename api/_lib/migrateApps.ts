/**
 * Lets one email register in several language apps.
 *
 * `users.email` was unique across the whole table. SQLite cannot drop that constraint,
 * so the table is rebuilt with the same columns and rows in one transaction, then
 * `UNIQUE (app, email)` takes its place. A copy of the table is saved first.
 * Runs from the admin panel before the first course is loaded, or with `npm run migrate:apps`.
 * Safe to run again: a migrated database is left alone.
 */
import type { Client, InStatement } from "@libsql/client";

const COPY_PREFIX = "users_copy_";
const COPY_DAYS = 14;

export interface MigrationResult { status: "already" | "planned" | "done"; users: number; columns: number; copy?: string }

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
  const copy = `${COPY_PREFIX}${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}`;
  await db.execute(`CREATE TABLE ${copy} AS SELECT * FROM users`);
  const copied = Number((await one(`SELECT COUNT(*) AS n FROM ${copy}`))?.n ?? 0);
  if (copied < users) throw new Error(`Copy is incomplete: ${copied} of ${users} users; nothing was rebuilt`);

  // migrate() runs one transaction with foreign keys off, as SQLite requires for a rebuild.
  await db.migrate(statements);

  const after = await count();
  const kept = await names();
  if (after < users || kept.length !== columns.length) {
    throw new Error(`Check failed: users ${users} -> ${after}, columns ${columns.length} -> ${kept.length}. The copy is in ${copy}.`);
  }
  return { status: "done", users: after, columns: kept.length, copy };
}

/** The copy holds personal data, so it does not stay longer than it can be useful. */
export async function dropOldUserCopies(db: Client, now = Date.now()): Promise<void> {
  const { rows } = await db.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'users!_copy!_%' ESCAPE '!'");
  const oldest = new Date(now - COPY_DAYS * 86400_000).toISOString().replace(/\D/g, "").slice(0, 14);
  for (const name of rows.map(r => String(r.name))) {
    if (/^users_copy_\d{14}$/.test(name) && name.slice(COPY_PREFIX.length) < oldest) await db.execute(`DROP TABLE ${name}`);
  }
}
