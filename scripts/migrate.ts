/**
 * One-time Turso schema setup — run once after creating a new Turso database:
 *   npx tsx scripts/migrate.ts --schema-only
 *
 * Idempotent (uses CREATE TABLE IF NOT EXISTS). Safe to re-run.
 * Uses TURSO_DATABASE_URL + TURSO_AUTH_TOKEN from .env.local (loaded by tsx via dotenv).
 */
import { createClient } from "@libsql/client";
import { config } from "dotenv";

config({ path: ".env.local" });

const databaseUrl = process.env.TURSO_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("TURSO_DATABASE_URL is required. Refusing to migrate an implicit local database.");
}

const db = createClient({
  url:       databaseUrl,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const schema = `
CREATE TABLE IF NOT EXISTS users (
  id                  TEXT PRIMARY KEY,
  app                 TEXT NOT NULL DEFAULT 'sk',
  email               TEXT NOT NULL,
  pw_hash             TEXT NOT NULL DEFAULT '',
  name_text           TEXT NOT NULL DEFAULT '',
  role                TEXT NOT NULL DEFAULT 'student',
  level               TEXT NOT NULL DEFAULT 'A0',
  goal                TEXT,
  avatar              TEXT,
  country             TEXT,
  sub_status          TEXT NOT NULL DEFAULT 'free',
  trial_ends          TEXT,
  trial_used          INTEGER NOT NULL DEFAULT 0,
  stripe_customer_id  TEXT,
  stripe_sub_id       TEXT,
  sub_expires_at      TEXT,
  ob_done             INTEGER NOT NULL DEFAULT 0,
  is_blocked          INTEGER NOT NULL DEFAULT 0,
  referred_by         TEXT,
  settings_j          TEXT NOT NULL DEFAULT '{}',
  google_sub          TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS progress (
  user_id       TEXT PRIMARY KEY,
  xp_total      INTEGER NOT NULL DEFAULT 0,
  xp_weekly     INTEGER NOT NULL DEFAULT 0,
  xp_daily_j    TEXT    NOT NULL DEFAULT '{}',
  week_id       TEXT    NOT NULL DEFAULT '',
  hearts        INTEGER NOT NULL DEFAULT 5,
  max_hearts    INTEGER NOT NULL DEFAULT 5,
  streak_days   INTEGER NOT NULL DEFAULT 0,
  last_prac     TEXT,
  freeze_cnt    INTEGER NOT NULL DEFAULT 0,
  coins         INTEGER NOT NULL DEFAULT 0,
  completed_j   TEXT    NOT NULL DEFAULT '[]',
  mistakes_j    TEXT    NOT NULL DEFAULT '[]',
  hearts_restored_at TEXT,
  practice_awarded_at TEXT,
  last_reminder_date TEXT,
  updated_at    TEXT    NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS lessons (
  id          TEXT PRIMARY KEY,
  data_json   TEXT NOT NULL,
  published   INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT,
  updated_at  TEXT NOT NULL,
  app         TEXT NOT NULL DEFAULT 'sk'
);

CREATE TABLE IF NOT EXISTS user_words (
  user_id   TEXT    NOT NULL,
  word_id   TEXT    NOT NULL,
  status    TEXT    NOT NULL DEFAULT 'new',
  mistakes  INTEGER NOT NULL DEFAULT 0,
  corrects  INTEGER NOT NULL DEFAULT 0,
  favorite  INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT,
  PRIMARY KEY (user_id, word_id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS fcm_tokens (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  platform   TEXT NOT NULL DEFAULT 'web',
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS sync_log (
  mutation_id  TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  type         TEXT NOT NULL DEFAULT '',
  processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ip           TEXT NOT NULL,
  attempted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS client_errors (
  id         TEXT PRIMARY KEY,
  user_id    TEXT,
  message    TEXT NOT NULL,
  stack      TEXT,
  url        TEXT,
  user_agent TEXT,
  ip         TEXT,
  created_at TEXT NOT NULL,
  app        TEXT NOT NULL DEFAULT 'sk'
);

CREATE TABLE IF NOT EXISTS email_log (
  user_id TEXT NOT NULL,
  kind    TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (user_id, kind),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT,
  name       TEXT NOT NULL,
  props_j    TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  app        TEXT NOT NULL DEFAULT 'sk'
);

CREATE INDEX IF NOT EXISTS idx_events_name_date     ON events(name, created_at);
CREATE INDEX IF NOT EXISTS idx_events_user          ON events(user_id);
CREATE INDEX IF NOT EXISTS idx_users_email          ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_sub_status     ON users(sub_status);
CREATE TABLE IF NOT EXISTS activity_sessions (
  user_id TEXT NOT NULL, id TEXT NOT NULL, started_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL, ended_at TEXT, active_seconds INTEGER NOT NULL DEFAULT 0,
  visits INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(user_id,id)
);
CREATE INDEX IF NOT EXISTS activity_user_time ON activity_sessions(user_id,last_active_at);
CREATE TABLE IF NOT EXISTS email_preferences (
  user_id TEXT PRIMARY KEY, marketing_consent INTEGER NOT NULL DEFAULT 0,
  consent_at TEXT, unsubscribed_at TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS email_deliveries (
  id TEXT PRIMARY KEY, recipient TEXT NOT NULL, subject TEXT NOT NULL,
  provider_id TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lifecycle_runs (
  id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT,
  sent INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_users_updated_at     ON users(updated_at);
CREATE INDEX IF NOT EXISTS idx_sync_log_user        ON sync_log(user_id);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip    ON login_attempts(ip, attempted_at);
CREATE INDEX IF NOT EXISTS idx_client_errors_date   ON client_errors(created_at);
CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user      ON fcm_tokens(user_id);
`;

async function run() {
  console.log("Running additive migrations against:", databaseUrl);

  let lessonsBefore: bigint | number = 0;
  try {
    lessonsBefore = (await db.execute("SELECT COUNT(*) AS c FROM lessons")).rows[0]?.c as bigint | number ?? 0;
  } catch { /* lessons table may not exist on a new database */ }

  for (const stmt of schema.split(";").map(s => s.trim()).filter(Boolean)) {
    await db.execute(stmt + ";");
  }
  for (const sql of [
    "ALTER TABLE users ADD COLUMN google_sub TEXT",
    "ALTER TABLE users ADD COLUMN free_preview_level TEXT",
    "ALTER TABLE progress ADD COLUMN hearts_restored_at TEXT",
    "ALTER TABLE progress ADD COLUMN practice_awarded_at TEXT",
    "ALTER TABLE progress ADD COLUMN last_reminder_date TEXT",
    "ALTER TABLE users ADD COLUMN bonus_until TEXT",
    "ALTER TABLE users ADD COLUMN app TEXT NOT NULL DEFAULT 'sk'",
    "ALTER TABLE lessons ADD COLUMN app TEXT NOT NULL DEFAULT 'sk'",
    "ALTER TABLE events ADD COLUMN app TEXT NOT NULL DEFAULT 'sk'",
    "ALTER TABLE client_errors ADD COLUMN app TEXT NOT NULL DEFAULT 'sk'",
    "ALTER TABLE users ADD COLUMN referral_rewarded INTEGER NOT NULL DEFAULT 0",
  ]) {
    try { await db.execute(sql); } catch (error) {
      if (!String(error).includes("duplicate column name")) throw error;
    }
  }

  for (const sql of [
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_app_email ON users(app, email)",
    "CREATE INDEX IF NOT EXISTS idx_lessons_app ON lessons(app, published, updated_at)",
  ]) await db.execute(sql);

  console.log("✓ Schema applied");

  // Backfill: users created before reminderTime had a default never received a
  // reminder push, because the cron only selects users who have one set.
  if (!process.argv.includes("--schema-only")) {
    const backfill = await db.execute({
      sql: `UPDATE users
            SET settings_j = json_set(settings_j, '$.reminderTime', '19:00'),
                updated_at = ?
            WHERE json_extract(settings_j, '$.reminderTime') IS NULL
              AND json_extract(settings_j, '$.notificationsEnabled') = 1`,
      args: [new Date().toISOString().replace(/\.\d{3}Z$/, "Z")],
    });
    console.log(`✓ reminderTime backfilled for ${backfill.rowsAffected} user(s)`);
  } else {
    console.log("✓ Schema-only mode: existing user settings and activity timestamps preserved");
  }

  const counts = await Promise.all([
    db.execute("SELECT COUNT(*) as c FROM users"),
    db.execute("SELECT COUNT(*) as c FROM lessons"),
  ]);
  console.log(`  users: ${counts[0].rows[0].c}  lessons: ${counts[1].rows[0].c}`);
  if (Number(counts[1].rows[0].c) < Number(lessonsBefore)) {
    throw new Error(`Lesson safety check failed: before=${lessonsBefore}, after=${counts[1].rows[0].c}`);
  }
}

run().catch(err => { console.error(err); process.exit(1); });
