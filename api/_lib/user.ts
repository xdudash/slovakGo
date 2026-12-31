import { APPS, appOf, requestApp } from "./apps";
import { checkEmail } from "../../shared/email";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { settleLeague } from "./league";
import {
  exec, query, queryOne, nowIso, safeJson, clientIp, currentWeekId, ensureCol,
  requireUid, getUid, userApp, respond, fail
} from "./core";

export async function handleUserEmail(req: VercelRequest, res: VercelResponse, body: Record<string, unknown>): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  const email = String(body.email ?? "").toLowerCase().trim();
  const password = String(body.currentPassword ?? "");
  const emailCheck = checkEmail(email);
  if (!emailCheck.ok) return fail(res, emailCheck.error, 422);
  await ensureCol("users", "google_sub", "TEXT");
  const current = await queryOne("SELECT pw_hash, google_sub FROM users WHERE id = ? LIMIT 1", [uid]);
  const hash = String(current?.pw_hash ?? "");
  if (!hash && current?.google_sub)
    return fail(res, "Email Google-акаунта керується через Google", 409);
  if (!hash || (hash !== "DEV:skip" && !(await bcrypt.compare(password, hash))))
    return fail(res, "Невірний поточний пароль", 422);
  if (await queryOne("SELECT id FROM users WHERE email = ? AND app = ? AND id != ? LIMIT 1", [email, await userApp(uid), uid]))
    return fail(res, "Email вже використовується", 409);
  await exec("UPDATE users SET email = ?, updated_at = ? WHERE id = ?", [email, nowIso(), uid]);
  respond(res, { ok: true });
}

export async function handleUserPassword(req: VercelRequest, res: VercelResponse, body: Record<string, unknown>): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  const cur  = String(body.currentPassword ?? body.current ?? "");
  const next = String(body.newPassword ?? body.password ?? "");
  if (next.length < 8 || !/[A-ZА-ЯІЇЄҐ]/.test(next) || !/[a-zа-яіїєґ]/.test(next) || !/\d/.test(next))
    return fail(res, "Пароль має містити мінімум 8 символів, велику та малу літеру і цифру", 422);
  await ensureCol("users", "google_sub", "TEXT");
  const row  = await queryOne("SELECT pw_hash, google_sub FROM users WHERE id = ? LIMIT 1", [uid]);
  if (!row) return fail(res, "Користувача не знайдено", 404);
  const h = String(row.pw_hash ?? "");
  const googleOnly = !h && Boolean(row.google_sub);
  if (!googleOnly && h !== "DEV:skip" && !(await bcrypt.compare(cur, h))) {
    return fail(res, "Невірний поточний пароль", 422);
  }
  await exec("UPDATE users SET pw_hash = ?, updated_at = ? WHERE id = ?", [await bcrypt.hash(next, 11), nowIso(), uid]);
  respond(res, { ok: true });
}

export async function handleFcmToken(req: VercelRequest, res: VercelResponse, body: Record<string, unknown>): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  const token = String(body.token ?? "").trim();
  if (!token) {
    await exec("DELETE FROM fcm_tokens WHERE user_id = ?", [uid]);
    return respond(res, { ok: true });
  }
  await exec(
    "INSERT INTO fcm_tokens (token, user_id, platform, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, created_at = excluded.created_at",
    [token, uid, String(body.platform ?? "web"), nowIso()]
  );
  respond(res, { ok: true });
}

export async function handleUserReminder(req: VercelRequest, res: VercelResponse, body: Record<string, unknown>): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  const time = body.time !== undefined ? String(body.time ?? "").trim() : null;
  if (time && !/^\d{2}:\d{2}$/.test(time)) return fail(res, "Невірний формат часу (HH:MM)", 422);
  const row = await queryOne("SELECT settings_j FROM users WHERE id = ? LIMIT 1", [uid]);
  if (!row) return fail(res, "Користувача не знайдено", 404);
  const settings: Record<string, unknown> = safeJson(String(row.settings_j ?? "{}"), {});
  if (!time) delete settings.reminderTime; else settings.reminderTime = time;
  await exec("UPDATE users SET settings_j = ?, updated_at = ? WHERE id = ?", [JSON.stringify(settings), nowIso(), uid]);
  respond(res, { ok: true });
}

export async function handleDemoComplete(req: VercelRequest, res: VercelResponse): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  await ensureCol("progress", "demo_awarded", "INTEGER NOT NULL DEFAULT 0");
  const prog = await queryOne("SELECT * FROM progress WHERE user_id = ? LIMIT 1", [uid]);
  if (!prog) return fail(res, "Прогрес не знайдено", 404);
  if (Number(prog.demo_awarded ?? 0)) return respond(res, { ok: true, awarded: false });

  const reward = 50;
  const today = new Date().toISOString().slice(0, 10);
  const weekId = currentWeekId();
  const xpWeekly = String(prog.week_id) === weekId ? Number(prog.xp_weekly) : 0;
  const daily = safeJson<Record<string, number>>(String(prog.xp_daily_j ?? "{}"), {});
  daily[today] = (daily[today] ?? 0) + reward;

  const last = String(prog.last_prac ?? "");
  let streak = Number(prog.streak_days);
  let freeze = Number(prog.freeze_cnt);
  if (last !== today) {
    if (!last) streak = 1;
    else {
      const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
      if (last === yesterday) streak += 1;
      else if (freeze > 0) freeze -= 1;
      else streak = 1;
    }
  }

  await exec(
    `UPDATE progress SET xp_total = xp_total + ?, xp_weekly = ?, xp_daily_j = ?, week_id = ?,
       streak_days = ?, freeze_cnt = ?, last_prac = ?, demo_awarded = 1, updated_at = ?
     WHERE user_id = ?`,
    [reward, xpWeekly + reward, JSON.stringify(daily), weekId, streak, freeze, today, nowIso(), uid]
  );
  respond(res, { ok: true, awarded: true });
}

export async function handleUserReferral(req: VercelRequest, res: VercelResponse, body: Record<string, unknown>): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  const referrerId = String(body.referrerId ?? "").trim();
  if (!referrerId || referrerId === uid) return respond(res, { ok: true });
  const cur = await queryOne("SELECT referred_by FROM users WHERE id = ? LIMIT 1", [uid]);
  if (!cur || String(cur.referred_by ?? "") !== "") return respond(res, { ok: true });
  if (!(await queryOne("SELECT id FROM users WHERE id = ? AND app = ? AND is_blocked = 0 LIMIT 1", [referrerId, await userApp(uid)])))
    return respond(res, { ok: true });
  // Only record the link here. The reward is paid out in the Stripe webhook once
  // the invited learner actually pays — granting it at signup was farmable with
  // throwaway accounts, and a streak freeze was worth nothing anyway.
  await exec("UPDATE users SET referred_by = ?, updated_at = ? WHERE id = ?", [referrerId, nowIso(), uid]);
  respond(res, { ok: true });
}

/** Short content hash so a changed photo gets a new, cacheable URL. */
function photoVersion(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 7) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + value.length.toString(36);
}

/**
 * A learner's profile photo as an image, so the leaderboard can show photos
 * without putting 50 base64 blobs in its JSON. Served by id (ids are random UUIDs
 * already visible to other learners on the leaderboard).
 */
export async function handleAvatarImage(res: VercelResponse, userId: string): Promise<void> {
  const row = userId ? await queryOne("SELECT avatar FROM users WHERE id = ? AND is_blocked = 0 LIMIT 1", [userId]) : null;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(row?.avatar ?? ""));
  if (!match) { res.status(404).end(); return; }
  res.setHeader("Content-Type", match[1]);
  res.setHeader("Cache-Control", "public, max-age=604800, immutable");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200).end(Buffer.from(match[2], "base64"));
}

export async function handleLeaderboard(req: VercelRequest, res: VercelResponse): Promise<void> {
  const uid = await requireUid(req, res); if (!uid) return;
  const weekId = currentWeekId();
  const app = await userApp(uid);
  await ensureCol("users", "frame", "TEXT");
  await settleLeague();

  const rows = await query(
    `SELECT u.id, u.name_text, u.avatar, u.frame, u.country, p.xp_weekly, p.week_id
     FROM progress p JOIN users u ON u.id = p.user_id
     WHERE u.is_blocked = 0 AND u.role = 'student' AND u.app = ?
     ORDER BY CASE WHEN p.week_id = ? THEN p.xp_weekly ELSE 0 END DESC, u.id ASC
     LIMIT 50`,
    [app, weekId]
  );

  const entries = rows.map((r, idx) => ({
    userId:   String(r.id),
    name:     String(r.name_text),
    avatar:   r.avatar && !String(r.avatar).startsWith("data:") ? String(r.avatar) : null,
    photo:    String(r.avatar ?? "").startsWith("data:") ? `/avatar/${String(r.id)}?v=${photoVersion(String(r.avatar))}` : null,
    frame:    r.frame ? String(r.frame) : null,
    country:  r.country ? String(r.country) : null,
    xpWeekly: String(r.week_id) === weekId ? Number(r.xp_weekly) : 0,
    rank:     idx + 1,
  }));

  let myRank: number | null = entries.find(e => e.userId === uid)?.rank ?? null;
  if (myRank === null) {
    const myProg  = await queryOne("SELECT xp_weekly, week_id FROM progress WHERE user_id = ?", [uid]);
    const myXp    = myProg && String(myProg.week_id) === weekId ? Number(myProg.xp_weekly) : 0;
    const rankRow = await queryOne(
      `SELECT COUNT(*) + 1 AS rank FROM progress p JOIN users u ON u.id = p.user_id
       WHERE u.is_blocked = 0 AND u.role = 'student' AND u.app = ?
         AND (CASE WHEN p.week_id = ? THEN p.xp_weekly ELSE 0 END) > ?`,
      [app, weekId, myXp]
    );
    myRank = Number(rankRow?.rank ?? 0);
  }

  respond(res, { ok: true, entries, weekId, myRank });
}

/**
 * Funnel events. Accepts a single event or a batch (the client flushes on
 * pagehide), and stores them unauthenticated too — signup and paywall views
 * happen before or around the point where a session exists.
 */
export async function handlePostEvents(req: VercelRequest, res: VercelResponse, body: unknown): Promise<void> {
  const uid = await getUid(req);
  const raw = Array.isArray(body)
    ? body
    : Array.isArray((body as Record<string, unknown>)?.events)
      ? (body as Record<string, unknown[]>).events
      : [body];

  await exec(
    `CREATE TABLE IF NOT EXISTS events (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       user_id TEXT, name TEXT NOT NULL,
       props_j TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL)`
  );

  const app = uid ? await userApp(uid) : requestApp(req);
  for (const e of (raw as Record<string, unknown>[]).slice(0, 20)) {
    const name = String(e?.name ?? "").trim();
    if (!name || name.length > 60) continue;
    await exec(
      "INSERT INTO events (user_id, name, props_j, created_at, app) VALUES (?, ?, ?, ?, ?)",
      [uid ?? null, name, JSON.stringify(e?.props ?? {}).slice(0, 1000), nowIso(), app]
    );
  }
  respond(res, { ok: true });
}

export async function handlePostErrors(req: VercelRequest, res: VercelResponse, body: unknown): Promise<void> {
  const uid  = await getUid(req);
  const errs = Array.isArray(body) ? body : Array.isArray((body as Record<string, unknown>)?.errors) ? (body as Record<string, unknown[]>).errors : [body];
  const app = uid ? await userApp(uid) : requestApp(req);
  for (const e of (errs as Record<string, unknown>[]).slice(0, 10)) {
    if (!e?.message) continue;
    await exec(
      "INSERT INTO client_errors (id, user_id, message, stack, url, user_agent, ip, created_at, app) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [randomUUID(), uid ?? null, String(e.message).slice(0, 2000), e.stack ? String(e.stack).slice(0, 5000) : null,
       e.url ? String(e.url).slice(0, 500) : null, String(req.headers["user-agent"] ?? "").slice(0, 300), clientIp(req), nowIso(), app]
    );
  }
  respond(res, { ok: true });
}

export async function handleSupportSend(req: VercelRequest, res: VercelResponse, body: Record<string, unknown>): Promise<void> {
  const uid   = await requireUid(req, res); if (!uid) return;
  const topic = String(body.topic   ?? "").slice(0, 100).trim();
  const msg   = String(body.message ?? "").slice(0, 5000).trim();
  if (!topic || !msg) return fail(res, "Вкажи тему та повідомлення", 422);

  const row = await queryOne("SELECT email, name_text, app FROM users WHERE id = ? LIMIT 1", [uid]);
  if (!row) return fail(res, "Користувача не знайдено", 404);

  const appName    = APPS[appOf(row.app)].name;
  const userEmail  = String(row.email);
  const userName   = String(row.name_text ?? "Користувач");
  const appVersion = String(body.appVersion ?? "—");
  const userAgent  = String(req.headers["user-agent"] ?? "—");
  const fromAddr   = process.env.MAIL_FROM ?? "noreply@slovakgo.sk";
  const supportTo  = process.env.SUPPORT_EMAIL ?? "support@slovakgo.sk";
  const resendKey  = process.env.RESEND_API_KEY ?? "";

  if (!resendKey) return fail(res, "Email не налаштовано", 503);

  const topicLabels: Record<string, string> = {
    bug: "Баг", question: "Питання", other: "Інше",
  };
  const topicLabel = topicLabels[topic] ?? topic;
  const subject    = `[${appName} Support] ${topicLabel} від ${userName}`;

  const inHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8f7ff;margin:0;padding:32px 16px;">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:32px;box-shadow:0 4px 20px rgba(0,0,0,0.07);">
  <h2 style="margin:0 0 20px;font-size:18px;color:#1a1040;">${subject}</h2>
  <table style="border-collapse:collapse;font-size:14px;color:#374151;margin-bottom:24px;">
    <tr><td style="padding:4px 12px 4px 0;color:#9ca3af;white-space:nowrap;">Від</td><td>${userName} &lt;${userEmail}&gt;</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#9ca3af;white-space:nowrap;">User ID</td><td><code>${uid}</code></td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#9ca3af;white-space:nowrap;">Тема</td><td>${topicLabel}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#9ca3af;white-space:nowrap;">Версія</td><td>${appVersion}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#9ca3af;white-space:nowrap;">User Agent</td><td style="word-break:break-all;font-size:12px;">${userAgent}</td></tr>
  </table>
  <div style="background:#f3f4f6;border-radius:8px;padding:16px;font-size:15px;line-height:1.6;white-space:pre-wrap;color:#1f2937;">${msg.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>
  <p style="margin:20px 0 0;font-size:12px;color:#d1d5db;">Надіслано через форму підтримки ${appName}</p>
</div></body></html>`;

  const replyHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8f7ff;margin:0;padding:40px 20px;">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:40px 32px;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
  <h1 style="font-size:22px;font-weight:800;color:#1a1040;margin:0 0 4px;">${appName}</h1>
  <p style="color:#9ca3af;margin:0 0 32px;font-size:13px;">Підтримка</p>
  <h2 style="font-size:18px;font-weight:700;color:#1a1040;margin:0 0 12px;">Ми отримали твоє звернення!</h2>
  <p style="color:#374151;line-height:1.6;margin:0 0 16px;">Привіт, ${userName}! Дякуємо за повідомлення — ми відповімо протягом 24 годин.</p>
  <div style="background:#f3f4f6;border-radius:8px;padding:14px 16px;font-size:14px;color:#6b7280;margin-bottom:24px;">
    <strong>Тема:</strong> ${topicLabel}<br>
    <strong>Повідомлення:</strong> ${msg.replace(/</g, "&lt;").replace(/>/g, "&gt;").slice(0, 200)}${msg.length > 200 ? "…" : ""}
  </div>
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:0 0 20px;">
  <p style="color:#d1d5db;font-size:11px;margin:0;">© 2026 ${appName} · <a href="https://slovakgo.sk" style="color:#9ca3af;">slovakgo.sk</a></p>
</div></body></html>`;

  await Promise.all([
    fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromAddr, to: supportTo, reply_to: userEmail, subject, html: inHtml }),
    }).then(r => { if (!r.ok) r.text().then(t => console.error("[support] inbound send failed:", t)); }),
    fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromAddr, to: userEmail, subject: `Ми отримали твоє звернення — ${appName}`, html: replyHtml }),
    }).then(r => { if (!r.ok) r.text().then(t => console.error("[support] auto-reply failed:", t)); }),
  ]);

  respond(res, { ok: true });
}
