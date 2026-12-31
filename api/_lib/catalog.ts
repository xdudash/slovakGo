/**
 * Lesson catalogs of the packed courses (up to 3500 lessons each).
 *
 * A full catalog with words is about 10 MB, over Vercel's 4.5 MB response limit and the
 * phone's local storage. So lessons are listed in one language, and words come only for
 * lessons the learner can meet in practice. SlovakGO keeps its original catalog format.
 *
 * The parsed catalog stays in memory per app and is re-read only when a lesson changes.
 */
import { DEFAULT_APP, type AppId } from "../../shared/apps";
import { localizeLesson, type LessonLang } from "../../shared/localizeLesson";
import { LESSON_CONTENT_FIELDS, query, queryOne, safeJson } from "./core";

export interface CatalogLesson extends Record<string, unknown> { id: string; level: string; order: number; isPublished: boolean; words: unknown[] }

export const isLean = (app: AppId): boolean => app !== DEFAULT_APP;

/** Lessons whose words are sent: about 1.5 MB at most. */
export const WORD_LESSONS_MAX = 1500;
const PAGE = 400;

const cache = new Map<AppId, { version: string; lessons: Promise<CatalogLesson[]> }>();

async function readAll(app: AppId): Promise<CatalogLesson[]> {
  const strip = LESSON_CONTENT_FIELDS.map((f) => `'$.${f}'`).join(", ");
  const out: CatalogLesson[] = [];
  // In pages: the database refuses a single result of this size.
  for (let after = 0; ;) {
    const rows = await query(
      `SELECT rowid AS n, published, updated_at, json_remove(data_json, ${strip}) AS j FROM lessons WHERE app = ? AND rowid > ? ORDER BY rowid LIMIT ${PAGE}`,
      [app, after]
    );
    for (const r of rows) {
      const lesson = safeJson<CatalogLesson | null>(String(r.j), null);
      if (lesson) out.push({ ...lesson, words: lesson.words ?? [], isPublished: Number(r.published) === 1, updatedAt: String(r.updated_at) });
    }
    if (rows.length < PAGE) return out;
    after = Number(rows[rows.length - 1].n);
  }
}

export async function getCatalog(app: AppId): Promise<CatalogLesson[]> {
  const row = await queryOne("SELECT COUNT(*) AS n, SUM(published) AS shown, MAX(updated_at) AS at FROM lessons WHERE app = ?", [app]);
  const version = `${row?.n}:${row?.shown}:${row?.at}`;
  const ready = cache.get(app);
  if (ready?.version === version) return ready.lessons;
  const lessons = readAll(app);
  cache.set(app, { version, lessons });
  lessons.catch(() => { if (cache.get(app)?.lessons === lessons) cache.delete(app); });
  return lessons;
}
/** Two edits within one second look the same to the version check, so writers call this. */
export function forgetCatalog(): void { cache.clear(); }

/** Which lessons come with words: finished ones, latest first, then the rest of the current level. */
export function wordLessons(lessons: CatalogLesson[], completed: string[], level: string): Set<string> {
  const known = new Set(lessons.map(l => l.id));
  const wanted = [...completed.filter(id => known.has(id)).reverse(), ...lessons.filter(l => l.level === level).map(l => l.id)];
  return new Set([...new Set(wanted)].slice(0, WORD_LESSONS_MAX));
}

/** A word without what the client can derive or never shows outside a lesson. */
function slimWord(word: unknown): Record<string, unknown> {
  const { id, sk, uk, exampleSk, exampleUk, level, topic, lessonId, transcription } = word as Record<string, unknown>;
  return { id, sk, uk, exampleSk, exampleUk, level, topic, lessonId, transcription };
}

/** One catalog row for a learner. Without `lang` (admins) texts keep every language. */
export function leanShell(lesson: CatalogLesson, lang: LessonLang | undefined, withWords: boolean): CatalogLesson {
  const { words, ...rest } = lesson;
  delete rest.localization;
  const shell = (lang ? localizeLesson(rest, lang) : rest) as CatalogLesson;
  return { ...shell, words: withWords && lang ? localizeLesson({ topic: lesson.topic, words }, lang).words.map(slimWord) : [], wordsCount: words.length };
}
