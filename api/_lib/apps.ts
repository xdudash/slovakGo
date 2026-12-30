import type { VercelRequest } from "@vercel/node";
import { APP_HEADER, DEFAULT_APP, isAppId, type AppId } from "../../shared/apps";
import { exec, query } from "./core";

export { APPS, APP_IDS, DEFAULT_APP, appOf, isAppId, type AppId } from "../../shared/apps";

/** App named by the client. Undefined when absent: SlovakGO builds made before the header send none. */
export function headerApp(req: VercelRequest): AppId | undefined {
  const value = req.headers[APP_HEADER];
  return isAppId(value) ? value : undefined;
}
/** True for a header this server does not know; guessing would file the learner under the wrong app. */
export function hasUnknownApp(req: VercelRequest): boolean {
  const value = req.headers[APP_HEADER];
  return value !== undefined && value !== "" && !isAppId(value);
}
export function requestApp(req: VercelRequest): AppId {
  return headerApp(req) ?? DEFAULT_APP;
}

export type AppScope = AppId | "all";
/**
 * App chosen in the admin panel (`app` in the query or body). `fallback` when absent,
 * undefined when invalid. "all" is only for reading, so callers must opt in.
 */
export function adminScope(req: VercelRequest, body?: Record<string, unknown>, fallback: AppId = DEFAULT_APP): AppScope | undefined {
  const url = new URL(req.url ?? "/", "http://localhost");
  const value = body?.app ?? req.query?.app ?? url.searchParams.get("app") ?? fallback;
  return value === "all" || isAppId(value) ? value : undefined;
}
/** Same, for actions that must target exactly one app. */
export function adminApp(req: VercelRequest, body?: Record<string, unknown>, fallback: AppId = DEFAULT_APP): AppId | undefined {
  const scope = adminScope(req, body, fallback);
  return scope === "all" ? undefined : scope;
}
/** SQL condition for a scope. The value is one of the constants above, never raw input. */
export function appSql(scope: AppScope, column = "u.app"): string {
  return scope === "all" ? "1=1" : `${column} = '${scope}'`;
}

/** Per-app environment variable (NAME_CS), falling back to the shared one. */
export function appEnv(name: string, app: AppId): string | undefined {
  return process.env[`${name}_${app.toUpperCase()}`] || process.env[name];
}

let columns: Promise<void> | null = null;
/**
 * Adds the `app` column where it is missing. Existing rows become Slovak.
 * Additive, so the deploy itself needs no manual step; the unique email per app
 * needs `npm run migrate:apps` (see docs/MULTI-APP.md).
 */
export function ensureAppColumns(): Promise<void> {
  columns ??= (async () => {
    await exec(
      `CREATE TABLE IF NOT EXISTS events (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         user_id TEXT, name TEXT NOT NULL,
         props_j TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL)`
    );
    for (const table of ["users", "lessons", "events", "client_errors"]) {
      const existing = await query(`SELECT name FROM pragma_table_info('${table}')`);
      if (existing.length && !existing.some(c => String(c.name) === "app")) {
        await exec(`ALTER TABLE ${table} ADD COLUMN app TEXT NOT NULL DEFAULT '${DEFAULT_APP}'`)
          // Another instance may have added it first; anything else must be retried, not remembered as done.
          .catch((err) => { if (!/duplicate column/i.test(String(err))) throw err; });
      }
    }
    await exec("CREATE INDEX IF NOT EXISTS idx_users_app ON users(app)");
    await exec("CREATE INDEX IF NOT EXISTS idx_lessons_app ON lessons(app, published, updated_at)");
  })().catch((err) => { columns = null; throw err; });
  return columns;
}
