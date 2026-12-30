/**
 * Deploy the generated SlovakGO course (lessons/**.json) to the production lessons table.
 *
 *   npx tsx scripts/deploy-course.ts            # dry run: backup + plan, changes nothing
 *   npx tsx scripts/deploy-course.ts --apply    # backup, delete old lessons, upsert the course
 *   npx tsx scripts/deploy-course.ts --app=cs   # another app's course from courses/cs/dist
 *
 * Needs TURSO_DATABASE_URL / TURSO_AUTH_TOKEN in .env.local (same as backup:lessons).
 * Other courses keep the publication state they have in the database; new lessons arrive hidden.
 * Every lesson goes through the same normalizeLessonPayload() as the admin bulk import.
 * Only lessons of the chosen app are read, replaced or deleted (Slovak by default).
 * "Old" lessons = its rows whose id is not part of the course; they are written to
 * backups/lessons-<app>-<timestamp>.json before anything is deleted.
 */
import { createClient } from "@libsql/client";
import { config } from "dotenv";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { courseSource } from "../api/_lib/course";
import { DEFAULT_APP, isAppId } from "../shared/apps";

config({ path: ".env.local" });
const apply = process.argv.includes("--apply");
const app = process.argv.find((a) => a.startsWith("--app="))?.slice("--app=".length) ?? DEFAULT_APP;
if (!isAppId(app)) throw new Error(`Unknown app "${app}"`);

const source = await courseSource(app);
const total = Object.values(source.levels).flat().length;
if (!total) throw new Error("The course is empty; nothing was changed");
const course = await source.slice(0, total);
const courseIds = new Set(course.map((l) => String(l.id)));
if (courseIds.size !== course.length) throw new Error("duplicate lesson ids in the course");
console.log(`${app} course: ${course.length} lessons`);

const databaseUrl = process.env.TURSO_DATABASE_URL;
if (!databaseUrl) throw new Error("TURSO_DATABASE_URL is required (.env.local); nothing was changed");
const db = createClient({ url: databaseUrl, authToken: process.env.TURSO_AUTH_TOKEN });

const columns = await db.execute("SELECT name FROM pragma_table_info('lessons')");
if (!columns.rows.some((c) => c.name === "app")) throw new Error("lessons.app is missing: deploy the API or run npm run migrate first");
const existing = await db.execute({ sql: "SELECT id, data_json, published, created_by, updated_at FROM lessons WHERE app = ? ORDER BY rowid", args: [app] });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await mkdir(resolve("backups"), { recursive: true });
const backupPath = resolve("backups", `lessons-${app}-${stamp}.json`);
await writeFile(
  backupPath,
  JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      count: existing.rows.length,
      lessons: existing.rows.map((r) => ({
        id: String(r.id),
        data: JSON.parse(String(r.data_json)),
        published: Boolean(r.published),
        createdBy: r.created_by === null ? null : String(r.created_by),
        updatedAt: String(r.updated_at),
      })),
    },
    null,
    2
  )
);
console.log(`backup: ${existing.rows.length} existing lessons -> ${backupPath}`);

if (app !== DEFAULT_APP) {
  const visible = new Set(existing.rows.filter((r) => Number(r.published)).map((r) => String(r.id)));
  for (const l of course) l.isPublished = visible.has(String(l.id));
}

const oldIds = existing.rows.map((r) => String(r.id)).filter((id) => !courseIds.has(id));
const updates = course.filter((l) => existing.rows.some((r) => String(r.id) === String(l.id))).length;
console.log(`plan: delete ${oldIds.length} old lessons, insert ${course.length - updates} new, update ${updates}`);
if (oldIds.length) console.log(`  old ids: ${oldIds.slice(0, 20).join(", ")}${oldIds.length > 20 ? " …" : ""}`);

if (!apply) {
  console.log("dry run — nothing changed. Re-run with --apply to deploy.");
  process.exit(0);
}

const now = new Date().toISOString();
const stmts = [
  ...oldIds.map((id) => ({ sql: "DELETE FROM lessons WHERE id = ? AND app = ?", args: [id, app] })),
  ...course.map((l) => ({
    sql: `INSERT INTO lessons (id, data_json, published, created_by, updated_at, app) VALUES (?, ?, ?, NULL, ?, ?)
          ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, published = excluded.published, updated_at = excluded.updated_at
          WHERE lessons.app = excluded.app`,
    args: [String(l.id), JSON.stringify(l), l.isPublished ? 1 : 0, now, app],
  })),
];
await db.batch(stmts, "write"); // one transaction: all or nothing
const after = await db.execute({ sql: "SELECT COUNT(*) AS n FROM lessons WHERE app = ?", args: [app] });
console.log(`done: lessons table now has ${after.rows[0].n} rows (expected ${course.length})`);
