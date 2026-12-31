import { learningDay, learningWeek } from "../../shared/learningCalendar";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient, type Row, type InValue } from "@libsql/client";
import { SignJWT, jwtVerify } from "jose";
import { DEFAULT_APP, appOf, type AppId } from "../../shared/apps";
import { getCatalog, isLean } from "./catalog";

export const XP_PER_PRACTICE = 5;
export const LOGIN_MAX_ATTEMPTS = 10;
export const LOGIN_WINDOW_SEC = 900;
export const JWT_COOKIE = "sl_session";

/**
 * Default settings for a freshly created user.
 * `reminderTime` must have a value here: the reminder cron only picks up users
 * who have one, so leaving it empty means they never get a push at all.
 */
export const DEFAULT_REMINDER_TIME = "19:00";
export const defaultSettingsJson = () => JSON.stringify({
  language: "uk",
  notificationsEnabled: true,
  soundEnabled: true,
  hapticsEnabled: true,
  reminderTime: DEFAULT_REMINDER_TIME,
});

// ─── DB ───────────────────────────────────────────────────────────────────────
let _db: ReturnType<typeof createClient> | null = null;
export function getDb() {
  if (!_db) {
    if (!process.env.TURSO_DATABASE_URL && process.env.NODE_ENV === "production") {
      throw new Error("TURSO_DATABASE_URL is required in production");
    }
    _db = createClient({
      url:       process.env.TURSO_DATABASE_URL ?? "file:./private/slovakgo.sqlite",
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return _db;
}

export type Arg = InValue;

export async function query(sql: string, args: Arg[] = []): Promise<Row[]> {
  const r = await getDb().execute({ sql, args });
  return r.rows;
}
export async function queryOne(sql: string, args: Arg[] = []): Promise<Row | null> {
  return (await query(sql, args))[0] ?? null;
}
export async function exec(sql: string, args: Arg[] = []): Promise<void> {
  await getDb().execute({ sql, args });
}
export async function ensureCol(table: string, col: string, type: string): Promise<void> {
  try { await exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); } catch { /* already exists */ }
}

/**
 * Records a funnel event server-side. Used for the money end of the funnel
 * (trial_start / paid / churn), which arrives via Stripe webhooks and must not
 * depend on the learner having a browser tab open.
 */
export async function logEvent(userId: string | null, name: string, props: Record<string, unknown> = {}): Promise<void> {
  try {
    await exec(
      `CREATE TABLE IF NOT EXISTS events (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         user_id TEXT, name TEXT NOT NULL,
         props_j TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL)`
    );
    await exec(
      "INSERT INTO events (user_id, name, props_j, created_at, app) VALUES (?, ?, ?, ?, COALESCE((SELECT app FROM users WHERE id = ?), 'sk'))",
      [userId, name, JSON.stringify(props).slice(0, 1000), nowIso(), userId]
    );
  } catch (err) {
    console.error("[events] insert failed:", err);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
export const nowIso  = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
export const todayKey = learningDay;

export const currentWeekId = learningWeek;

export function parseCookies(h: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of h.split(";")) {
    const i = pair.indexOf("=");
    if (i < 1) continue;
    out[pair.slice(0, i).trim()] = decodeURIComponent(pair.slice(i + 1).trim());
  }
  return out;
}

export function clientIp(req: VercelRequest): string {
  const fwd = req.headers["x-forwarded-for"];
  return typeof fwd === "string" ? fwd.split(",")[0].trim() : "0.0.0.0";
}

export function safeJson<T>(s: string, fallback: T): T {
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

// ─── JWT / Cookie ─────────────────────────────────────────────────────────────
const jwtKey = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret && process.env.NODE_ENV === "production") throw new Error("JWT_SECRET is required in production");
  return new TextEncoder().encode(secret ?? "dev-secret-CHANGE-ME");
};
const isProd  = process.env.NODE_ENV === "production";

export async function signToken(uid: string): Promise<string> {
  return new SignJWT({ uid }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("30d").sign(jwtKey());
}
export async function verifyToken(token: string): Promise<string | null> {
  try { const { payload } = await jwtVerify(token, jwtKey()); return (payload.uid as string) ?? null; }
  catch { return null; }
}
/**
 * SlovakGO keeps the cookie name it always had. The other apps get their own, so their
 * browser test versions (/test/cs/) do not sign anyone out of SlovakGO or the admin panel.
 */
function sessionCookie(req: VercelRequest): string {
  const app = appOf(req.headers["x-app"]);
  return app === DEFAULT_APP ? JWT_COOKIE : `${JWT_COOKIE}_${app}`;
}
export function setCookie(req: VercelRequest, res: VercelResponse, token: string): void {
  const exp = new Date(Date.now() + 30 * 86400 * 1000).toUTCString();
  appendCookie(res, `${sessionCookie(req)}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}; Expires=${exp}${isProd ? "; Secure" : ""}`);
}
export function clearCookie(req: VercelRequest, res: VercelResponse): void {
  appendCookie(res, `${sessionCookie(req)}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}
function appendCookie(res: VercelResponse, cookie: string): void {
  const current = res.getHeader("Set-Cookie");
  const values = current === undefined ? [] : Array.isArray(current) ? current.map(String) : [String(current)];
  res.setHeader("Set-Cookie", [...values, cookie]);
}

// ─── response ─────────────────────────────────────────────────────────────────
export function respond(res: VercelResponse, data: unknown, status = 200): void {
  res.status(status).json(data);
}
export function fail(res: VercelResponse, msg: string, status = 400): void {
  res.status(status).json({ ok: false, error: msg });
}

// ─── Auth helpers ─────────────────────────────────────────────────────────────
export async function getUid(req: VercelRequest): Promise<string | null> {
  const token = parseCookies(req.headers.cookie ?? "")[sessionCookie(req)];
  return token ? verifyToken(token) : null;
}
export async function requireUid(req: VercelRequest, res: VercelResponse): Promise<string | null> {
  const uid = await getUid(req);
  if (!uid) { fail(res, "Необхідна авторизація", 401); return null; }
  const user = await queryOne("SELECT is_blocked, app FROM users WHERE id = ? LIMIT 1", [uid]);
  // A session only works in the app its account belongs to.
  const app = req.headers["x-app"];
  if (!user || Boolean(user.is_blocked) || (app && app !== appOf(user.app))) {
    clearCookie(req, res);
    fail(res, "Сесію завершено", 401);
    return null;
  }
  return uid;
}
/** The app an account belongs to. */
export async function userApp(uid: string): Promise<AppId> {
  return appOf((await queryOne("SELECT app FROM users WHERE id = ? LIMIT 1", [uid]))?.app);
}
export async function checkRole(uid: string, ...roles: string[]): Promise<boolean> {
  const row = await queryOne("SELECT role FROM users WHERE id = ? LIMIT 1", [uid]);
  return !!row && roles.includes(String(row.role));
}

// ─── DB models ────────────────────────────────────────────────────────────────
export async function ensureProgress(uid: string): Promise<Row> {
  let row = await queryOne("SELECT * FROM progress WHERE user_id = ? LIMIT 1", [uid]);
  if (!row) {
    await exec("INSERT OR IGNORE INTO progress (user_id, updated_at) VALUES (?, ?)", [uid, nowIso()]);
    row = await queryOne("SELECT * FROM progress WHERE user_id = ? LIMIT 1", [uid]);
  }
  return row!;
}

/**
 * Referral bonus days live in their own column so they never fight the Stripe
 * webhook, which overwrites sub_status/sub_expires_at on every invoice. While the
 * bonus is running the user is reported as "plus" to the app; the stored
 * sub_status stays truthful for the admin panel.
 */
function effectiveSubStatus(r: Row): string {
  let stored = String(r.sub_status);
  if (stored === "trial" && !(Date.parse(String(r.trial_ends)) > Date.now())) stored = "expired";
  if (stored === "plus" && r.sub_expires_at && !(Date.parse(String(r.sub_expires_at)) > Date.now())) stored = "expired";
  if (stored === "plus" || stored === "trial" || stored === "past_due") return stored;
  const apple = appleAccess(r);
  if (apple) return apple.status;
  const bonusUntil = String(r.bonus_until ?? "");
  return bonusUntil && Date.parse(bonusUntil) > Date.now() ? "plus" : stored;
}

/**
 * SQL twin of effectiveSubStatus() for admin lists, filters and counts, which
 * cannot call JS per row. Needs the columns added by ensureSubscriptionColumns().
 */
export function effectiveSubSql(u = "u"): string {
  const live = (col: string) => `julianday(${u}.${col}) > julianday('now')`;
  return `(CASE
    WHEN ${u}.sub_status = 'trial' AND ${live("trial_ends")} THEN 'trial'
    WHEN ${u}.sub_status = 'plus' AND (COALESCE(${u}.sub_expires_at, '') = '' OR ${live("sub_expires_at")}) THEN 'plus'
    WHEN ${u}.sub_status = 'past_due' THEN 'past_due'
    WHEN ${u}.apple_status IN ('plus', 'trial') AND ${live("apple_expires_at")} THEN ${u}.apple_status
    WHEN ${live("bonus_until")} THEN 'plus'
    WHEN ${u}.sub_status IN ('plus', 'trial') THEN 'expired'
    ELSE ${u}.sub_status END)`;
}

/** SQL for "this row's access comes from the App Store right now"; mirrors appleAccess(). */
export function appleActiveSql(u = "u"): string {
  return `(${u}.apple_status IN ('plus', 'trial') AND julianday(${u}.apple_expires_at) > julianday('now'))`;
}

/** Lazily added users columns that effectiveSubSql() reads. */
let subscriptionColumns: Promise<void> | null = null;
export function ensureSubscriptionColumns(): Promise<void> {
  subscriptionColumns ??= (async () => {
    for (const col of ["trial_ends", "sub_expires_at", "stripe_sub_id", "bonus_until", "apple_account_token", "apple_status", "apple_expires_at"]) {
      await ensureCol("users", col, "TEXT");
    }
  })().catch((err) => { subscriptionColumns = null; throw err; });
  return subscriptionColumns;
}

/** App Store access lives in its own columns so Stripe webhooks never overwrite it. */
function appleAccess(r: Row): { status: string; expiresAt: string } | null {
  const status = String(r.apple_status ?? "");
  const expiresAt = String(r.apple_expires_at ?? "");
  return (status === "plus" || status === "trial") && Date.parse(expiresAt) > Date.now() ? { status, expiresAt } : null;
}

export function rowToUser(r: Row): Record<string, unknown> {
  const apple = appleAccess(r);
  return {
    id:                 String(r.id),
    email:              String(r.email),
    name:               String(r.name_text),
    role:               String(r.role),
    app:                appOf(r.app),
    level:              String(r.level),
    goal:               r.goal ?? null,
    avatar:             r.avatar ?? null,
    frame:              r.frame ?? null,
    country:            r.country ?? null,
    subscriptionStatus: effectiveSubStatus(r),
    bonusUntil:         r.bonus_until ?? null,
    trialEndsAt:        r.trial_ends ?? (apple?.status === "trial" ? apple.expiresAt : null),
    subExpiresAt:       r.sub_expires_at ?? (apple?.status === "plus" ? apple.expiresAt : null),
    billingProvider:    apple ? "app_store" : r.stripe_sub_id ? "stripe" : null,
    onboardingDone:     Boolean(r.ob_done),
    settings:           safeJson(String(r.settings_j ?? "{}"), {}),
    hasUsedTrial:       Boolean(r.trial_used) || Boolean(r.stripe_customer_id),
    authProvider:       String(r.pw_hash ?? "") ? "password" : r.apple_sub ? "apple" : r.google_sub ? "google" : "password",
    createdAt:          String(r.created_at),
    lastActiveAt:       r.last_active_at ?? null,
    updatedAt:          String(r.updated_at),
  };
}

export async function getUserWords(uid: string): Promise<unknown[]> {
  const rows = await query("SELECT * FROM user_words WHERE user_id = ?", [uid]);
  return rows.map(r => ({
    userId: uid, wordId: String(r.word_id), status: String(r.status),
    mistakeCount: Number(r.mistakes), correctCount: Number(r.corrects),
    favorite: Boolean(r.favorite), lastSeenAt: r.last_seen ?? null,
    nextReviewAt: r.next_review ?? undefined,
  }));
}

/**
 * Minimal lesson index for access checks: id, level, order, published. Reading
 * the full lesson JSON (~19 KB each, 1000+ lessons) on every completion would
 * pull tens of megabytes from the database per request.
 */
export async function getLessonIndex(role: string, app: AppId): Promise<{ id: string; level: string; order: number; isPublished: boolean }[]> {
  if (isLean(app)) {
    const privileged = role === "teacher" || role === "admin";
    return (await getCatalog(app)).filter(l => privileged || l.isPublished).map(({ id, level, order, isPublished }) => ({ id, level, order: Number(order ?? 0), isPublished }));
  }
  const sql = (role === "teacher" || role === "admin")
    ? "SELECT id, json_extract(data_json, '$.level') AS level, json_extract(data_json, '$.order') AS ord, published FROM lessons WHERE app = ? ORDER BY rowid"
    : "SELECT id, json_extract(data_json, '$.level') AS level, json_extract(data_json, '$.order') AS ord, published FROM lessons WHERE app = ? AND published = 1 ORDER BY rowid";
  return (await query(sql, [app])).map(r => ({ id: String(r.id), level: String(r.level ?? ""), order: Number(r.ord ?? 0), isPublished: Number(r.published) === 1 }));
}

/** Heavy per-lesson fields, loaded on demand (GET /lessons/:id) instead of in the catalog. */
export const LESSON_CONTENT_FIELDS = ["exercises", "theoryScreens", "wordsScreen", "startScreen", "finalSituation", "resultScreen", "intro", "completionMessage"] as const;

/**
 * Catalog rows without lesson content (keeps metadata and words). The full
 * course is ~19 MB of JSON — far above Vercel's 4.5 MB response limit and the
 * browser's localStorage quota — while shells are ~2–3 MB.
 */
export async function getLessonShells(role: string, app: AppId): Promise<Record<string, unknown>[]> {
  const strip = LESSON_CONTENT_FIELDS.map((f) => `'$.${f}'`).join(", ");
  const where = (role === "teacher" || role === "admin") ? "" : " AND published = 1";
  return (await query(`SELECT json_set(json_remove(data_json, ${strip}), '$.updatedAt', updated_at) AS j FROM lessons WHERE app = ?${where} ORDER BY rowid`, [app]))
    .map(r => safeJson<Record<string, unknown> | null>(String(r.j), null))
    .filter((l): l is Record<string, unknown> => Boolean(l));
}
