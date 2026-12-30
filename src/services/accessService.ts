import type { Lesson, Progress, SubscriptionStatus, UserLevel } from "../types";
import { canReadLesson, completedCount, fullAccess, previewLessons } from "../../shared/access";
import { currentApp } from "./currentApp";

const FREE_LESSON_LIMIT = currentApp.freeLessons;

// An empty local catalog (still loading) must not make every completion look stale.
function published(lessons: Lesson[]): Lesson[] | undefined {
  const list = lessons.filter(l => l.isPublished);
  return list.length ? list : undefined;
}

export const accessService = {
  hasFullAccess: fullAccess,
  firstPreviewLessons(lessons: Lesson[], level: UserLevel): Lesson[] { return previewLessons(lessons, level, FREE_LESSON_LIMIT); },
  hasCompletedPreviewAtAnyLevel(lessons: Lesson[], progress: Progress): boolean {
    return completedCount(progress.completedLessons, published(lessons)) >= FREE_LESSON_LIMIT;
  },
  canUsePreview(lessons: Lesson[], progress: Progress, status: SubscriptionStatus): boolean {
    return status === "free" && completedCount(progress.completedLessons, published(lessons)) < FREE_LESSON_LIMIT;
  },
  canOpenLesson(id: string, lessons: Lesson[], progress: Progress, status: SubscriptionStatus): boolean {
    return canReadLesson(id, lessons, progress.completedLessons, progress.freePreviewLevel ?? progress.currentLevel, status, FREE_LESSON_LIMIT);
  },
  isFinalPreviewLesson(id: string, lessons: Lesson[], progress: Progress, status: SubscriptionStatus): boolean {
    return status === "free" && completedCount(progress.completedLessons, published(lessons)) === FREE_LESSON_LIMIT - 1
      && !progress.completedLessons.includes(id) && this.canOpenLesson(id, lessons, progress, status);
  }
};
