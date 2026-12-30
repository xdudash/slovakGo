/**
 * One-click deployment of the bundled course (lessons/**.json) from the admin panel.
 *
 * The course files ship with the API function (vercel.json includeFiles), so the
 * server — which already holds the database credentials — can write them without
 * anyone needing Turso access locally. Steps are separate requests so each stays
 * well inside the serverless time limit, and every step is idempotent:
 *
 *   GET  /admin/course              plan: what would be inserted / updated / removed
 *   POST /admin/course {backup}     copy every current lesson row into lessons_backup
 *   POST /admin/course {upsert}     write one slice of the course (offset/limit)
 *   POST /admin/course {cleanup}    remove lessons that are not part of the course
 *                                   (refused until a backup exists and every course
 *                                   lesson is present)
 */
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { DEFAULT_APP, adminApp, appOf, type AppId } from "./apps";
import { checkRole, ensureCol, exec, fail, getDb, nowIso, query, queryOne, requireUid, respond } from "./core";
import { normalizeLessonPayload } from "./lessonValidation";

type CourseLesson = ReturnType<typeof normalizeLessonPayload>;

const UPSERT_LIMIT_MAX = 60;
const cached = new Map<string, CourseLesson[]>();

/** Slovak lessons live in lessons/, every other course in courses/<app>/lessons/. */
export function courseDir(app: AppId = DEFAULT_APP): string {
  if (app !== DEFAULT_APP) return resolve(process.env.COURSES_DIR ?? join(process.cwd(), "courses"), app, "lessons");
  return process.env.COURSE_DIR ? resolve(process.env.COURSE_DIR) : resolve(process.cwd(), "lessons");
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (e.name.endsWith(".json")) out.push(p);
  }
  return out;
}

/** Loads and validates the bundled course in a stable order. */
export async function loadCourse(app: AppId = DEFAULT_APP): Promise<CourseLesson[]> {
  const dir = courseDir(app);
  const ready = cached.get(dir);
  if (ready) return ready;
  const files = (await walk(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [] as string[];
    throw err;
  })).sort();
  const lessons: CourseLesson[] = [];
  for (const f of files) {
    const parsed = JSON.parse(await readFile(f, "utf8")) as { lessons?: unknown[] };
    for (const raw of parsed.lessons ?? [parsed]) lessons.push(normalizeLessonPayload(raw));
  }
  const ids = new Set(lessons.map((l) => String(l.id)));
  if (ids.size !== lessons.length) throw new Error("У файлах курсу є дублікати id уроків");
  cached.set(dir, lessons);
  return lessons;
}

async function ensureBackupTable(): Promise<void> {
  await exec(
    `CREATE TABLE IF NOT EXISTS lessons_backup (
       backup_id TEXT NOT NULL, id TEXT NOT NULL, data_json TEXT NOT NULL,
       published INTEGER NOT NULL, created_by TEXT, updated_at TEXT NOT NULL,
       backed_up_at TEXT NOT NULL, PRIMARY KEY (backup_id, id))`
  );
  await ensureCol("lessons_backup", "app", `TEXT NOT NULL DEFAULT '${DEFAULT_APP}'`);
}

async function plan(app: AppId) {
  const course = await loadCourse(app);
  const courseIds = new Set(course.map((l) => String(l.id)));
  const existing = (await query("SELECT id FROM lessons WHERE app = ?", [app])).map((r) => String(r.id));
  const existingSet = new Set(existing);
  const oldIds = existing.filter((id) => !courseIds.has(id));
  const present = course.filter((l) => existingSet.has(String(l.id))).length;
  await ensureBackupTable();
  const lastBackup = await queryOne(
    "SELECT backup_id, MAX(backed_up_at) AS at, COUNT(*) AS n FROM lessons_backup WHERE app = ? GROUP BY backup_id ORDER BY at DESC LIMIT 1", [app]
  );
  const levels: Record<string, number> = {};
  for (const l of course) levels[String(l.level)] = (levels[String(l.level)] ?? 0) + 1;
  return {
    app,
    course: course.length,
    levels,
    existing: existing.length,
    toInsert: course.length - present,
    toUpdate: present,
    toDelete: oldIds.length,
    oldSample: oldIds.slice(0, 10),
    lastBackup: lastBackup ? { id: String(lastBackup.backup_id), at: String(lastBackup.at), lessons: Number(lastBackup.n) } : null,
  };
}

export async function handleAdminCourse(req: VercelRequest, res: VercelResponse, body: Record<string, unknown>): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  if (!(await checkRole(uid, "admin"))) return fail(res, "Недостатньо прав", 403);

  // Every step touches one app only: cleanup deletes lessons, so it must never see another course.
  const app = adminApp(req, body);
  if (!app) return fail(res, "Обери один застосунок", 422);

  try {
    if (req.method === "GET") return respond(res, { ok: true, plan: await plan(app) });

    const step = String(body.step ?? "");
    if (step === "backup") {
      await ensureBackupTable();
      const backupId = `backup-${nowIso()}-${randomUUID().slice(0, 8)}`;
      await exec(
        `INSERT INTO lessons_backup (backup_id, id, data_json, published, created_by, updated_at, backed_up_at, app)
         SELECT ?, id, data_json, published, created_by, updated_at, ?, app FROM lessons WHERE app = ?`,
        [backupId, nowIso(), app]
      );
      const n = await queryOne("SELECT COUNT(*) AS n FROM lessons_backup WHERE backup_id = ?", [backupId]);
      return respond(res, { ok: true, backupId, lessons: Number(n?.n ?? 0) });
    }

    if (step === "upsert") {
      const course = await loadCourse(app);
      const offset = Math.max(0, Math.floor(Number(body.offset ?? 0)) || 0);
      const limit = Math.min(UPSERT_LIMIT_MAX, Math.max(1, Math.floor(Number(body.limit ?? 40)) || 40));
      const slice = course.slice(offset, offset + limit);
      const now = nowIso();
      const taken = slice.length
        ? (await query(`SELECT id, app FROM lessons WHERE id IN (${slice.map(() => "?").join(",")})`, slice.map(l => String(l.id)))).find(r => appOf(r.app) !== app)
        : undefined;
      if (taken) return fail(res, `Урок ${String(taken.id)} належить іншому застосунку`, 409);
      if (slice.length) {
        await getDb().batch(slice.map((l) => ({
          sql: `INSERT INTO lessons (id, data_json, published, created_by, updated_at, app) VALUES (?, ?, ?, NULL, ?, ?)
                ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, published = excluded.published, updated_at = excluded.updated_at`,
          args: [String(l.id), JSON.stringify(l), l.isPublished ? 1 : 0, now, app],
        })), "write");
      }
      return respond(res, { ok: true, written: slice.length, next: offset + slice.length, total: course.length, done: offset + slice.length >= course.length });
    }

    if (step === "cleanup") {
      await ensureBackupTable();
      const course = await loadCourse(app);
      if (!course.length) return fail(res, "У репозиторії немає уроків цього курсу", 409);
      const courseIds = new Set(course.map((l) => String(l.id)));
      const existing = (await query("SELECT id FROM lessons WHERE app = ?", [app])).map((r) => String(r.id));
      const missing = course.length - existing.filter((id) => courseIds.has(id)).length;
      if (missing > 0) return fail(res, `Спочатку завантаж увесь курс: бракує ${missing} уроків`, 409);
      const oldIds = existing.filter((id) => !courseIds.has(id));
      if (oldIds.length) {
        let backedUp = 0;
        for (let i = 0; i < oldIds.length; i += 200) {
          const chunk = oldIds.slice(i, i + 200);
          const r = await queryOne(`SELECT COUNT(DISTINCT id) AS n FROM lessons_backup WHERE id IN (${chunk.map(() => "?").join(",")})`, chunk);
          backedUp += Number(r?.n ?? 0);
        }
        if (backedUp < oldIds.length) return fail(res, "Спочатку зроби резервну копію старих уроків", 409);
        for (let i = 0; i < oldIds.length; i += 200) {
          const chunk = oldIds.slice(i, i + 200);
          await exec(`DELETE FROM lessons WHERE id IN (${chunk.map(() => "?").join(",")})`, chunk);
        }
      }
      const n = await queryOne("SELECT COUNT(*) AS n FROM lessons WHERE app = ?", [app]);
      return respond(res, { ok: true, deleted: oldIds.length, lessons: Number(n?.n ?? 0) });
    }

    return fail(res, "Невідомий крок", 422);
  } catch (err) {
    console.error("[course deploy]", err);
    return fail(res, `Помилка розгортання: ${(err as Error).message}`, 500);
  }
}
