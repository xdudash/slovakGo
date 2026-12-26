import { registerPlugin } from "@capacitor/core";

/**
 * Meta App Events in the iOS app (the web uses shared/metaPixel.ts instead).
 * Nothing is sent before the person allows tracking in the system prompt.
 * Events from before that answer wait here, and are dropped if the answer is no.
 * Purchases, trials and renewals are logged by the SDK itself from StoreKit.
 */
type TrackingStatus = "authorized" | "denied" | "restricted" | "notDetermined";
interface MetaState { status: TrackingStatus; active: boolean; configured: boolean }
interface MetaPluginApi {
  status(): Promise<MetaState>;
  requestTracking(): Promise<MetaState>;
  logEvent(options: { name: string; params?: Record<string, string | number> }): Promise<{ logged: boolean }>;
}

const Meta = registerPlugin<MetaPluginApi>("SlovakGoMeta");
const LEDGER_KEY = "slovakgo.meta-app-events.v1";
const PENDING_KEY = "slovakgo.meta-app-pending.v1";
const ASKED_KEY = "slovakgo.meta-att-asked.v1";

/** Pixel event names → Meta's standard App Event names, so ads can optimise for them. */
const APP_EVENT_NAMES: Record<string, string> = {
  CompleteRegistration: "fb_mobile_complete_registration",
  ViewContent: "fb_mobile_content_view",
  InitiateCheckout: "fb_mobile_initiated_checkout",
};

interface Pending { name: string; params: Record<string, string | number>; onceKey?: string }

function read<T>(key: string, fallback: T): T {
  try { const value = JSON.parse(localStorage.getItem(key) || "null"); return value ?? fallback; } catch { return fallback; }
}
function write(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* memory only */ }
}

function cleanParams(params: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string" || typeof value === "number") out[key] = value;
    else if (typeof value === "boolean") out[key] = value ? 1 : 0;
  }
  return out;
}

async function send(event: Pending): Promise<boolean> {
  const ledger = read<string[]>(LEDGER_KEY, []);
  if (event.onceKey && ledger.includes(event.onceKey)) return false;
  const { logged } = await Meta.logEvent({ name: APP_EVENT_NAMES[event.name] ?? event.name, params: event.params });
  if (logged && event.onceKey) write(LEDGER_KEY, [...ledger, event.onceKey].slice(-100));
  return logged;
}

async function flushPending(state: MetaState): Promise<void> {
  const pending = read<Pending[]>(PENDING_KEY, []);
  if (!pending.length || state.status === "notDetermined") return;
  write(PENDING_KEY, []);
  if (!state.active) return; // Declined: these never leave the phone.
  for (const event of pending) await send(event);
}

/** Same signature as the web trackMeta. Never throws, never blocks the caller. */
export function trackNativeMeta(name: string, params: Record<string, unknown> = {}, onceKey?: string): void {
  const event: Pending = { name, params: cleanParams(params), onceKey };
  void (async () => {
    try {
      const state = await Meta.status();
      if (!state.configured || state.status === "denied" || state.status === "restricted") return;
      if (state.active) { await send(event); return; }
      if (state.status === "notDetermined") write(PENDING_KEY, [...read<Pending[]>(PENDING_KEY, []), event].slice(-20));
    } catch { /* ad measurement must never affect the app */ }
  })();
}

/** Shows Apple's "Allow tracking?" prompt once, after onboarding, then sends what waited. */
export async function askTrackingOnce(): Promise<void> {
  try {
    if (localStorage.getItem(ASKED_KEY)) return;
    const before = await Meta.status();
    if (!before.configured) return;
    localStorage.setItem(ASKED_KEY, new Date().toISOString());
    // Let the next screen settle first; iOS ignores the request while a transition is running.
    await new Promise((resolve) => setTimeout(resolve, 800));
    await flushPending(await Meta.requestTracking());
  } catch { /* ad measurement must never affect the app */ }
}

/** On launch: if tracking was decided since last time (e.g. in iOS Settings), settle the queue. */
export async function syncNativeMeta(): Promise<void> {
  try { await flushPending(await Meta.status()); } catch { /* ignore */ }
}
