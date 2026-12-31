/**
 * Several language apps on one database: learners, lessons, leagues, purchases and
 * admin actions of one app must never reach another. Starts from the database as it
 * was before the `app` column, so the upgrade path is covered too.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@libsql/client";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const DIR = `/tmp/sl-multi-${process.pid}-${Date.now()}`;
mkdirSync(`${DIR}/courses/cs/dist`, { recursive: true });
mkdirSync(`${DIR}/lessons`, { recursive: true });
process.env.TURSO_DATABASE_URL = `file:${DIR}/test.db`;
process.env.JWT_SECRET = "vitest-secret-key-do-not-use-in-prod-abc123";
process.env.NODE_ENV = "test";
process.env.COURSE_DIR = `${DIR}/lessons`;
process.env.COURSES_DIR = `${DIR}/courses`;

vi.mock("@apple/app-store-server-library", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@apple/app-store-server-library")>();
  class SignedDataVerifier {
    private bundleId: string;
    constructor(_roots: Buffer[], _online: boolean, _env: string, bundleId: string) { this.bundleId = bundleId; }
    private decode(jws: string, bundle: (p: Record<string, any>) => unknown) {
      const payload = JSON.parse(Buffer.from(jws.split(".")[1], "base64url").toString());
      if (bundle(payload) !== this.bundleId) throw new actual.VerificationException(actual.VerificationStatus.INVALID_APP_IDENTIFIER);
      return payload;
    }
    async verifyAndDecodeTransaction(jws: string) { return this.decode(jws, p => p.bundleId); }
    async verifyAndDecodeNotification(jws: string) { return this.decode(jws, p => p.data?.bundleId); }
  }
  return { ...actual, SignedDataVerifier };
});
const APPLE_JWKS = vi.hoisted(() => Symbol("apple-jwks"));
vi.mock("jose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("jose")>();
  return {
    ...actual,
    createRemoteJWKSet: () => APPLE_JWKS,
    jwtVerify: async (token: string, key: unknown, options?: { audience?: string }) => {
      if (key !== APPLE_JWKS) return actual.jwtVerify(token, key as Parameters<typeof actual.jwtVerify>[1], options);
      const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
      if (payload.aud !== options?.audience) throw new Error("unexpected audience");
      return { payload, protectedHeader: { alg: "RS256" } };
    },
  };
});

import handler from "../../api/index";
import { settleLeague } from "../../api/_lib/league";
import { dropOldUserCopies, migrateApps } from "../../api/_lib/migrateApps";
import { currentWeekId } from "../../api/_lib/core";
import { shiftLearningDay } from "../../shared/learningCalendar";

const db = createClient({ url: process.env.TURSO_DATABASE_URL });
const now = "2026-12-30T10:00:00Z";
const PASSWORD = "Password1";

// The production tables this change touches, as they were created before it.
const OLD_SCHEMA = [
  `CREATE TABLE users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL DEFAULT '', name_text TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'student', level TEXT NOT NULL DEFAULT 'A0', goal TEXT, avatar TEXT, country TEXT,
    sub_status TEXT NOT NULL DEFAULT 'free', trial_ends TEXT, trial_used INTEGER NOT NULL DEFAULT 0, stripe_customer_id TEXT,
    stripe_sub_id TEXT, sub_expires_at TEXT, ob_done INTEGER NOT NULL DEFAULT 0, is_blocked INTEGER NOT NULL DEFAULT 0,
    referred_by TEXT, settings_j TEXT NOT NULL DEFAULT '{}', google_sub TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  "CREATE INDEX idx_users_email ON users(email)",
  `CREATE TABLE progress (
    user_id TEXT PRIMARY KEY, xp_total INTEGER NOT NULL DEFAULT 0, xp_weekly INTEGER NOT NULL DEFAULT 0, xp_daily_j TEXT NOT NULL DEFAULT '{}',
    week_id TEXT NOT NULL DEFAULT '', hearts INTEGER NOT NULL DEFAULT 5, max_hearts INTEGER NOT NULL DEFAULT 5, streak_days INTEGER NOT NULL DEFAULT 0,
    last_prac TEXT, freeze_cnt INTEGER NOT NULL DEFAULT 0, coins INTEGER NOT NULL DEFAULT 0, completed_j TEXT NOT NULL DEFAULT '[]',
    mistakes_j TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL, FOREIGN KEY (user_id) REFERENCES users(id))`,
  "CREATE TABLE lessons (id TEXT PRIMARY KEY, data_json TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0, created_by TEXT, updated_at TEXT NOT NULL)",
  `CREATE TABLE user_words (user_id TEXT NOT NULL, word_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', mistakes INTEGER NOT NULL DEFAULT 0,
    corrects INTEGER NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0, last_seen TEXT, PRIMARY KEY (user_id, word_id), FOREIGN KEY (user_id) REFERENCES users(id))`,
  "CREATE TABLE fcm_tokens (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'web', created_at TEXT NOT NULL)",
  "CREATE TABLE sync_log (mutation_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL DEFAULT '', processed_at TEXT NOT NULL)",
  "CREATE TABLE login_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT NOT NULL, attempted_at TEXT NOT NULL)",
  "CREATE TABLE password_resets (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE client_errors (id TEXT PRIMARY KEY, user_id TEXT, message TEXT NOT NULL, stack TEXT, url TEXT, user_agent TEXT, ip TEXT, created_at TEXT NOT NULL)",
];

type Options = { body?: object; cookie?: string; app?: string; query?: Record<string, string> };
async function call(method: string, path: string, { body, cookie = "", app, query = {} }: Options = {}) {
  const raw = body ? Buffer.from(JSON.stringify(body)) : null;
  const headers: Record<string, unknown> = {};
  const res = {
    code: 200, body: undefined as any,
    status(code: number) { res.code = code; return res; }, json(data: unknown) { res.body = data; },
    setHeader(k: string, v: unknown) { headers[k] = v; }, getHeader(k: string) { return headers[k]; },
    writeHead() {}, end() {}, send(data: unknown) { res.body = data; }, write(data: string) { res.body = String(res.body ?? "") + data; return true; },
  };
  const req = {
    method, url: `/api${path}`, query,
    headers: { "content-type": raw ? "application/json" : "text/plain", cookie, ...(app ? { "x-app": app } : {}) },
    on(event: string, cb: (d?: Buffer) => void) { if (event === "data" && raw) cb(raw); if (event === "end") cb(); return req; },
  };
  await handler(req as unknown as VercelRequest, res as unknown as VercelResponse);
  const set = ([] as string[]).concat((headers["Set-Cookie"] as string[]) ?? []);
  return { status: res.code, body: res.body, cookie: set[0]?.split(";")[0] ?? "" };
}
async function register(app: string | undefined, email: string) {
  const res = await call("POST", "/auth/register", { app, body: { name: "Test", email, password: PASSWORD } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: String(res.body.user.id), cookie: res.cookie, user: res.body.user };
}
const lesson = (id: string, order: number, extra = {}) => ({
  id, level: "A0", title: id, topic: "t", order, isPublished: true, xpReward: 10, words: [],
  exercises: [{ id: `${id}-e`, type: "true_false", order: 1, statement: "x", correctAnswer: true }], ...extra,
});
const addLesson = (app: string, l: ReturnType<typeof lesson>) => db.execute({
  sql: "INSERT OR REPLACE INTO lessons (id, data_json, published, updated_at, app) VALUES (?, ?, 1, ?, ?)", args: [l.id, JSON.stringify(l), now, app],
});
const jws = (payload: object) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
const scalar = async (sql: string, args: string[] = []) => Object.values((await db.execute({ sql, args })).rows[0] ?? {})[0];

let admin: { id: string; cookie: string };

beforeAll(async () => {
  for (const sql of OLD_SCHEMA) await db.execute(sql);
  await db.execute({ sql: "INSERT INTO users (id, email, name_text, google_sub, created_at, updated_at) VALUES ('old', 'old@test.com', 'Old', 'g-1', ?, ?)", args: [now, now] });
  await db.execute({ sql: "INSERT INTO progress (user_id, xp_total, completed_j, updated_at) VALUES ('old', 70, '[\"sk-1\"]', ?)", args: [now] });
  await db.execute({ sql: "INSERT INTO lessons (id, data_json, published, updated_at) VALUES ('sk-1', ?, 1, ?)", args: [JSON.stringify(lesson("sk-1", 1)), now] });

  // A deploy alone must keep the old database working, before anyone runs the migration.
  admin = await register(undefined, "admin@test.com");
  await db.execute({ sql: "UPDATE users SET role = 'admin' WHERE id = ?", args: [admin.id] });
});
beforeEach(() => db.execute("DELETE FROM login_attempts"));
afterAll(() => { db.close(); rmSync(DIR, { recursive: true, force: true }); });

describe("upgrade of the live database", () => {
  it("marks every existing learner and lesson as Slovak on the first request", async () => {
    expect((await db.execute("SELECT DISTINCT app FROM users")).rows.map(r => r.app)).toEqual(["sk"]);
    expect(await scalar("SELECT app FROM lessons WHERE id = 'sk-1'")).toBe("sk");
  });

  it("dry-runs, then rebuilds users without losing rows, columns, indexes or linked data", async () => {
    const before = (await db.execute("SELECT * FROM users ORDER BY id")).rows.map(r => ({ ...r }));
    expect((await migrateApps(db, false)).status).toBe("planned");
    expect(String(await scalar("SELECT sql FROM sqlite_master WHERE name = 'users'"))).toMatch(/UNIQUE/);

    const { copy, ...done } = await migrateApps(db, true);
    expect(done).toMatchObject({ status: "done", users: before.length });
    expect(Number((await db.execute(`SELECT COUNT(*) AS n FROM ${copy}`)).rows[0].n)).toBe(before.length);
    const copies = async () => (await db.execute("SELECT name FROM sqlite_master WHERE name LIKE 'users_copy_%'")).rows.length;
    await dropOldUserCopies(db);
    expect(await copies()).toBe(1);
    await dropOldUserCopies(db, Date.now() + 15 * 86400_000);
    expect(await copies()).toBe(0);
    expect((await db.execute("SELECT * FROM users ORDER BY id")).rows.map(r => ({ ...r }))).toEqual(before);
    expect(await scalar("SELECT xp_total FROM progress WHERE user_id = 'old'")).toBe(70);
    expect(await scalar("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('idx_users_email', 'idx_users_app', 'idx_users_app_email')")).toBe(3);
    expect((await db.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
    expect((await migrateApps(db, true)).status).toBe("already");
  });
});

describe("accounts", () => {
  it("gives one email a separate account in each app, with its own password", async () => {
    const sk = await register(undefined, "both@test.com");
    const cs = await register("cs", "both@test.com");
    expect(cs.id).not.toBe(sk.id);
    expect([sk.user.app, cs.user.app]).toEqual(["sk", "cs"]);
    expect((await call("POST", "/auth/register", { app: "cs", body: { name: "x", email: "both@test.com", password: PASSWORD } })).status).toBe(409);

    await call("POST", "/user/password", { app: "cs", cookie: cs.cookie, body: { currentPassword: PASSWORD, newPassword: "Different2" } });
    const login = (app: string, password: string) => call("POST", "/auth/login", { app, body: { email: "both@test.com", password } });
    expect((await login("cs", "Different2")).body.user.id).toBe(cs.id);
    expect((await login("sk", "Different2")).status).toBe(401);
    expect((await login("sk", PASSWORD)).body.user.id).toBe(sk.id);
    expect((await login("pl", PASSWORD)).status).toBe(401);
  });

  it("does not accept a session from another app, but installed apps without the header still work", async () => {
    const cs = await register("cs", "session@test.com");
    expect((await call("GET", "/sync/pull", { app: "sk", cookie: cs.cookie })).status).toBe(401);
    expect((await call("GET", "/sync/pull", { app: "cs", cookie: cs.cookie })).status).toBe(200);
    expect((await call("GET", "/sync/pull", { cookie: admin.cookie })).status).toBe(200);
  });

  it("refuses an app it does not know instead of registering a Slovak learner", async () => {
    expect((await call("POST", "/auth/register", { app: "xx", body: { name: "x", email: "x@test.com", password: PASSWORD } })).status).toBe(400);
  });

  it("checks Sign in with Apple against the bundle of the app and keeps accounts apart", async () => {
    const token = (aud: string) => jws({ iss: "https://appleid.apple.com", aud, sub: "apple-1", email: "apple@test.com", email_verified: true });
    const sk = await call("POST", "/auth/apple", { body: { identityToken: token("sk.slovakgo.app") } });
    const cs = await call("POST", "/auth/apple", { app: "cs", body: { identityToken: token("sk.slovakgo.cs") } });
    expect([sk.body.user.app, cs.body.user.app, cs.body.isNew]).toEqual(["sk", "cs", true]);
    expect((await call("POST", "/auth/apple", { app: "cs", body: { identityToken: token("sk.slovakgo.app") } })).status).toBe(401);
  });

  it("deletes only the account of the app it was asked in", async () => {
    const sk = await register("sk", "bye@test.com");
    const cs = await register("cs", "bye@test.com");
    expect((await call("POST", "/auth/delete", { app: "cs", cookie: cs.cookie, body: { confirmEmail: "bye@test.com" } })).status).toBe(200);
    expect(await scalar("SELECT COUNT(*) FROM users WHERE id = ?", [cs.id])).toBe(0);
    expect(await scalar("SELECT COUNT(*) FROM users WHERE id = ?", [sk.id])).toBe(1);
  });
});

describe("lessons", () => {
  const plus = async (id: string) => db.execute({ sql: "UPDATE users SET sub_status = 'plus', ob_done = 1 WHERE id = ?", args: [id] });
  const complete = (who: { id: string; cookie: string }, app: string, lessonId: string) => call("POST", "/sync/push", {
    app, cookie: who.cookie, body: { mutations: [{ id: `${who.id}-${lessonId}`, type: "lesson.complete", userId: who.id, payload: { lessonId, answers: [] } }] },
  });

  it("shows, opens and completes only lessons of the learner's app, Plus included", async () => {
    await addLesson("cs", lesson("cs-1", 1));
    const cs = await register("cs", "lessons@test.com");
    await plus(cs.id);
    // A learner cannot widen the catalog with the admin parameter.
    const catalog = await call("GET", "/lessons?app=sk", { app: "cs", cookie: cs.cookie, query: { app: "sk" } });
    expect(catalog.body.lessons.map((l: { id: string }) => l.id)).toEqual(["cs-1"]);
    expect((await call("GET", "/lessons/cs-1", { app: "cs", cookie: cs.cookie })).status).toBe(200);
    expect((await call("GET", "/lessons/sk-1", { app: "cs", cookie: cs.cookie })).status).toBe(404);
    expect((await complete(cs, "cs", "sk-1")).body).toMatchObject({ applied: 0, skipped: 1 });
    expect((await complete(cs, "cs", "cs-1")).body).toMatchObject({ applied: 1 });
  });

  it("opens 20 free lessons in the Czech app and still 10 in SlovakGO", async () => {
    for (let i = 1; i <= 25; i++) { await addLesson("cs", lesson(`cs-${i}`, i)); await addLesson("sk", lesson(`sk-${i}`, i)); }
    for (const [app, free] of [["cs", 20], ["sk", 10]] as const) {
      const who = await register(app, "free@test.com");
      await db.execute({ sql: "UPDATE users SET ob_done = 1 WHERE id = ?", args: [who.id] });
      const { body } = await call("GET", "/lessons", { app, cookie: who.cookie });
      expect(body.lessons).toHaveLength(25);
      expect(body.lessons.filter((l: { contentLocked?: boolean }) => !l.contentLocked)).toHaveLength(free);
      for (let i = 1; i <= free; i++) await complete(who, app, `${app}-${i}`);
      expect((await complete(who, app, `${app}-${free + 1}`)).body).toMatchObject({ applied: 0, skipped: 1 });
    }
  });
});

describe("catalog of a packed course", () => {
  const multi = (id: string, order: number, level = "A0") => lesson(id, order, {
    level, title: { uk: `${id} укр`, ru: `${id} рус`, en: `${id} eng` },
    words: [{ id: `${id}-w`, sk: "Guten Tag", uk: "добрий день", translation: { uk: "добрий день", ru: "добрый день", en: "hello" } }],
    exercises: [{ id: `${id}-e`, type: "true_false_list", order: 1, statements: [{ sk: "x", text: { uk: "так", ru: "да", en: "yes" }, correct: true }], correctAnswer: true }],
    localization: { targetLanguage: "de" },
  });
  const catalog = async (cookie: string, lang: string, version = "") =>
    (await call("GET", `/lessons?lang=${lang}&version=${version}`, { app: "de", cookie, query: { lang, ...(version ? { version } : {}) } })).body;

  it("is sent in one language, with words only for the lessons in practice, and changes with the language", async () => {
    for (let i = 1; i <= 3; i++) { await addLesson("de", multi(`de-a0-${i}`, i)); await addLesson("de", multi(`de-b1-${i}`, i, "B1")); }
    const who = await register("de", "lean@test.com");
    await db.execute({ sql: "UPDATE users SET sub_status = 'plus', ob_done = 1 WHERE id = ?", args: [who.id] });
    await db.execute({ sql: "UPDATE progress SET completed_j = '[\"de-b1-2\"]' WHERE user_id = ?", args: [who.id] });

    const ru = await catalog(who.cookie, "ru");
    const by = (id: string) => ru.lessons.find((l: { id: string }) => l.id === id);
    expect(by("de-a0-1")).toMatchObject({ title: "de-a0-1 рус", contentDeferred: true, wordsCount: 1, words: [{ sk: "Guten Tag", uk: "добрый день" }] });
    expect(by("de-b1-2").words).toHaveLength(1); // finished
    expect(by("de-b1-1").words).toHaveLength(0); // neither finished nor the current level
    expect(JSON.stringify(ru)).not.toContain("hello");

    expect((await catalog(who.cookie, "ru", ru.version)).unchanged).toBe(true);
    expect((await catalog(who.cookie, "en", ru.version)).lessons[0].title).toBe("de-a0-1 eng");
    // Vietnamese is not translated in this course: English is shown rather than Ukrainian.
    expect((await catalog(who.cookie, "vi")).lessons[0].title).toBe("de-a0-1 eng");

    const full = await call("GET", "/lessons/de-a0-1?lang=ru", { app: "de", cookie: who.cookie, query: { lang: "ru" } });
    expect(full.body.lesson.exercises[0].statements[0].text).toBe("да");
    expect(full.body.lesson.words[0].uk).toBe("добрый день");
  });

  it("keeps every language for the admin, so saving a lesson cannot lose translations", async () => {
    const list = await call("GET", "/lessons?app=de&lang=ru", { app: "sk", cookie: admin.cookie, query: { app: "de", lang: "ru" } });
    const row = list.body.lessons.find((l: { id: string }) => l.id === "de-a0-1");
    expect(row).toMatchObject({ title: { ru: "de-a0-1 рус" }, words: [], wordsCount: 1 });
    await call("POST", "/sync/push", { app: "sk", cookie: admin.cookie, body: { mutations: [{ id: "hide", type: "lesson.upsert", userId: admin.id, payload: { lesson: { ...row, isPublished: false } } }] } });
    const stored = JSON.parse(String(await scalar("SELECT data_json FROM lessons WHERE id = 'de-a0-1'")));
    expect(stored).toMatchObject({ isPublished: false, title: { uk: "de-a0-1 укр", ru: "de-a0-1 рус" }, words: [{ translation: { en: "hello" } }] });
    expect(stored.exercises).toHaveLength(1);
    // The change is visible at once, within the same second.
    const again = await call("GET", "/lessons?app=de", { app: "sk", cookie: admin.cookie, query: { app: "de" } });
    expect(again.body.lessons.find((l: { id: string }) => l.id === "de-a0-1").isPublished).toBe(false);
  });
});

describe("league", () => {
  it("ranks and rewards every app separately", async () => {
    const lastWeek = shiftLearningDay(currentWeekId(), -7);
    const ids: Record<string, string> = {};
    for (const [app, xp] of [["sk", 500], ["cs", 40]] as const) {
      const who = await register(app, "league@test.com");
      ids[app] = who.id;
      await db.execute({ sql: "UPDATE progress SET xp_weekly = ?, week_id = ?, coins = 0 WHERE user_id = ?", args: [xp, lastWeek, who.id] });
      const board = await call("GET", "/leaderboard", { app, cookie: who.cookie });
      expect(board.body.entries.some((e: { userId: string }) => e.userId === who.id)).toBe(true);
      if (app === "cs") expect(board.body.entries.some((e: { userId: string }) => e.userId === ids.sk)).toBe(false);
    }
    // Requests above already settled this week for both apps; settle a fresh week to compare.
    const week = shiftLearningDay(lastWeek, -70);
    await db.execute({ sql: "UPDATE progress SET week_id = ?, coins = 0 WHERE user_id IN (?, ?)", args: [week, ids.sk, ids.cs] });
    const monday = new Date(`${shiftLearningDay(week, 7)}T12:00:00Z`);
    await settleLeague(monday); await settleLeague(monday);
    expect(await scalar("SELECT coins FROM progress WHERE user_id = ?", [ids.sk])).toBe(100);
    expect(await scalar("SELECT coins FROM progress WHERE user_id = ?", [ids.cs])).toBe(100);
  });
});

describe("App Store purchases", () => {
  const tx = (app: "app" | "cs", id: string, extra = {}) => ({
    bundleId: `sk.slovakgo.${app}`, productId: `sk.slovakgo.${app}.plus.monthly`, environment: "Sandbox",
    originalTransactionId: id, transactionId: id, signedDate: Date.now(), expiresDate: Date.now() + 86400_000, ...extra,
  });
  const upload = (app: string, cookie: string, payload: object) => call("POST", "/billing/apple/transactions", { app, cookie, body: { signedTransactions: [jws(payload)] } });

  it("offers each app its own products and accepts only its own purchases", async () => {
    const cs = await register("cs", "buy@test.com");
    const sk = await register("sk", "buy@test.com");
    expect((await call("GET", "/billing/apple/account", { app: "cs", cookie: cs.cookie })).body.productIds).toEqual(["sk.slovakgo.cs.plus.monthly", "sk.slovakgo.cs.plus.yearly"]);
    expect((await upload("cs", cs.cookie, tx("app", "t-sk"))).status).toBe(422);
    expect((await upload("cs", cs.cookie, tx("cs", "t-cs"))).body.user.subscriptionStatus).toBe("plus");
    expect((await call("GET", "/sync/pull", { app: "sk", cookie: sk.cookie })).body.user.subscriptionStatus).toBe("free");

    const notify = (bundleId: string) => call("POST", "/billing/apple/notifications", { body: { signedPayload: jws({
      notificationType: "REFUND", data: { bundleId, environment: "Sandbox", signedTransactionInfo: jws(tx("cs", "t-cs", { revocationDate: Date.now(), signedDate: Date.now() + 1000 })) },
    }) } });
    expect((await notify("com.other")).status).toBe(400);
    expect((await notify("sk.slovakgo.cs")).status).toBe(200);
    expect((await call("GET", "/sync/pull", { app: "cs", cookie: cs.cookie })).body.user.subscriptionStatus).toBe("free");
  });
});

describe("admin panel", () => {
  const get = (path: string, app: string) => call("GET", `${path}?app=${app}`, { app: "sk", cookie: admin.cookie, query: { app } });

  it("filters people, totals and lessons by the chosen app", async () => {
    const [sk, cs, de, all] = await Promise.all(["sk", "cs", "de", "all"].map(app => get("/admin/users", app)));
    expect(new Set(cs.body.users.map((u: { app: string }) => u.app))).toEqual(new Set(["cs"]));
    expect(sk.body.total + cs.body.total + de.body.total).toBe(all.body.total);
    expect((await get("/admin/stats", "cs")).body.summary.totalUsers).toBe(cs.body.total);
    expect((await get("/admin/stats", "all")).body.summary.totalUsers).toBe(all.body.total);
    expect((await get("/lessons", "cs")).body.lessons.every((l: { id: string }) => l.id.startsWith("cs-"))).toBe(true);
    expect((await get("/admin/users", "nope")).status).toBe(422);

    const { apps } = (await get("/admin/apps", "all")).body;
    expect(apps.map((a: { app: string }) => a.app)).toEqual(["sk", "cs", "pl", "de"]);
    expect(apps[1]).toMatchObject({ users: cs.body.total, lessons: 25, published: 25 });
    expect(apps[2]).toMatchObject({ users: 0, lessons: 0 });
  });

  it("never touches another app's lessons when a course is deployed or imported", async () => {
    writeFileSync(`${DIR}/lessons/a.json`, JSON.stringify(lesson("sk-new", 1)));
    const step = (app: string, body: object) => call("POST", "/admin/course", { app: "sk", cookie: admin.cookie, body: { app, ...body } });
    const count = (app: string) => scalar("SELECT COUNT(*) FROM lessons WHERE app = ?", [app]);

    expect(await count("cs")).toBe(25);
    for (const s of [{ step: "backup" }, { step: "upsert", offset: 0 }, { step: "cleanup" }]) expect((await step("sk", s)).status).toBe(200);
    expect([await count("sk"), await count("cs")]).toEqual([1, 25]);

    // A course that is not in the repository must not be read as "delete everything".
    expect((await step("pl", { step: "cleanup" })).status).toBe(409);
    expect((await step("all", { step: "cleanup" })).status).toBe(422);

    const steal = await call("POST", "/admin/lessons/import", { app: "sk", cookie: admin.cookie, body: { app: "pl", mode: "overwrite", lessons: [lesson("cs-1", 1)] } });
    expect(steal.body).toMatchObject({ imported: 0, errors: [{ id: "cs-1" }] });
    expect(await scalar("SELECT app FROM lessons WHERE id = 'cs-1'")).toBe("cs");
  });

  it("loads a packed course hidden, publishes it by level and keeps that state on reload", async () => {
    const pack = (level: string, lessons: object[]) => writeFileSync(`${DIR}/courses/pl/dist/${level}.jsonl.gz`, gzipSync(lessons.map(l => JSON.stringify(l) + "\n").join("")));
    mkdirSync(`${DIR}/courses/pl/dist`, { recursive: true });
    const a0 = [1, 2, 3].map(i => lesson(`pl-a0-${i}`, i, { isPublished: false }));
    const a1 = [1, 2].map(i => lesson(`pl-a1-${i}`, i, { isPublished: false, level: "A1" }));
    pack("A0", a0); pack("A1", a1);
    writeFileSync(`${DIR}/courses/pl/dist/manifest.json`, JSON.stringify({ app: "pl", levels: { A0: { ids: a0.map(l => l.id) }, A1: { ids: a1.map(l => l.id) } } }));
    const step = (body: object) => call("POST", "/admin/course", { app: "sk", cookie: admin.cookie, body: { app: "pl", ...body } });
    const plan = async () => (await get("/admin/course", "pl")).body.plan;
    const load = async () => {
      // A slice that crosses the level boundary.
      expect((await step({ step: "upsert", offset: 0, limit: 2 })).body).toMatchObject({ written: 2, total: 5, done: false });
      expect((await step({ step: "upsert", offset: 2, limit: 2 })).body).toMatchObject({ written: 2, next: 4 });
      expect((await step({ step: "upsert", offset: 4, limit: 2 })).body).toMatchObject({ written: 1, done: true });
    };
    await load();
    expect(await plan()).toMatchObject({ course: 5, toInsert: 0, state: { A0: { loaded: 3, published: 0 }, A1: { loaded: 2, published: 0 } } });

    expect((await step({ step: "publish", level: "A0", published: true })).status).toBe(200);
    expect((await step({ step: "publish", level: "C2", published: true })).status).toBe(422);
    await load();
    expect((await plan()).state).toMatchObject({ A0: { published: 3 }, A1: { published: 0 } });
    const learner = await register("pl", "level@test.com");
    const { body } = await call("GET", "/lessons", { app: "pl", cookie: learner.cookie });
    expect(body.lessons.map((l: { id: string; isPublished: boolean }) => [l.id, l.isPublished])).toEqual(a0.map(l => [l.id, true]));

    await step({ step: "publish", level: "A0", published: false });
    expect((await call("GET", "/lessons", { app: "pl", cookie: learner.cookie })).body.lessons).toEqual([]);
  });

  it("keeps sessions of different apps side by side in one browser", async () => {
    const sk = await register(undefined, "browser@test.com"), cs = await register("cs", "browser@test.com");
    const cookie = `${sk.cookie}; ${cs.cookie}`;
    expect((await call("GET", "/sync/pull", { app: "sk", cookie })).body.user.id).toBe(sk.id);
    expect((await call("GET", "/sync/pull", { app: "cs", cookie })).body.user.id).toBe(cs.id);
    // Installed SlovakGO builds send no app header.
    expect((await call("GET", "/sync/pull", { cookie })).body.user.id).toBe(sk.id);
    const out = await call("POST", "/auth/logout", { app: "cs", cookie });
    expect(out.cookie.split("=")[0]).toBe(cs.cookie.split("=")[0]);
    expect(cs.cookie.split("=")[0]).not.toBe(sk.cookie.split("=")[0]);
  });

  it("refuses to load a course from a preview deployment", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    try {
      const res = await call("POST", "/admin/course", { app: "sk", cookie: admin.cookie, body: { app: "pl", step: "upsert", offset: 0, limit: 1 } });
      expect(res.status).toBe(409);
    } finally { vi.unstubAllEnvs(); }
  });

  it("prepares the database from the admin panel", async () => {
    const step = (body: object) => call("POST", "/admin/course", { app: "sk", cookie: admin.cookie, body });
    expect((await get("/admin/course", "pl")).body.plan.prepared).toBe(true);
    expect((await step({ app: "pl", step: "prepare" })).body).toMatchObject({ ok: true, status: "already" });
    expect((await step({ app: "sk", step: "prepare" })).status).toBe(422);
  });
});
