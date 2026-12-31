import { useSyncExternalStore } from "react";
import { DEFAULT_APP, isAppId, type AppId } from "../../shared/apps";

/** App picked in the admin panel. Every admin request carries it. */
export type AdminScope = AppId | "all";
const KEY = "slovakgo.admin-app";

function read(): AdminScope {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "all" || isAppId(saved)) return saved;
  } catch { /* Storage may be disabled; the choice then lasts until reload. */ }
  return DEFAULT_APP;
}

let current: AdminScope | undefined;
const listeners = new Set<() => void>();

export function getAdminScope(): AdminScope {
  return current ??= read();
}
/** Lessons are always managed for one app, so "all" falls back to SlovakGO. */
export function getAdminLessonApp(): AppId {
  const scope = getAdminScope();
  return scope === "all" ? DEFAULT_APP : scope;
}
export function setAdminScope(scope: AdminScope): void {
  current = scope;
  try { localStorage.setItem(KEY, scope); } catch { /* See read(). */ }
  listeners.forEach((notify) => notify());
}
function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
export function useAdminScope(): AdminScope {
  return useSyncExternalStore(subscribe, getAdminScope, () => DEFAULT_APP);
}
