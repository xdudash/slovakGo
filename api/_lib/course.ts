/**
 * One-click deployment of the bundled course (lessons/**.json) from the admin panel.
 *
 * The course files ship with the API function (vercel.json includeFiles), so the
 * server — which already holds the database credentials — can write them without
 * anyone needing Turso access locally. Steps are separate requests so each stays
 * well inside the serverless time limit, and every step is idempotent:
 *
 *   GET  /admin/course              plan: what would be inserted / updated / removed
 *   POST /admin/course {prepare}    once, for the first new app: one email in several apps
 *   POST /admin/course {backup}     copy every current lesson row into lessons_backup
 *   POST /admin/course {upsert}     write one slice of the course (offset/limit)
 *   POST /admin/course {publish}    show or hide a whole level (courses in packs)
 *   POST /admin/course {cleanup}    remove lessons that are not part of the course
 *                                   (refused until a backup exists and every course
 *                                   lesson is present)
 */
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { DEFAULT_APP, adminApp, appOf, type AppId } from "./apps";
import { forgetCatalog } from "./catalog";
import { checkRole, ensureCol, exec, fail, getDb, nowIso, query, queryOne, requireUid, respond } from "./core";
import { normalizeLessonPayload } from "./lessonValidation";
import { migrateApps } from "./migrateApps";

type CourseLesson = ReturnType<typeof normalizeLessonPayload>;

const UPSERT_LIMIT_MAX = 60;
const cached = new Map<string, CourseLesson[]>();

/** Slovak lessons are plain files in lessons/. The other courses are packs built by courses/tools/pack.py. */
export function courseDir(): string {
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

/** What a deploy needs to know without holding a whole course (up to 60 MB of JSON) in memory. */
export interface CourseSource {
  /** Lesson ids by level, in course order. */
  levels: Record<string, string[]>;
  /** Lessons [offset, offset + limit) in that order. */
  slice(offset: number, limit: number): Promise<CourseLesson[]>;
}

export async function courseSource(app: AppId): Promise<CourseSource> {
  if (app === DEFAULT_APP) {
    const course = await loadCourse();
    const levels: Record<string, string[]> = {};
    for (const l of course) (levels[String(l.level)] ??= []).push(String(l.id));
    return { levels, slice: async (offset, limit) => course.slice(offset, offset + limit) };
  }
  // Plain string joining on purpose. Vercel's bundler evaluates path.join/resolve, and for a path
  // with an unknown part it packs the whole repository and fails. vercel.json ships these files.
  const dir = [process.env.COURSES_DIR ?? [process.cwd(), "courses"].join("/"), app, "dist"].join("/");
  const manifest = await readFile([dir, "manifest.json"].join("/"), "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (!manifest) return { levels: {}, slice: async () => [] };
  const entries = Object.entries((JSON.parse(manifest) as { levels: Record<string, { ids: string[] }> }).levels);
  return {
    levels: Object.fromEntries(entries.map(([level, { ids }]) => [level, ids])),
    async slice(offset, limit) {
      const out: CourseLesson[] = [];
      let start = 0;
      for (const [level, { ids }] of entries) {
        const from = Math.max(0, offset - start), to = Math.min(ids.length, offset + limit - start);
        if (from < to) for (const line of (await readPack([dir, `${level}.jsonl.gz`].join("/"))).slice(from, to)) out.push(normalizeLessonPayload(JSON.parse(line)));
        start += ids.length;
      }
      return out;
    },
  };
}

let lastPack: { file: string; lines: string[] } | null = null;
/** One level at a time stays unpacked: a deploy reads the course in order. */
async function readPack(file: string): Promise<string[]> {
  if (lastPack?.file !== file) {
    lastPack = { file, lines: (await promisify(gunzip)(await readFile(file))).toString("utf8").trimEnd().split("\n") };
  }
  return lastPack.lines;
}

/** Loads and validates the Slovak course in a stable order. */
export async function loadCourse(): Promise<CourseLesson[]> {
  const dir = courseDir();
  const ready = cached.get(dir);
  if (ready) return ready;
  const files = (await walk(dir)).sort();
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
  const { levels: ids } = await courseSource(app);
  const course = Object.values(ids).flat();
  const courseIds = new Set(course);
  const rows = await query("SELECT id, published FROM lessons WHERE app = ?", [app]);
  const existing = rows.map((r) => String(r.id));
  const shown = new Set(rows.filter((r) => Number(r.published)).map((r) => String(r.id)));
  const existingSet = new Set(existing);
  const oldIds = existing.filter((id) => !courseIds.has(id));
  const present = course.filter((id) => existingSet.has(id)).length;
  await ensureBackupTable();
  const lastBackup = await queryOne(
    "SELECT backup_id, MAX(backed_up_at) AS at, COUNT(*) AS n FROM lessons_backup WHERE app = ? GROUP BY backup_id ORDER BY at DESC LIMIT 1", [app]
  );
  const levels: Record<string, number> = {};
  // How many lessons of each level are in the app and how many of them learners can see.
  const state: Record<string, { loaded: number; published: number }> = {};
  for (const [level, list] of Object.entries(ids)) {
    levels[level] = list.length;
    state[level] = { loaded: list.filter((id) => existingSet.has(id)).length, published: list.filter((id) => shown.has(id)).length };
  }
  return {
    app,
    // One email in several apps needs the users table rebuilt once.
    prepared: (await migrateApps(getDb(), false)).status === "already",
    course: course.length,
    levels,
    state,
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

    // Preview deployments may share the production database. Until the live site knows about apps,
    // it would show these lessons to SlovakGO learners.
    if (app !== DEFAULT_APP && process.env.VERCEL_ENV === "preview" && process.env.ALLOW_PREVIEW_COURSES !== "1") {
      return fail(res, "Курс можна завантажити лише на робочому сайті, після вливання PR", 409);
    }
    const step = String(body.step ?? "");
    if (step === "prepare") {
      if (app === DEFAULT_APP) return fail(res, "Підготовка потрібна лише для нових застосунків", 422);
      return respond(res, { ok: true, ...(await migrateApps(getDb(), true)) });
    }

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
      const source = await courseSource(app);
      const total = Object.values(source.levels).reduce((sum, ids) => sum + ids.length, 0);
      const offset = Math.max(0, Math.floor(Number(body.offset ?? 0)) || 0);
      const limit = Math.min(UPSERT_LIMIT_MAX, Math.max(1, Math.floor(Number(body.limit ?? 40)) || 40));
      const slice = await source.slice(offset, limit);
      const now = nowIso();
      const stored = slice.length
        ? await query(`SELECT id, app, published FROM lessons WHERE id IN (${slice.map(() => "?").join(",")})`, slice.map(l => String(l.id)))
        : [];
      const taken = stored.find(r => appOf(r.app) !== app);
      if (taken) return fail(res, `Урок ${String(taken.id)} належить іншому застосунку`, 409);
      // Packs carry no publication state: levels are shown and hidden from the admin panel,
      // and reloading a corrected course must not hide what learners already see.
      if (app !== DEFAULT_APP) {
        const visible = new Set(stored.filter(r => Number(r.published)).map(r => String(r.id)));
        for (const l of slice) l.isPublished = visible.has(String(l.id));
      }
      if (slice.length) {
        await getDb().batch(slice.map((l) => ({
          sql: `INSERT INTO lessons (id, data_json, published, created_by, updated_at, app) VALUES (?, ?, ?, NULL, ?, ?)
                ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, published = excluded.published, updated_at = excluded.updated_at`,
          args: [String(l.id), JSON.stringify(l), l.isPublished ? 1 : 0, now, app],
        })), "write");
      }
      return respond(res, { ok: true, written: slice.length, next: offset + slice.length, total, done: offset + slice.length >= total });
    }

    if (step === "publish") {
      if (app === DEFAULT_APP) return fail(res, "Рівні SlovakGO публікуються у списку уроків", 422);
      const ids = (await courseSource(app)).levels[String(body.level ?? "")];
      if (!ids?.length || typeof body.published !== "boolean") return fail(res, "Невідомий рівень", 422);
      const now = nowIso();
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        await exec(
          `UPDATE lessons SET published = ?, data_json = json_set(data_json, '$.isPublished', json(?)), updated_at = ?
            WHERE app = ? AND published != ? AND id IN (${chunk.map(() => "?").join(",")})`,
          [body.published ? 1 : 0, String(body.published), now, app, body.published ? 1 : 0, ...chunk]
        );
      }
      forgetCatalog();
      return respond(res, { ok: true });
    }

    if (step === "cleanup") {
      await ensureBackupTable();
      const course = Object.values((await courseSource(app)).levels).flat();
      if (!course.length) return fail(res, "У репозиторії немає уроків цього курсу", 409);
      const courseIds = new Set(course);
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
