/** Shared by the API and browser. The allowance belongs to the account, not a topic. Per app: `freeLessons` in ./apps. */
export const FREE_LESSON_LIMIT = 10;
export interface AccessLesson { id: string; level: string; order: number; isPublished: boolean }
export function previewLessons<T extends AccessLesson>(lessons: T[], level: string, limit = FREE_LESSON_LIMIT): T[] {
  const levels = ["A0", "A1", "A2", "B1", "B2", "C1", "C2"];
  const start = levels.indexOf(level);
  return lessons.filter(l => l.isPublished && levels.indexOf(l.level) >= start)
    .sort((a, b) => levels.indexOf(a.level) - levels.indexOf(b.level) || a.order - b.order || a.id.localeCompare(b.id))
    .slice(0, limit);
}
/**
 * Distinct completed lessons. When the current catalog is given, completions of
 * lessons that no longer exist (e.g. replaced by a new course) do not use up
 * the free allowance.
 */
export function completedCount(completed: string[], lessons?: { id: string }[]): number {
  if (!lessons) return new Set(completed).size;
  const ids = new Set(lessons.map(l => l.id));
  return new Set(completed.filter(id => ids.has(id))).size;
}
export function fullAccess(status: string): boolean { return ["plus", "trial", "past_due"].includes(status); }
export function canReadLesson(id: string, lessons: AccessLesson[], completed: string[], level: string, status: string, limit = FREE_LESSON_LIMIT): boolean {
  const lesson = lessons.find(l => l.id === id && l.isPublished);
  if (!lesson) return false;
  if (fullAccess(status)) return true;
  if (status !== "free") return false;
  if (completed.includes(id)) return true;
  return completedCount(completed, lessons) < limit && previewLessons(lessons, level, limit).some(l => l.id === id);
}
