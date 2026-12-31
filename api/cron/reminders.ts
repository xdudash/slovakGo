/**
 * Vercel Cron — reminder push notifications.
 *
 * Runs in one of two modes, because hourly crons need a Vercel Pro plan:
 *   • CRON_HOURLY=1 — schedule the job `0 * * * *` and each user is reminded at
 *     their own `settings.reminderTime` (HH:MM, Europe/Bratislava).
 *   • otherwise     — schedule the job once in the evening; everyone eligible is
 *     reminded in that single run, regardless of their preferred hour.
 *
 * A user is eligible when they have notifications on, have not practiced today,
 * have not already been reminded today, and have at least one FCM token.
 *
 * Uses FCM V1 API with Service Account authentication.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient, type InValue } from "@libsql/client";
import { createSign } from "crypto";
import { ensureAppColumns } from "../_lib/apps";
import { dropOldUserCopies } from "../_lib/migrateApps";

type Arg = InValue;

let _db: ReturnType<typeof createClient> | null = null;
function getDb() {
  if (!_db) {
    if (!process.env.TURSO_DATABASE_URL) throw new Error("TURSO_DATABASE_URL is required");
    _db = createClient({
      url:       process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return _db;
}
async function query(sql: string, args: Arg[] = []) {
  return (await getDb().execute({ sql, args })).rows;
}
async function exec(sql: string, args: Arg[] = []) {
  await getDb().execute({ sql, args });
}
function safeJson<T>(s: string, fallback: T): T {
  try { return JSON.parse(s) as T; } catch { return fallback; }
}
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

// ─── Recipient selection (pure, unit-tested) ─────────────────────────────────

export interface ReminderSettings {
  notificationsEnabled?: boolean;
  reminderTime?: string;
}

/**
 * Decides whether a candidate (already filtered by SQL to "not practiced and not
 * reminded today") should get a push in this run.
 *
 * In daily mode `reminderTime` is only a preference we cannot honour — a user
 * without one must still be reminded, otherwise the single daily run reaches
 * nobody. That was the original bug: the hour-matching filter ran against a
 * once-a-day schedule, so only users who had manually picked the cron's hour
 * ever received anything.
 */
/** Names a streak that ends tonight; otherwise points at the daily chest. */
export function reminderCopy(streakDays: number, lastPractice: string, today: string): { title: string; body: string } {
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86400_000).toISOString().slice(0, 10);
  if (streakDays > 0 && lastPractice.slice(0, 10) === yesterday) {
    return {
      title: `🔥 Серія ${streakDays} дн. згорить опівночі`,
      body: "Один короткий урок — і вона жива. А ще тебе чекає скриня дня.",
    };
  }
  return { title: "SlovakGO — час практики! 🇸🇰", body: "Скриня дня чекає: урок, трохи слів — і корони твої." };
}

export function shouldRemind(settings: ReminderSettings, currentHour: number, hourly: boolean): boolean {
  if (!settings.notificationsEnabled) return false;
  if (!hourly) return true;
  if (!settings.reminderTime) return false;
  const hour = Number(settings.reminderTime.split(":")[0]);
  return Number.isInteger(hour) && hour === currentHour;
}

// ─── FCM V1 Auth ──────────────────────────────────────────────────────────────

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

function base64url(buf: Buffer | string): string {
  const b = typeof buf === "string" ? Buffer.from(buf) : buf;
  return b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function makeJwt(sa: ServiceAccount): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss:   sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud:   "https://oauth2.googleapis.com/token",
    iat:   now,
    exp:   now + 3600,
  }));
  const unsigned = `${header}.${payload}`;
  const sign = createSign("RSA-SHA256");
  sign.update(unsigned);
  const sig = base64url(sign.sign(sa.private_key));
  return `${unsigned}.${sig}`;
}

let _accessToken: string | null = null;
let _tokenExpiry = 0;

async function getAccessToken(sa: ServiceAccount): Promise<string | null> {
  if (_accessToken && Date.now() < _tokenExpiry) return _accessToken;
  try {
    const jwt = makeJwt(sa);
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
    });
    const d = await r.json() as { access_token?: string; expires_in?: number };
    if (!d.access_token) return null;
    _accessToken = d.access_token;
    _tokenExpiry = Date.now() + ((d.expires_in ?? 3600) - 60) * 1000;
    return _accessToken;
  } catch (err) {
    console.error("[fcm] Failed to get access token:", err);
    return null;
  }
}

async function sendFcmV1(tokens: string[], title: string, body: string, projectId: string, accessToken: string): Promise<number> {
  if (!tokens.length) return 0;
  let sent = 0;
  const url = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;

  // FCM V1 sends one message per token
  await Promise.all(tokens.map(async (token) => {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title, body },
            data: { type: "reminder" },
            webpush: {
              notification: { icon: "/logosk.jpg", badge: "/logosk.jpg" },
            },
          },
        }),
      });
      if (r.ok) sent++;
      else {
        const err = await r.json();
        console.warn(`[fcm] Failed for token ${token.slice(0, 10)}...:`, err);
      }
    } catch (e) {
      console.error("[fcm] send error:", e);
    }
  }));

  return sent;
}

// ─── Handler ──────────────────────────────────────────────────────────────────

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  // Vercel injects Authorization: Bearer <CRON_SECRET> on cron invocations.
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    res.status(503).json({ ok: false, error: "CRON_SECRET not configured" });
    return;
  }
  if (req.headers["authorization"] !== `Bearer ${cronSecret}`) {
    res.status(401).json({ ok: false, error: "Unauthorized" });
    return;
  }

  await dropOldUserCopies(getDb()).catch((err) => console.error("[cron] old user copies:", err));

  // Load Service Account
  const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? "";
  if (!saJson) {
    res.status(200).json({ ok: true, skipped: "FIREBASE_SERVICE_ACCOUNT_JSON not configured" });
    return;
  }
  const sa = saJson ? safeJson<ServiceAccount>(saJson, {} as ServiceAccount) : null;
  if (!sa?.private_key || !sa?.client_email) {
    res.status(200).json({ ok: true, skipped: "Invalid service account JSON" });
    return;
  }

  const accessToken = await getAccessToken(sa);
  if (!accessToken) {
    res.status(200).json({ ok: false, error: "Could not get FCM access token" });
    return;
  }

  // Current hour in Europe/Bratislava
  const bratislavaHour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Bratislava",
      hour:     "numeric",
      hour12:   false,
    }).format(new Date())
  );
  const today = new Date().toISOString().slice(0, 10);

  await ensureAppColumns();
  // Web push exists only for SlovakGO; the other apps are iPhone-only.
  // Users who haven't practiced and haven't been reminded today
  const candidates = await query(
    `SELECT u.id, u.settings_j, p.streak_days, p.last_prac
     FROM users u JOIN progress p ON p.user_id = u.id
     WHERE u.is_blocked = 0 AND u.app = 'sk'
       AND (p.last_prac     IS NULL OR p.last_prac     != ?)
       AND (p.last_reminder_date IS NULL OR p.last_reminder_date != ?)`,
    [today, today]
  );

  // Hourly mode honours each user's own reminder time; daily mode reminds everyone.
  const hourly = process.env.CRON_HOURLY === "1";
  const toRemind = candidates.filter(r =>
    shouldRemind(safeJson<ReminderSettings>(String(r.settings_j ?? "{}"), {}), bratislavaHour, hourly)
  );

  let totalSent = 0;
  let usersNotified = 0;

  for (const user of toRemind) {
    const userId = String(user.id);
    const tokenRows = await query("SELECT token FROM fcm_tokens WHERE user_id = ?", [userId]);
    const tokens = tokenRows.map(t => String(t.token));
    if (!tokens.length) continue;

    const copy = reminderCopy(Number(user.streak_days ?? 0), String(user.last_prac ?? ""), today);
    const sent = await sendFcmV1(tokens, copy.title, copy.body, sa.project_id, accessToken);

    if (sent > 0) {
      await exec(
        "UPDATE progress SET last_reminder_date = ?, updated_at = ? WHERE user_id = ?",
        [today, nowIso(), userId]
      );
      usersNotified++;
      totalSent += sent;
    }
  }

  res.status(200).json({
    ok: true,
    mode: hourly ? "hourly" : "daily",
    bratislavaHour,
    candidates: candidates.length,
    eligible: toRemind.length,
    usersNotified,
    totalSent,
  });
}
