import { shiftLearningDay } from "../../shared/learningCalendar";
import { completedCount } from "../../shared/access";
import { APPS, adminApp, appOf, isAppId, type AppId } from "./apps";
import { forgetCatalog, isLean } from "./catalog";
import { accessibleLessons, assertLessonAccess, AccessDeniedError, requestLang } from "./access";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Arg } from "./core";
import { normalizeLessonPayload } from "./lessonValidation";
import {
  MAX_FREEZES, MAX_REFERRAL_PAYOUTS, REFERRAL_CROWNS, canWearFrame, chestReady, chestReward, dailyFor, isPerfectRun, itemPrice,
  lessonCrowns, liveStreak, practiceCrowns, streakMilestone, type DailyState,
} from "../../shared/economy";
import { settleLeague, type LeagueReward } from "./league";
import {
  XP_PER_PRACTICE,
  exec, queryOne, nowIso, todayKey, currentWeekId, safeJson, getDb, ensureCol,
  requireUid, respond, fail, rowToUser, ensureProgress,
  getUserWords, checkRole, getLessonIndex, userApp
} from "./core";

export async function handleSyncPull(req: VercelRequest, res: VercelResponse): Promise<void> {
  const uid = await requireUid(req, res);
  if (!uid) return;

  let row = await queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [uid]);
  if (!row) return fail(res, "Користувача не знайдено", 404);

  if (String(row.sub_status) === "trial" && row.trial_ends) {
    if (Date.now() > new Date(String(row.trial_ends)).getTime()) {
      await exec("UPDATE users SET sub_status = 'expired', updated_at = ? WHERE id = ?", [nowIso(), uid]);
      row = await queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [uid]);
      if (!row) return fail(res, "Користувача не знайдено", 404);
    }
  }
  if (String(row.sub_status) === "plus" && row.sub_expires_at) {
    if (Date.now() > new Date(String(row.sub_expires_at)).getTime()) {
      await exec("UPDATE users SET sub_status = 'expired', updated_at = ? WHERE id = ?", [nowIso(), uid]);
      row = await queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [uid]);
      if (!row) return fail(res, "Користувача не знайдено", 404);
    }
  }

  await ensureEconomyColumns();
  await settleLeague();
  const prog  = await seedCrowns(uid, await ensureProgress(uid));
  const words = await getUserWords(uid);
  const url = new URL(req.url ?? "/sync/pull", "http://localhost");
  const includeLessonsParam = typeof req.query.includeLessons === "string" ? req.query.includeLessons : url.searchParams.get("includeLessons");
  const includeLessons = includeLessonsParam !== "0";
  const lessonVersion = `${await getLessonVersion(String(row.role), appOf(row.app))}:${String(rowToUser(row).subscriptionStatus)}:${row.level}:${row.ob_done}:${String(prog.completed_j)}`;
  const lessons = includeLessons ? await accessibleLessons(uid) : undefined;

  respond(res, {
    ok: true,
    user: rowToUser(row),
    progress: {
      userId:            uid,
      currentLevel:      String(row.level),
      freePreviewLevel: row.free_preview_level ?? row.level,
      completedLessons:  safeJson(String(prog.completed_j ?? "[]"), []),
      xpTotal:           Number(prog.xp_total),
      xpWeekly:          Number(prog.xp_weekly),
      weekId:            String(prog.week_id ?? ""),
      xpDailyHistory:    safeJson(String(prog.xp_daily_j ?? "{}"), {}),
      hearts:            Number(prog.hearts),
      maxHearts:         Number(prog.max_hearts),
      streakDays:        Number(prog.streak_days),
      lastPracticeDate:  prog.last_prac || null,
      streakFreezeCount: Number(prog.freeze_cnt),
      coins:             Number(prog.coins),
      ownedItems:        safeJson(String(prog.owned_j ?? "[]"), []),
      daily:             dailyFor(safeJson<Partial<DailyState> | null>(String(prog.daily_j ?? "null"), null), todayKey()),
      leagueRewards:     safeJson<LeagueReward[]>(String(prog.league_j ?? "[]"), []),
      mistakes:          safeJson(String(prog.mistakes_j ?? "[]"), []),
      achievements:      [],
      updatedAt:         String(prog.updated_at),
    },
    userWords: words,
    ...(lessons ? { lessons } : {}),
    lessonVersion,
    updatedAt: nowIso(),
  });
}

export async function handleLessonsPull(req: VercelRequest, res: VercelResponse): Promise<void> {
  const uid = await requireUid(req, res);
  if (!uid) return;

  const row = await queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [uid]);
  if (!row) return fail(res, "Користувача не знайдено", 404);

  const role = String(row.role);
  const prog = await ensureProgress(uid);
  const requested = role === "teacher" || role === "admin" ? adminApp(req, undefined, appOf(row.app)) : undefined;
  const app = requested ?? appOf(row.app);
  const lang = requestLang(req) ?? "uk";
  const version = `${await getLessonVersion(role, app)}:${String(rowToUser(row).subscriptionStatus)}:${row.level}:${row.ob_done}:${String(prog.completed_j)}${isLean(app) ? `:${lang}` : ""}`;
  const url = new URL(req.url ?? "/lessons", "http://localhost");
  const currentVersion = typeof req.query.version === "string" ? req.query.version : url.searchParams.get("version");

  if (currentVersion === version) {
    return respond(res, { ok: true, unchanged: true, version });
  }

  respond(res, { ok: true, unchanged: false, version, lessons: await accessibleLessons(uid, app, lang) });
}

async function getLessonVersion(role: string, app: AppId): Promise<string> {
  const privileged = role === "teacher" || role === "admin";
  const where = privileged ? "" : " AND published = 1";
  const row = await queryOne(`SELECT COUNT(*) AS count, MAX(updated_at) AS updated_at FROM lessons WHERE app = ?${where}`, [app]);
  // Clients read the scope and count from the front, so the app goes last (and stays out of
  // the Slovak version: installed apps keep their cached catalog).
  return `${privileged ? "all" : "published"}:${Number(row?.count ?? 0)}:${String(row?.updated_at ?? "empty")}${app === "sk" ? "" : `:${app}`}`;
}

class ConcurrentMutationError extends Error { name = "ConcurrentMutationError"; }

class StaleMutationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleMutationError";
  }
}

export async function handleSyncPush(req: VercelRequest, res: VercelResponse, body: Record<string, unknown>): Promise<void> {
  const uid  = await requireUid(req, res);
  if (!uid) return;
  const muts = Array.isArray(body.mutations) ? body.mutations as Record<string, unknown>[] : [];
  if (muts.length > 100) return fail(res, "Забагато мутацій", 413);
  const supported = new Set(["profile.update", "lesson.complete", "exercise.wrong", "word.update", "practice.complete", "hearts.restore", "shop.buy", "chest.claim", "lesson.upsert", "lesson.delete", "admin.user.update"]);
  if (muts.some(mut => !supported.has(String(mut.type ?? "")))) return fail(res, "Непідтримувана мутація", 422);
  if (muts.some(mut => mut.userId !== undefined && String(mut.userId) !== uid)) {
    return fail(res, "Мутація належить іншому користувачу", 403);
  }
  let applied = 0;
  let skipped = 0;

  for (const mut of muts) {
    if (!mut.id) continue;
    const mutId = String(mut.id).slice(0, 200);
    const logId = `${uid}:${mutId}`;
    const claim = await getDb().execute({
      sql: "INSERT OR IGNORE INTO sync_log (mutation_id, user_id, type, processed_at) VALUES (?, ?, ?, ?)",
      args: [logId, uid, String(mut.type ?? "").slice(0, 100), nowIso()],
    });
    if (claim.rowsAffected === 0) continue;
    try {
      await processMutation(uid, mut);
      applied++;
    } catch (err) {
      if (err instanceof StaleMutationError || err instanceof AccessDeniedError) {
        // The client may have queued a lesson completion while offline and the
        // lesson may have been unpublished/deleted before the queue drains.
        // Keep the mutation claimed so it is idempotently discarded and allow
        // the rest of the batch to continue instead of poisoning the queue.
        skipped++;
        continue;
      }
      await exec("DELETE FROM sync_log WHERE mutation_id = ? AND user_id = ?", [logId, uid]);
      throw err;
    }
  }
  
  if ((applied > 0 || skipped > 0) && Math.random() < 0.05) {
    const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    exec("DELETE FROM sync_log WHERE processed_at < ?", [cutoff]).catch(() => undefined);
  }

  respond(res, { ok: true, applied, skipped });
}

async function processMutation(uid: string, mut: Record<string, unknown>): Promise<void> {
  const type = String(mut.type ?? "");
  const p    = (typeof mut.payload === "object" && mut.payload) ? mut.payload as Record<string, unknown> : {};

  switch (type) {
    case "profile.update":    await mutProfileUpdate(uid, p); break;
    case "lesson.complete":   await mutLessonComplete(uid, p); break;
    case "exercise.wrong":    await mutExerciseWrong(uid, p); break;
    case "word.update":       await mutWordUpdate(uid, p); break;
    case "practice.complete": await mutPracticeComplete(uid, p); break;
    case "hearts.restore":    await mutRestoreHearts(uid); break;
    case "shop.buy":          await mutShopBuy(uid, p); break;
    case "chest.claim":       await mutChestClaim(uid); break;
    case "lesson.upsert":
      if (!(await checkRole(uid, "teacher", "admin"))) throw new Error("Insufficient role");
      await mutLessonUpsert(uid, p);
      break;
    case "lesson.delete":
      if (!(await checkRole(uid, "teacher", "admin"))) throw new Error("Insufficient role");
      if (p.lessonId) await exec("DELETE FROM lessons WHERE id = ?", [String(p.lessonId)]);
      forgetCatalog();
      break;
    case "admin.user.update":
      if (!(await checkRole(uid, "admin"))) throw new Error("Insufficient role");
      await mutAdminUserUpdate(p);
      break;
    default: throw new Error(`Unsupported sync mutation: ${type}`);
  }
}

const REVIEW_INTERVAL_DAYS = [1, 3, 7, 14, 30] as const;

function nextReviewDate(correctCount: number, afterMistake: boolean): string {
  const days = afterMistake
    ? REVIEW_INTERVAL_DAYS[0]
    : REVIEW_INTERVAL_DAYS[Math.min(correctCount, REVIEW_INTERVAL_DAYS.length - 1)];
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

async function touchServerWord(uid: string, wordId: string, correct: boolean): Promise<void> {
  if (!wordId) return;
  await ensureCol("user_words", "next_review", "TEXT");
  const existing = await queryOne(
    "SELECT status, mistakes, corrects, favorite FROM user_words WHERE user_id = ? AND word_id = ? LIMIT 1",
    [uid, wordId]
  );
  const previousCorrect = Number(existing?.corrects ?? 0);
  const previousMistakes = Number(existing?.mistakes ?? 0);
  const nextCorrect = correct ? previousCorrect + 1 : Math.max(0, previousCorrect - 1);
  const nextMistakes = Math.max(0, previousMistakes + (correct ? -1 : 1));
  const status = correct && nextCorrect >= 5 ? "mastered" : "practicing";
  const now = nowIso();
  const nextReview = nextReviewDate(nextCorrect, !correct);

  await exec(
    `INSERT INTO user_words (user_id, word_id, status, mistakes, corrects, favorite, last_seen, next_review)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, word_id) DO UPDATE SET
       status = excluded.status,
       mistakes = excluded.mistakes,
       corrects = excluded.corrects,
       last_seen = excluded.last_seen,
       next_review = excluded.next_review`,
    [uid, wordId, status, nextMistakes, nextCorrect, Number(existing?.favorite ?? 0), now, nextReview]
  );
}

let economyColumns: Promise<void> | null = null;
/** Columns for crowns purchases and the worn avatar frame (memoized per instance). */
export function ensureEconomyColumns(): Promise<void> {
  economyColumns ??= (async () => {
    await ensureCol("progress", "owned_j", "TEXT NOT NULL DEFAULT '[]'");
    await ensureCol("progress", "crowns_seeded", "INTEGER NOT NULL DEFAULT 0");
    await ensureCol("users", "frame", "TEXT");
    await ensureCol("progress", "daily_j", "TEXT");
    await ensureCol("progress", "league_j", "TEXT NOT NULL DEFAULT '[]'");
    await ensureCol("users", "referral_crowns", "INTEGER NOT NULL DEFAULT 0");
  })().catch((err) => { economyColumns = null; throw err; });
  return economyColumns;
}

/**
 * Crowns launched after people had already learned: credit each finished lesson
 * once, so nobody starts the shop at zero after weeks of work.
 */
async function seedCrowns(uid: string, prog: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (Number(prog.crowns_seeded ?? 0)) return prog;
  const finished = safeJson<string[]>(String(prog.completed_j ?? "[]"), []).length;
  const grant = finished * 10;
  const saved = await getDb().execute({
    sql: "UPDATE progress SET coins = coins + ?, crowns_seeded = 1 WHERE user_id = ? AND crowns_seeded = 0",
    args: [grant, uid],
  });
  return saved.rowsAffected ? { ...prog, coins: Number(prog.coins ?? 0) + grant, crowns_seeded: 1 } : prog;
}

async function mutShopBuy(uid: string, p: Record<string, unknown>): Promise<void> {
  await ensureEconomyColumns();
  const item = String(p.item ?? "");
  const prog = await seedCrowns(uid, await ensureProgress(uid));
  const price = itemPrice(item, liveStreak(Number(prog.streak_days), String(prog.last_prac ?? ""), todayKey()));
  if (price === null) throw new StaleMutationError("Unknown shop item");
  const owned = safeJson<string[]>(String(prog.owned_j ?? "[]"), []);
  if (item === "freeze" && Number(prog.freeze_cnt) >= MAX_FREEZES) throw new StaleMutationError("Freeze limit reached");
  if (item !== "freeze" && owned.includes(item.slice("frame:".length))) throw new StaleMutationError("Already owned");
  // A purchase the balance cannot cover (e.g. a stale offline tap) is dropped, not retried.
  const nextOwned = item === "freeze" ? owned : [...owned, item.slice("frame:".length)];
  const saved = await getDb().execute({
    sql: `UPDATE progress SET coins = coins - ?, freeze_cnt = freeze_cnt + ?, owned_j = ?, updated_at = ?
          WHERE user_id = ? AND coins >= ? AND owned_j = ?`,
    args: [price, item === "freeze" ? 1 : 0, JSON.stringify(nextOwned), nowIso(), uid, price, String(prog.owned_j ?? "[]")],
  });
  if (!saved.rowsAffected) throw new StaleMutationError("Not enough crowns");
}

async function mutChestClaim(uid: string): Promise<void> {
  await ensureEconomyColumns();
  const prog = await ensureProgress(uid);
  const today = todayKey();
  const daily = dailyFor(safeJson<Partial<DailyState> | null>(String(prog.daily_j ?? "null"), null), today);
  const xpToday = Number(safeJson<Record<string, number>>(String(prog.xp_daily_j ?? "{}"), {})[today] ?? 0);
  if (!chestReady(daily, xpToday)) throw new StaleMutationError("Chest is not ready");
  const saved = await getDb().execute({
    sql: "UPDATE progress SET coins = coins + ?, daily_j = ?, updated_at = ? WHERE user_id = ? AND COALESCE(daily_j, '') = ?",
    args: [chestReward(uid, today), JSON.stringify({ ...daily, claimed: true }), nowIso(), uid, String(prog.daily_j ?? "")],
  });
  if (!saved.rowsAffected) throw new ConcurrentMutationError("Concurrent chest claim; retry sync");
}

/**
 * Rewards that ride on any learning session: the streak milestone crossed today
 * (30 days also unlocks the Comet frame) and today's chest counters.
 */
function sessionExtras(prog: Record<string, unknown>, before: number, after: number, kind: "lesson" | "practice", today: string) {
  const milestone = streakMilestone(before, after);
  const owned = safeJson<string[]>(String(prog.owned_j ?? "[]"), []);
  if (milestone?.days === 30 && !owned.includes("comet")) owned.push("comet");
  const daily = dailyFor(safeJson<Partial<DailyState> | null>(String(prog.daily_j ?? "null"), null), today);
  if (kind === "lesson") daily.lessons += 1; else daily.practices += 1;
  return { crowns: milestone?.crowns ?? 0, owned: JSON.stringify(owned), daily: JSON.stringify(daily) };
}

/** The inviter earns crowns once, when an invited friend finishes a first lesson. */
async function payReferralCrowns(userRow: Record<string, unknown>): Promise<void> {
  const referrerId = String(userRow.referred_by ?? "");
  if (!referrerId || Number(userRow.referral_crowns ?? 0)) return;
  // Capped, so throwaway sign-ups cannot become a crowns farm.
  const paid = await queryOne("SELECT COUNT(*) AS n FROM users WHERE referred_by = ? AND referral_crowns = 1", [referrerId]);
  if (Number(paid?.n ?? 0) >= MAX_REFERRAL_PAYOUTS) return;
  const claim = await getDb().execute({
    sql: "UPDATE users SET referral_crowns = 1 WHERE id = ? AND referral_crowns = 0",
    args: [String(userRow.id)],
  });
  if (!claim.rowsAffected) return;
  await exec("UPDATE progress SET coins = coins + ?, updated_at = ? WHERE user_id = ?", [REFERRAL_CROWNS, nowIso(), referrerId]);
}

async function mutRestoreHearts(uid: string): Promise<void> {
  await ensureCol("progress", "hearts_restored_at", "TEXT");
  const now = nowIso();
  // The learner-facing "try again" promises a full refill. A once-per-day server
  // limit made the client refill local-only: the next sync pull overwrote it with
  // 0 hearts and re-locked the lesson, so beginners could not finish lessons.
  await exec(
    `UPDATE progress SET hearts = max_hearts, hearts_restored_at = ?, updated_at = ?
     WHERE user_id = ?`,
    [now, now, uid]
  );
}

const AVATAR_PHOTO_MAX = 64 * 1024;
export function isAvatarPhoto(value: string): boolean {
  return value.length <= AVATAR_PHOTO_MAX && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

async function mutProfileUpdate(uid: string, p: Record<string, unknown>): Promise<void> {
  await ensureCol("users", "free_preview_level", "TEXT");
  await exec("UPDATE users SET free_preview_level=level WHERE id=? AND ob_done=1 AND free_preview_level IS NULL", [uid]);
  const sets: string[] = []; const vals: Arg[] = [];
  if ("name" in p)           { sets.push("name_text = ?");  vals.push(String(p.name ?? "").trim().slice(0, 100)); }
  if ("goal" in p)           { sets.push("goal = ?");       vals.push(p.goal ? String(p.goal).trim().slice(0, 200) : null); }
  if ("level" in p)          { sets.push("level = ?");      vals.push(String(p.level)); }
  if ("avatar" in p) {
    const raw = String(p.avatar ?? "");
    // A photo is the client's 128x128 JPEG crop (~5–15 KB); anything else is initials/emoji.
    if (isAvatarPhoto(raw)) { sets.push("avatar = ?"); vals.push(raw); }
    else {
      const av = raw.slice(0, 100);
      if (!av || !/https?:|data:|javascript:/i.test(av)) { sets.push("avatar = ?"); vals.push(av || null); }
    }
  }
  if ("country" in p)        { sets.push("country = ?");    vals.push(String(p.country)); }
  if ("frame" in p) {
    await ensureEconomyColumns();
    const frame = p.frame ? String(p.frame) : null;
    const prog = await ensureProgress(uid);
    const userRow = await queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [uid]);
    const status = userRow ? String(rowToUser(userRow).subscriptionStatus ?? "") : "";
    if (!frame || canWearFrame(frame, safeJson<string[]>(String(prog.owned_j ?? "[]"), []), status)) {
      sets.push("frame = ?"); vals.push(frame);
    }
  }
  if ("onboardingDone" in p) {
    sets.push("ob_done = ?"); vals.push(p.onboardingDone ? 1 : 0);
    if (p.onboardingDone) {
      await ensureCol("users", "free_preview_level", "TEXT");
      sets.push("free_preview_level = COALESCE(free_preview_level, ?)");
      const user = await queryOne("SELECT level FROM users WHERE id = ?", [uid]);
      vals.push(String(p.level ?? user?.level ?? "A0"));
    }
  }
  if ("settings" in p)       { sets.push("settings_j = ?"); vals.push(JSON.stringify(p.settings)); }
  if (!sets.length) return;
  sets.push("updated_at = ?"); vals.push(nowIso()); vals.push(uid);
  await exec(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`, vals);
}

async function mutLessonComplete(uid: string, p: Record<string, unknown>): Promise<void> {
  const lessonId = String(p.lessonId ?? "");
  const lessonRow = lessonId ? await queryOne("SELECT data_json, app FROM lessons WHERE id = ? AND published = 1 LIMIT 1", [lessonId]) : null;
  if (!lessonRow) throw new StaleMutationError("Unknown or unpublished lesson");
  const app = await userApp(uid);
  if (appOf(lessonRow.app) !== app) throw new StaleMutationError("Lesson belongs to another app");

  await assertLessonAccess(uid, lessonId);
  const lesson = safeJson<Record<string, unknown>>(String(lessonRow.data_json), {});
  const exerciseCount = Array.isArray(lesson.exercises) ? lesson.exercises.length : 0;
  const finalSituation = (typeof lesson.finalSituation === "object" && lesson.finalSituation)
    ? lesson.finalSituation as Record<string, unknown>
    : null;
  const finalStepCount = finalSituation?.type === "interactive_scenario" && Array.isArray(finalSituation.steps)
    ? finalSituation.steps.length
    : 0;
  const expectedAnswerCount = exerciseCount + finalStepCount;
  const submittedAnswers = Array.isArray(p.answers) ? p.answers as Record<string, unknown>[] : [];
  if (submittedAnswers.length > (expectedAnswerCount || 100)) {
    throw new Error("Too many lesson answers");
  }

  await ensureEconomyColumns();
  await settleLeague();
  const prog = await ensureProgress(uid);
  const userRow = await queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [uid]);
  if (!userRow) throw new Error("Unknown user");

  const completed: string[] = safeJson(String(prog.completed_j ?? "[]"), []);
  const firstEver = completed.length === 0;
  const alreadyCompleted = completed.includes(lessonId);
  const reward = Math.max(0, Number(lesson.xpReward ?? 10) || 10);
  const baseXp = alreadyCompleted ? Math.max(3, Math.round(reward * 0.25)) : reward;
  const status = String(rowToUser(userRow).subscriptionStatus ?? "");
  if (status === "free" && !alreadyCompleted && String(userRow.role) === "student"
    && completedCount(completed, await getLessonIndex("student", app)) >= APPS[app].freeLessons) throw new AccessDeniedError("Безкоштовні уроки завершено");
  const xpEarned = status === "plus" || status === "trial" || status === "past_due" ? Math.round(baseXp * 1.5) : baseXp;

  const today = todayKey();
  const weekId = currentWeekId();
  const xpW = String(prog.week_id) === weekId ? Number(prog.xp_weekly) : 0;
  const lastP = String(prog.last_prac ?? "").slice(0, 10);
  let streak = Number(prog.streak_days);
  let freeze = Number(prog.freeze_cnt);

  if (lastP !== today) {
    if (!lastP) {
      streak = 1;
    } else {
      const yest = shiftLearningDay(today, -1);
      if (lastP === yest) streak += 1;
      else if (freeze > 0) freeze -= 1;
      else streak = 1;
    }
  }

  const xpDaily: Record<string, number> = safeJson(String(prog.xp_daily_j ?? "{}"), {});
  xpDaily[today] = (xpDaily[today] ?? 0) + xpEarned;
  if (!alreadyCompleted) completed.push(lessonId);
  const extras = sessionExtras(prog, Number(prog.streak_days), streak, "lesson", today);
  const crowns = lessonCrowns({ firstTime: !alreadyCompleted, perfect: isPerfectRun(submittedAnswers), newDay: lastP !== today, status }) + extras.crowns;

  const saved = await getDb().execute({
    sql: `UPDATE progress SET xp_total = xp_total + ?, xp_weekly = ?, xp_daily_j = ?, week_id = ?,
       streak_days = ?, last_prac = ?, freeze_cnt = ?, completed_j = ?, coins = coins + ?, owned_j = ?, daily_j = ?, updated_at = ?
       WHERE user_id = ? AND completed_j = ?`,
    args: [xpEarned, xpW + xpEarned, JSON.stringify(xpDaily), weekId, streak, today, freeze, JSON.stringify(completed), crowns,
      extras.owned, extras.daily, nowIso(), uid, String(prog.completed_j ?? "[]")]
  });
  if (!saved.rowsAffected) throw new ConcurrentMutationError("Concurrent completion; retry sync");
  if (firstEver) await payReferralCrowns(userRow);

  const words = Array.isArray(lesson.words) ? lesson.words as Record<string, unknown>[] : [];
  for (const word of words) {
    if (word?.id) await touchServerWord(uid, String(word.id), true);
  }
}
async function mutExerciseWrong(uid: string, p: Record<string, unknown>): Promise<void> {
  if (p.lessonId) await assertLessonAccess(uid, String(p.lessonId));
  const prog     = await ensureProgress(uid);
  const mistakes: unknown[] = safeJson(String(prog.mistakes_j ?? "[]"), []);
  mistakes.push({ lessonId: String(p.lessonId ?? ""), exerciseId: String(p.exerciseId ?? ""), userAnswer: String(p.answer ?? ""), timestamp: nowIso() });
  if (mistakes.length > 200) mistakes.splice(0, mistakes.length - 200);
  await exec("UPDATE progress SET hearts = MAX(0, hearts - 1), mistakes_j = ?, updated_at = ? WHERE user_id = ?",
    [JSON.stringify(mistakes), nowIso(), uid]);
}

async function mutWordUpdate(uid: string, p: Record<string, unknown>): Promise<void> {
  const wordId = String(p.wordId ?? ""); if (!wordId) return;
  const fav    = "favorite" in p ? (p.favorite ? 1 : 0) : null;
  await exec(
    `INSERT INTO user_words (user_id, word_id, favorite, last_seen) VALUES (?, ?, COALESCE(?, 0), ?)
     ON CONFLICT(user_id, word_id) DO UPDATE SET favorite = COALESCE(excluded.favorite, favorite), last_seen = excluded.last_seen`,
    [uid, wordId, fav, nowIso()]
  );
  if ("status" in p) await exec("UPDATE user_words SET status = ? WHERE user_id = ? AND word_id = ?", [String(p.status), uid, wordId]);
}

async function mutPracticeComplete(uid: string, p: Record<string, unknown>): Promise<void> {
  const results = Array.isArray(p.results) ? p.results as Record<string, unknown>[] : [];
  // An empty or malformed session earns neither XP nor hearts.
  if (results.length === 0 || results.some(r => !r || typeof r.correct !== "boolean" || typeof r.wordId !== "string")) return;
  await ensureEconomyColumns();
  await settleLeague();
  const prog = await ensureProgress(uid);
  const userRow = await queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [uid]);
  if (!userRow) throw new Error("Unknown user");

  await ensureCol("progress", "practice_awarded_at", "TEXT");
  const status = String(rowToUser(userRow).subscriptionStatus ?? "");
  const xpEarned = status === "plus" || status === "trial" || status === "past_due"
    ? Math.round(XP_PER_PRACTICE * 1.5)
    : XP_PER_PRACTICE;

  const today = todayKey();
  const weekId = currentWeekId();
  const xpW = String(prog.week_id) === weekId ? Number(prog.xp_weekly) : 0;
  const lastP = String(prog.last_prac ?? "").slice(0, 10);
  let streak = Number(prog.streak_days);
  let freeze = Number(prog.freeze_cnt);

  if (lastP !== today) {
    if (!lastP) {
      streak = 1;
    } else {
      const yest = shiftLearningDay(today, -1);
      if (lastP === yest) streak += 1;
      else if (freeze > 0) freeze -= 1;
      else streak = 1;
    }
  }

  const xpDaily: Record<string, number> = safeJson(String(prog.xp_daily_j ?? "{}"), {});
  xpDaily[today] = (xpDaily[today] ?? 0) + xpEarned;

  const extras = sessionExtras(prog, Number(prog.streak_days), streak, "practice", today);
  const crowns = practiceCrowns({ newDay: lastP !== today, status }) + extras.crowns;
  await exec(
    `UPDATE progress SET xp_total = xp_total + ?, xp_weekly = ?, xp_daily_j = ?, week_id = ?,
       streak_days = ?, last_prac = ?, freeze_cnt = ?, hearts = MIN(max_hearts, hearts + 1),
       coins = coins + ?, owned_j = ?, daily_j = ?, practice_awarded_at = ?, updated_at = ? WHERE user_id = ?`,
    [xpEarned, xpW + xpEarned, JSON.stringify(xpDaily), weekId, streak, today, freeze, crowns, extras.owned, extras.daily, nowIso(), nowIso(), uid]
  );

  for (const r of results) {
    if (!r.wordId) continue;
    await touchServerWord(uid, String(r.wordId), Boolean(r.correct));
  }
}
// Fields an editor may change on a catalog shell without having the content.
const LESSON_META_FIELDS = ["isPublished", "title", "topic", "level", "order", "description", "xpReward", "estimatedMinutes", "updatedAt"];

async function mutLessonUpsert(uid: string, p: Record<string, unknown>): Promise<void> {
  const rawLesson = ((typeof p.lesson === "object" && p.lesson) ? p.lesson : p) as Record<string, unknown>;
  const existingRow = rawLesson?.id ? await queryOne("SELECT data_json, app FROM lessons WHERE id = ? LIMIT 1", [String(rawLesson.id)]) : null;
  const existing = existingRow ? safeJson<Record<string, unknown>>(String(existingRow.data_json), {}) : null;
  const incomingEmpty = !(Array.isArray(rawLesson?.exercises) && rawLesson.exercises.length) && !(Array.isArray(rawLesson?.theoryScreens) && rawLesson.theoryScreens.length);
  const existingHasContent = Boolean(existing && Array.isArray(existing.exercises) && existing.exercises.length);
  // A catalog shell (content loaded on demand) must never overwrite the stored
  // lesson content: only its metadata (e.g. publish toggle) is applied.
  const source = existing && (rawLesson?.contentDeferred === true || (incomingEmpty && existingHasContent))
    ? { ...existing, ...Object.fromEntries(LESSON_META_FIELDS.filter((k) => k in rawLesson).map((k) => [k, rawLesson[k]])) }
    : rawLesson;
  const lesson = normalizeLessonPayload(source);
  // An edit never moves a lesson to another app.
  const app = existingRow ? appOf(existingRow.app) : isAppId(p.app) ? p.app : await userApp(uid);
  await exec(
    `INSERT INTO lessons (id, data_json, published, created_by, updated_at, app) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, published = excluded.published, updated_at = excluded.updated_at`,
    [lesson.id, JSON.stringify(lesson), lesson.isPublished ? 1 : 0, uid, nowIso(), app]
  );
  forgetCatalog();
}

async function mutAdminUserUpdate(p: Record<string, unknown>): Promise<void> {
  const targetId = String(p.userId ?? ""); if (!targetId) return;
  const sets: string[] = []; const vals: Arg[] = [];
  if ("role" in p)               { sets.push("role = ?");       vals.push(String(p.role)); }
  if ("isBlocked" in p)          { sets.push("is_blocked = ?"); vals.push(p.isBlocked ? 1 : 0); }
  if ("subscriptionStatus" in p) { sets.push("sub_status = ?"); vals.push(String(p.subscriptionStatus)); }
  if ("level" in p)              { sets.push("level = ?");      vals.push(String(p.level)); }
  if (!sets.length) return;
  sets.push("updated_at = ?"); vals.push(nowIso()); vals.push(targetId);
  await exec(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`, vals);
}
