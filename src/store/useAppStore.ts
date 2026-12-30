import type { AppId } from "../../shared/apps";
import { getAdminLessonApp } from "../services/adminScope";
import { create } from "zustand";
import { accessService } from "../services/accessService";
import { leaderboardService } from "../services/leaderboardService";
import { lessonService } from "../services/lessonService";
import { progressService } from "../services/progressService";
import { storageService } from "../services/storage";
import { syncService } from "../services/syncService";
import { apiClient } from "../services/apiClient";
import { initialLocale } from '../services/localePreference';
import { getGuestLanguage } from "../services/guestLanguage";
import { CURRENT_APP } from "../services/currentApp";
import { isNativeApp } from '../services/platform';
import type { AnswerRecord, AppData, Lesson, Locale, User, UserLevel, UserRole, UserWord } from "../types";

interface AppStore {
  data: AppData;
  currentUserId?: string;
  authError?: string;
  syncMessage?: string;
  lastSyncedAt?: string;
  login: (email: string, password: string) => Promise<User | null>;
  register: (payload: { name: string; email: string; password: string; goal?: string; marketingConsent?: boolean }) => Promise<User | null>;
  logout: () => void;
  updateUser: (patch: Partial<User>) => void;
  completeOnboarding: (goal: string, level: UserLevel) => void;
  setLevel: (level: UserLevel) => void;
  submitPlacement: (correct: number, total: number) => UserLevel;
  completeLesson: (lesson: Lesson, answers: AnswerRecord[]) => void;
  recordWrongAnswer: (lesson: Lesson, exerciseId: string, answer: string) => void;
  toggleFavorite: (wordId: string) => void;
  finishPracticeSession: (results: { wordId: string; correct: boolean }[]) => void;
  restoreHearts: () => void;
  /** Spends crowns on "freeze" or "frame:<id>"; false when it cannot be bought. */
  buyItem: (item: string) => boolean;
  /** Opens today's chest; returns the crowns won, or null when it is not ready. */
  claimChest: () => number | null;
  upsertLesson: (lesson: Lesson) => void;
  bulkSetLessons: (lessons: Lesson[]) => void;
  deleteLesson: (lessonId: string) => void;
  adminUpdateUser: (userId: string, patch: Partial<User>) => void;
  loginAsUser: (userId: string) => Promise<boolean>;
  returnToAdmin: () => void;
  refreshUser: () => Promise<void>;
  drainSync: () => Promise<void>;
  refreshLessons: () => Promise<void>;
  /** Loads a catalog shell's content on demand; returns the full lesson or null. */
  ensureLessonContent: (lessonId: string) => Promise<Lesson | null>;
  autoRestoreSession: () => Promise<boolean>;
  resetLocal: () => void;
}

const sessionKey = "slovakgo.current-user";
const defaultSettings = { language: "uk" as const, notificationsEnabled: true, soundEnabled: true, hapticsEnabled: true };
/** A queued change older than this was held back (offline), so its sync is worth confirming. */
const SYNC_TOAST_AFTER_MS = 30_000;
const lessonContentRequests = new Map<string, Promise<Lesson | null>>();

type RemoteState = {
  user: User;
  progress: AppData["progress"][string];
  userWords: UserWord[];
  lessons?: Lesson[];
  lessonVersion?: string;
};

function initialUserId(): string | undefined {
  return localStorage.getItem(sessionKey) || undefined;
}

function save(data: AppData): AppData {
  storageService.save(data);
  return data;
}

function withSync(data: AppData, userId: string, type: string, payload: Record<string, unknown>) {
  return syncService.enqueue(data, userId, type, payload);
}

async function recoverSyncForUser(data: AppData, userId: string): Promise<AppData> {
  const recovered = await syncService.recover(data.syncQueue, userId);
  return recovered.length ? { ...data, syncQueue: [...data.syncQueue, ...recovered] } : data;
}

function isAdminPreview(): boolean {
  return Boolean(localStorage.getItem("slovakgo.admin-return"));
}

/**
 * Whose lessons to load. Admins see the app picked in the panel, and the learner's
 * own app while previewing them; everyone else gets their app from the server.
 */
function catalogApp(data: AppData, userId: string): AppId | undefined {
  const user = data.users.find((u) => u.id === userId);
  if (isAdminPreview()) return user?.app;
  return user?.role === "admin" ? getAdminLessonApp() : undefined;
}

/** Language the lessons are explained in: the same one useT() shows the interface in. */
function lessonLanguage(data: AppData, userId: string | undefined): Locale {
  const saved = data.users.find((u) => u.id === userId)?.settings?.language;
  return isNativeApp ? getGuestLanguage() : saved ?? getGuestLanguage();
}

function nextLessonId(lessons: Lesson[], completed: string[], level: UserLevel): string | undefined {
  return lessonService.byLevel(lessons, level).find((lesson) => !completed.includes(lesson.id))?.id;
}

function isCachedLessonCatalogComplete(version: string | undefined, data: AppData, role: UserRole | undefined): boolean {
  if (!version || !role) return false;
  const match = /^(all|published):(\d+):/.exec(version);
  if (!match) return false;
  const expectedScope = role === "teacher" || role === "admin" ? "all" : "published";
  if (match[1] !== expectedScope) return false;
  const localCount = expectedScope === "all"
    ? data.lessons.length
    : data.lessons.filter((lesson) => lesson.isPublished).length;
  return localCount === Number(match[2]);
}

function mergeRemoteState(data: AppData, remote: RemoteState): AppData {
  const userId = remote.user.id;
  const users = data.users.filter((user) => user.id !== userId);
  const localProgress = data.progress[userId];
  const progress = {
    ...remote.progress,
    lessonAttempts: localProgress?.lessonAttempts ?? [],
    achievements: progressService.achievements(
      remote.progress.streakDays,
      localProgress?.achievements ?? remote.progress.achievements ?? []
    ),
  };
  return {
    ...data,
    users: [...users, { ...remote.user, settings: { ...defaultSettings, ...remote.user.settings } }],
    progress: { ...data.progress, [userId]: progress },
    userWords: { ...data.userWords, [userId]: remote.userWords },
    lessons: remote.lessons !== undefined ? remote.lessons : data.lessons,
  };
}

export const useAppStore = create<AppStore>((set, get) => ({
  data: storageService.load(),
  currentUserId: initialUserId(),

  async login(email, password) {
    if (!email.trim()) {
      set({ authError: "Введіть email" });
      return null;
    }
    set({ authError: undefined });

    let serverUser: User;
    try {
      const { user: raw } = await apiClient.login(email, password);
      serverUser = raw as User;
    } catch (err: unknown) {
      const e = err as { status?: number };
      if (e.status === 401 || e.status === 422 || e.status === 404) {
        set({ authError: "Невірний email або пароль" });
      } else {
        set({ authError: "Сервер недоступний. Перевір з'єднання." });
      }
      return null;
    }

    const userId = serverUser.id;
    let data = get().data;

    try {
      const fullState = await apiClient.syncPull(0, false) as RemoteState;
      data = mergeRemoteState(data, fullState);
      data = await recoverSyncForUser(data, userId);
    } catch {
      // Only fall back to an existing cached progress snapshot. Entering the app
      // with a user object but no progress leaves the student UI in a permanent
      // loading state and risks overwriting server progress with empty local data.
      if (!data.progress[userId]) {
        await apiClient.logout().catch(() => undefined);
        set({ authError: "Не вдалося завантажити прогрес. Спробуй увійти ще раз." });
        return null;
      }
      const users = data.users.filter(u => u.id !== userId);
      data = {
        ...data,
        users: [...users, { ...serverUser, settings: { ...defaultSettings, ...serverUser.settings } }],
      };
      data = await recoverSyncForUser(data, userId);
    }

    save(data);
    localStorage.setItem(sessionKey, userId);
    set({ data, currentUserId: userId, authError: undefined });
    get().refreshLessons().catch(() => undefined);
    get().drainSync().catch(() => undefined);
    return data.users.find((u) => u.id === userId) ?? null;
  },

  async autoRestoreSession() {
    try {
      const fullState = await apiClient.syncPull(0, false) as RemoteState;
      const userId = fullState.user.id;
      let data = mergeRemoteState(get().data, fullState);
      data = await recoverSyncForUser(data, userId);

      save(data);
      localStorage.setItem(sessionKey, userId);
      set({ data, currentUserId: userId, authError: undefined });
      get().refreshLessons().catch(() => undefined);
      get().drainSync().catch(() => undefined);
      return true;
    } catch (err: unknown) {
      if (err && typeof err === "object" && "status" in err && (err as { status: unknown }).status === 401) {
        get().logout();
      }
      return false;
    }
  },

  async register(payload) {
    if (!payload.name.trim()) {
      set({ authError: "Введіть ім'я" });
      return null;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      set({ authError: "Введіть коректний email" });
      return null;
    }
    if (
      payload.password.length < 8 ||
      !/[A-ZА-ЯІЇЄҐ]/.test(payload.password) ||
      !/[a-zа-яіїєґ]/.test(payload.password) ||
      !/\d/.test(payload.password)
    ) {
      set({ authError: "Пароль має містити мінімум 8 символів, велику та малу літеру і цифру" });
      return null;
    }
    set({ authError: undefined });

    const tentativeId = `user-${crypto.randomUUID()}`;
    try {
      const { user: raw } = await apiClient.register(tentativeId, payload.name.trim(), payload.email, payload.password, payload.goal, payload.marketingConsent);
      const registeredUser = raw as User;
      const userId = registeredUser.id;
      let data = get().data;

      try {
        const fullState = await apiClient.syncPull(0, false) as RemoteState;
        data = mergeRemoteState(data, fullState);
      } catch {
        const now = new Date().toISOString();
        const users = data.users.filter((user) => user.id !== userId);
        data = {
          ...data,
          users: [...users, { ...registeredUser, settings: { ...defaultSettings, ...registeredUser.settings } }],
          progress: {
            ...data.progress,
            [userId]: {
              userId,
              currentLevel: registeredUser.level ?? "A0",
              completedLessons: [],
              lessonAttempts: [],
              xpTotal: 0,
              xpWeekly: 0,
              hearts: 5,
              maxHearts: 5,
              streakDays: 0,
              streakFreezeCount: 0,
              coins: 0,
              mistakes: [],
              achievements: [],
              xpDailyHistory: {},
              updatedAt: now,
            },
          },
          userWords: { ...data.userWords, [userId]: [] },
        };
      }
      data = await recoverSyncForUser(data, userId);

      save(data);
      localStorage.setItem(sessionKey, userId);
      set({ data, currentUserId: userId, authError: undefined });

      get().updateUser({ settings: { ...data.users.find(u => u.id === userId)!.settings, language: initialLocale() } });
      get().refreshLessons().catch(() => undefined);
      get().drainSync().catch(() => undefined);
      return data.users.find((u) => u.id === userId) ?? null;
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      if (e.status === 409) {
        set({ authError: "Email вже зареєстрований" });
      } else if (e.status === 422) {
        set({ authError: e.message || "Перевір введені дані" });
      } else {
        set({ authError: "Не вдалося зареєструватися. Перевір з'єднання." });
      }
      return null;
    }
  },

  async refreshUser() {
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    try {
      const fullState = await apiClient.syncPull(0, false) as RemoteState;
      const data = mergeRemoteState(get().data, fullState);
      save(data);
      set({ data });
      get().refreshLessons().catch(() => undefined);
    } catch {
      // non-fatal — store remains as-is
    }
  },

  async refreshLessons() {
    const { currentUserId, data: currentData } = get();
    if (!currentUserId) return;
    try {
      const role = currentData.users.find((user) => user.id === currentUserId)?.role;
      const storedVersion = storageService.getLessonVersion();
      // The version key and lesson payload live in separate localStorage writes.
      // If the payload was truncated/reset, force a full catalog response instead
      // of accepting an "unchanged" response for an incomplete local catalog.
      const currentVersion = isCachedLessonCatalogComplete(storedVersion, currentData, role)
        ? storedVersion
        : undefined;
      const app = catalogApp(currentData, currentUserId);
      const lang = lessonLanguage(currentData, currentUserId);
      const response = await apiClient.lessonsPull(lang, currentVersion, app);
      // The admin switched apps (or left the preview) while this request was in flight.
      if (get().currentUserId !== currentUserId || catalogApp(get().data, currentUserId) !== app) return;
      if (lessonLanguage(get().data, currentUserId) !== lang) return void get().refreshLessons();
      if (response.unchanged) return;
      const incoming = response.lessons as Lesson[] | undefined;
      if (incoming === undefined) return;
      // Keep content already loaded on demand (e.g. the lesson open right now)
      // when the server sends the same lesson version as a shell again.
      // Not after a language change: that content is in the previous language.
      const loaded = new Map(get().data.lessons.filter((l) => l.contentLoaded && l.contentLang === lang).map((l) => [l.id, l]));
      const lessons = incoming.map((l) => {
        const kept = l.contentDeferred ? loaded.get(l.id) : undefined;
        return kept && kept.updatedAt === l.updatedAt ? { ...kept, isPublished: l.isPublished } : l;
      });
      const data = save({ ...get().data, lessons });
      storageService.setLessonVersion(response.version);
      set({ data });
    } catch {
      // Cached lessons remain available when the background refresh fails.
    }
  },

  async ensureLessonContent(lessonId) {
    const current = get().data.lessons.find((l) => l.id === lessonId);
    if (current && !current.contentDeferred) return current;
    // The path screen prefetches the next lesson; a tap during that fetch
    // shares the same request instead of starting a second one.
    const inFlight = lessonContentRequests.get(lessonId);
    if (inFlight) return inFlight;
    const lang = lessonLanguage(get().data, get().currentUserId);
    const request = (async () => {
      try {
        const response = await apiClient.getLesson(lessonId, lang);
        const lesson = { ...(response.lesson as Lesson), contentDeferred: false, contentLoaded: true, contentLang: lang };
        const lessons = get().data.lessons.some((l) => l.id === lessonId)
          ? get().data.lessons.map((l) => (l.id === lessonId ? lesson : l))
          : [...get().data.lessons, lesson];
        set({ data: { ...get().data, lessons } });
        return lesson;
      } catch {
        return null;
      } finally {
        lessonContentRequests.delete(lessonId);
      }
    })();
    lessonContentRequests.set(lessonId, request);
    return request;
  },

  logout() {
    localStorage.removeItem(sessionKey);
    if (isNativeApp) {
      void import('../services/nativeRemotePush').then(({ disconnectNativePush }) => disconnectNativePush())
        .finally(() => apiClient.logout()).catch(() => undefined);
    } else apiClient.logout().catch(() => undefined);
    set({ currentUserId: undefined });
  },

  updateUser(patch) {
    if (isAdminPreview()) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    const language = lessonLanguage(get().data, currentUserId);
    let data: AppData = {
      ...get().data,
      users: get().data.users.map((user) => (user.id === currentUserId ? { ...user, ...patch, lastActiveAt: new Date().toISOString() } : user))
    };
    data = withSync(data, currentUserId, "profile.update", patch as Record<string, unknown>);
    save(data);
    set({ data });
    // Lessons of the newer courses are explained in the interface language.
    if (CURRENT_APP !== "sk" && patch.settings && (isNativeApp || lessonLanguage(data, currentUserId) !== language)) void get().refreshLessons();
    get().drainSync().catch(() => undefined);
  },

  completeOnboarding(goal, level) {
    if (isAdminPreview()) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    const progress = get().data.progress[currentUserId];
    const currentLessonId = nextLessonId(get().data.lessons, progress.completedLessons, level);
    let data: AppData = {
      ...get().data,
      users: get().data.users.map((user) => (user.id === currentUserId ? { ...user, goal, level, onboardingDone: true } : user)),
      progress: {
        ...get().data.progress,
        [currentUserId]: {
          ...progress, currentLevel: level, currentLessonId,
          freePreviewLevel: get().data.users.find((user) => user.id === currentUserId)?.onboardingDone
            ? progress.freePreviewLevel ?? progress.currentLevel : level,
          updatedAt: new Date().toISOString()
        }
      }
    };
    data = withSync(data, currentUserId, "profile.update", { goal, level, onboardingDone: true });
    save(data);
    set({ data });
    get().drainSync().then(() => get().refreshUser()).catch(() => undefined);
  },

  setLevel(level) {
    if (isAdminPreview()) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    const progress = get().data.progress[currentUserId];
    const currentLessonId = nextLessonId(get().data.lessons, progress.completedLessons, level);
    let data: AppData = {
      ...get().data,
      users: get().data.users.map((user) => (user.id === currentUserId ? { ...user, level } : user)),
      progress: { ...get().data.progress, [currentUserId]: { ...progress, currentLevel: level, currentLessonId, updatedAt: new Date().toISOString() } }
    };
    data = withSync(data, currentUserId, "profile.update", { level });
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
  },

  submitPlacement(correct, total) {
    const ratio = total > 0 ? correct / total : 0;
    const level: UserLevel = ratio >= 0.75 ? "A2" : ratio >= 0.45 ? "A1" : "A0";
    get().setLevel(level);
    return level;
  },

  completeLesson(lesson, answers) {
    if (isAdminPreview()) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    const subStatus = get().data.users.find((u) => u.id === currentUserId)?.subscriptionStatus;
    const progress = progressService.completeLesson(get().data.progress[currentUserId], lesson, answers, subStatus);
    const xpEarned = progress.lessonAttempts[progress.lessonAttempts.length - 1]?.xpEarned ?? 0;
    const userWords = lesson.words.reduce<UserWord[]>((words, word) => progressService.touchWord(currentUserId, word.id, words, true), get().data.userWords[currentUserId] || []);
    let data: AppData = {
      ...get().data,
      progress: { ...get().data.progress, [currentUserId]: { ...progress, currentLessonId: nextLessonId(get().data.lessons, progress.completedLessons, progress.currentLevel) } },
      userWords: { ...get().data.userWords, [currentUserId]: userWords }
    };
    data = { ...data, leaderboard: leaderboardService.recalculate(data.leaderboard, data.users, data.progress) };
    data = withSync(data, currentUserId, "lesson.complete", { lessonId: lesson.id, answers, xpEarned });
    save(data);
    set({ data });
    // Push to server immediately — don't wait for next login
    get().drainSync().catch(() => undefined);
    // Notification permission is requested from the lesson result screen
    // (ReminderOptIn), so the learner taps an in-app card before the system
    // dialog appears instead of getting it unannounced here.
  },

  recordWrongAnswer(lesson, exerciseId, answer) {
    if (isAdminPreview()) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    const exercise = lesson.exercises.find((item) => item.id === exerciseId);
    if (!exercise) return;
    const progress = progressService.wrong(get().data.progress[currentUserId], lesson, exercise, answer);
    const userWords = (exercise.wordIds || []).reduce<UserWord[]>((words, wordId) => progressService.touchWord(currentUserId, wordId, words, false), get().data.userWords[currentUserId] || []);
    let data: AppData = {
      ...get().data,
      progress: { ...get().data.progress, [currentUserId]: progress },
      userWords: { ...get().data.userWords, [currentUserId]: userWords }
    };
    data = withSync(data, currentUserId, "exercise.wrong", { lessonId: lesson.id, exerciseId, answer });
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
  },

  toggleFavorite(wordId) {
    if (isAdminPreview()) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    const words = get().data.userWords[currentUserId] || [];
    const existing = words.find((word) => word.wordId === wordId);
    const next: UserWord = existing
      ? { ...existing, favorite: !existing.favorite }
      : { userId: currentUserId, wordId, status: "new", mistakeCount: 0, correctCount: 0, favorite: true };
    let data: AppData = {
      ...get().data,
      userWords: { ...get().data.userWords, [currentUserId]: [...words.filter((word) => word.wordId !== wordId), next] }
    };
    data = withSync(data, currentUserId, "word.update", { wordId, favorite: next.favorite });
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
  },

  finishPracticeSession(results) {
    if (isAdminPreview() || results.length === 0) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    const subStatus = get().data.users.find((u) => u.id === currentUserId)?.subscriptionStatus;
    const progress = progressService.practiceDone(get().data.progress[currentUserId], subStatus);
    const userWords = results.reduce<UserWord[]>(
      (words, { wordId, correct }) => progressService.touchWord(currentUserId, wordId, words, correct),
      get().data.userWords[currentUserId] || []
    );
    let data: AppData = {
      ...get().data,
      progress: { ...get().data.progress, [currentUserId]: progress },
      userWords: { ...get().data.userWords, [currentUserId]: userWords },
    };
    data = { ...data, leaderboard: leaderboardService.recalculate(data.leaderboard, data.users, data.progress) };
    data = withSync(data, currentUserId, "practice.complete", { results: results as unknown as Record<string, unknown> });
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
  },

  buyItem(item) {
    if (isAdminPreview()) return false;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return false;
    const next = progressService.buy(get().data.progress[currentUserId], item);
    if (!next) return false;
    let data: AppData = { ...get().data, progress: { ...get().data.progress, [currentUserId]: next } };
    data = withSync(data, currentUserId, "shop.buy", { item });
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
    return true;
  },

  claimChest() {
    if (isAdminPreview()) return null;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return null;
    const result = progressService.claimChest(get().data.progress[currentUserId]);
    if (!result) return null;
    let data: AppData = { ...get().data, progress: { ...get().data.progress, [currentUserId]: result.progress } };
    data = withSync(data, currentUserId, "chest.claim", {});
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
    return result.crowns;
  },

  restoreHearts() {
    if (isAdminPreview()) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    const progress = progressService.restoreHearts(get().data.progress[currentUserId]);
    let data = { ...get().data, progress: { ...get().data.progress, [currentUserId]: progress } };
    data = withSync(data, currentUserId, "hearts.restore", {});
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
  },

  upsertLesson(lesson) {
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    let lessons = get().data.lessons;
    lessons = lessons.some((item) => item.id === lesson.id) ? lessons.map((item) => (item.id === lesson.id ? lesson : item)) : [...lessons, lesson];
    let data = { ...get().data, lessons };
    data = withSync(data, currentUserId, "lesson.upsert", { lesson, app: catalogApp(data, currentUserId) });
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
  },

  bulkSetLessons(incoming) {
    const map = new Map(get().data.lessons.map((l) => [l.id, l]));
    for (const l of incoming) map.set(l.id, l);
    const data = { ...get().data, lessons: [...map.values()] };
    save(data);
    set({ data });
  },

  deleteLesson(lessonId) {
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    let data = { ...get().data, lessons: get().data.lessons.filter((lesson) => lesson.id !== lessonId) };
    data = withSync(data, currentUserId, "lesson.delete", { lessonId });
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
  },

  adminUpdateUser(userId, patch) {
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;
    let data = { ...get().data, users: get().data.users.map((user) => (user.id === userId ? { ...user, ...patch } : user)) };
    data = withSync(data, currentUserId, "admin.user.update", { userId, ...patch });
    save(data);
    set({ data });
    get().drainSync().catch(() => undefined);
  },

  async loginAsUser(userId) {
    const adminReturnKey = "slovakgo.admin-return";
    const current = get().currentUserId;
    if (!current || current === userId) return false;

    try {
      const detail = await apiClient.getAdminUser(userId);
      const users = get().data.users.filter((user) => user.id !== userId);
      const data = save({
        ...get().data,
        users: [...users, { ...detail.user, settings: { ...defaultSettings, ...detail.user.settings } }],
        progress: { ...get().data.progress, [userId]: detail.progress },
        userWords: { ...get().data.userWords, [userId]: detail.userWords },
      });

      localStorage.setItem(adminReturnKey, current);
      localStorage.setItem(sessionKey, userId);
      set({ data, currentUserId: userId });
      void get().refreshLessons();
      return true;
    } catch {
      return false;
    }
  },

  returnToAdmin() {
    const adminReturnKey = "slovakgo.admin-return";
    const adminId = localStorage.getItem(adminReturnKey);
    if (!adminId) return;
    localStorage.setItem(sessionKey, adminId);
    localStorage.removeItem(adminReturnKey);
    set({ currentUserId: adminId });
    void get().refreshLessons();
  },

  async drainSync() {
    if (isAdminPreview()) return;
    const currentUserId = get().currentUserId;
    if (!currentUserId) return;

    const snapshot = get().data;
    const result = await syncService.drain(snapshot, currentUserId);
    if (result === snapshot) return;

    const remainingIds = new Set(result.syncQueue.map((mutation) => mutation.id));
    const removedIds = new Set(
      snapshot.syncQueue
        .filter((mutation) => !remainingIds.has(mutation.id))
        .map((mutation) => mutation.id)
    );
    if (!removedIds.size) return;

    // A new mutation may have been enqueued while the network request was in
    // flight. Only remove mutations confirmed as drained from the latest store;
    // never replace the rest of AppData with the old snapshot.
    const latest = get().data;
    const data = save({
      ...latest,
      syncQueue: latest.syncQueue.filter((mutation) => !removedIds.has(mutation.id)),
    });
    const now = new Date().toISOString();
    // Routine saves sync within seconds and need no toast (it used to pop up on
    // every few taps). Only confirm when work that waited offline went through.
    const oldestDrained = Math.min(...snapshot.syncQueue
      .filter((mutation) => removedIds.has(mutation.id))
      .map((mutation) => Date.parse(mutation.createdAt) || Date.now()));
    const waitedOffline = Date.now() - oldestDrained > SYNC_TOAST_AFTER_MS;
    set({ data, lastSyncedAt: now, ...(waitedOffline ? { syncMessage: "synced" } : {}) });
    if (waitedOffline) setTimeout(() => set({ syncMessage: undefined }), 3000);
    if (!get().data.syncQueue.some(m => m.userId === currentUserId)) await get().refreshUser();
  },

  resetLocal() {
    const data = storageService.reset();
    localStorage.removeItem(sessionKey);
    set({ data, currentUserId: undefined });
  }
}));

export function selectCurrentUser(data: AppData, currentUserId?: string) {
  return data.users.find((user) => user.id === currentUserId);
}

export function selectIsPlus(data: AppData, currentUserId?: string): boolean {
  const user = selectCurrentUser(data, currentUserId);
  if (!user) return false;
  return accessService.hasFullAccess(user.subscriptionStatus);
}

export function roleHome(role: UserRole): string {
  if (role === "admin") return "/admin";
  if (role === "teacher") return "/teacher";
  return "/app/path";
}
