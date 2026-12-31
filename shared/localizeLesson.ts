/**
 * Lessons of the packed courses hold every explanation language at once: any text is
 * a string or a map `{ uk, ru, en, vi }`. This picks one language, after which the
 * lesson looks like an ordinary single-language one. Applying it twice is harmless.
 */
export const LESSON_LANGS = ["uk", "ru", "en", "vi"] as const;
export type LessonLang = typeof LESSON_LANGS[number];

export function isLessonLang(value: unknown): value is LessonLang {
  return typeof value === "string" && (LESSON_LANGS as readonly string[]).includes(value);
}

const isTextMap = (v: Record<string, unknown>) => "uk" in v && Object.keys(v).every(isLessonLang);

function pick(value: unknown, lang: LessonLang): unknown {
  if (Array.isArray(value)) return value.map((v) => pick(v, lang));
  if (!value || typeof value !== "object") return value;
  const map = value as Record<string, unknown>;
  // English is the better guess for someone whose language the course does not have.
  if (isTextMap(map)) return pick(map[lang] ?? (lang === "vi" ? map.en : undefined) ?? map.uk, lang);
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, pick(v, lang)]));
}

type LocalizedWord = { uk?: string; translation?: unknown; exampleUk?: string; example?: { translation?: unknown } };

export function localizeWord<T>(word: T, lang: LessonLang): T {
  const out = pick(word, lang) as T & LocalizedWord;
  if (typeof out.translation === "string") out.uk = out.translation;
  if (typeof out.example?.translation === "string") out.exampleUk = out.example.translation;
  return out;
}

export function localizeLesson<T extends object>(lesson: T, lang: LessonLang): T {
  const { words, ...rest } = lesson as T & { words?: unknown[] };
  const out = pick(rest, lang) as T & { words?: unknown[]; topic?: unknown };
  if (words) out.words = words.map((w) => {
    const word = localizeWord(w, lang) as { topic?: unknown };
    // Packed words carry the topic in Ukrainian only; the lesson has it in every language.
    return word?.topic && typeof out.topic === "string" && out.topic ? { ...word, topic: out.topic } : word;
  });
  return out;
}
