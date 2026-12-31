/**
 * Funnel tracking.
 *
 * The single number that caps revenue is how many registered learners reach the
 * end of the first section, and until now nothing measured it. Events are
 * buffered and flushed together so a lesson never waits on a network call.
 *
 * Server-side counterparts (trial_start, paid, churn) are written directly from
 * the Stripe webhook — they must not depend on the browser being open.
 */

export type FunnelEvent =
  | "register"
  | "onboarding_goal"
  | "onboarding_pace"
  | "onboarding_done"
  | "placement_test_done"
  | "lesson_start"
  | "lesson_complete"
  | "section_complete"
  | "apple_tap"
  | "paywall_view"
  | "paywall_dismiss"
  | "checkout_start"
  | "purchase_tap"
  | "purchase_result"
  | "restore_tap"
  | "lesson_exit"
  | "notifications_enabled"
  | "notif_prime_view"
  | "notif_prime_dismiss"
  | "notif_permission"
  | "review_requested"
  | "shop_buy"
  | "chest_open";

import { getAttribution } from "./attribution";
import { APP_HEADER } from "../../shared/apps";
import { API_BASE_URL } from "./apiClient";
import { CURRENT_APP } from "./currentApp";
import { trackMeta } from "../../shared/metaPixel";
import { askTrackingOnce, trackNativeMeta } from "./nativeMeta";
import { selectCurrentUser, useAppStore } from "../store/useAppStore";
import { isNativeApp } from "./platform";

interface QueuedEvent {
  name: FunnelEvent;
  props: Record<string, unknown>;
}

const FLUSH_DELAY_MS = 3000;

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function send(events: QueuedEvent[], useBeacon: boolean): void {
  if (!events.length) return;
  const url = `${API_BASE_URL}/events`;
  const payload = JSON.stringify({ events });

  // On pagehide only sendBeacon is guaranteed to survive the unload.
  if (!isNativeApp && useBeacon && typeof navigator !== "undefined" && navigator.sendBeacon) {
    navigator.sendBeacon(url, new Blob([payload], { type: "application/json" }));
    return;
  }
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", [APP_HEADER]: CURRENT_APP },
    credentials: "include",
    keepalive: true,
    body: payload,
  }).catch(() => undefined);
}

export function flush(useBeacon = false): void {
  if (timer) { clearTimeout(timer); timer = null; }
  const batch = queue;
  queue = [];
  send(batch, useBeacon);
}

/** Fire-and-forget. Never throws and never blocks the caller. */
export function track(name: FunnelEvent, props: Record<string, unknown> = {}): void {
  try {
    if (typeof window !== "undefined" && !localStorage.getItem("slovakgo.admin-return")) {
      const state = useAppStore.getState();
      const user = selectCurrentUser(state.data, state.currentUserId);
      if (user?.role === "student") {
        // iOS: Meta App Events via the SDK. Web: Meta Pixel (both wait for the person's consent).
        const trackAd: typeof trackMeta = isNativeApp
          ? (event, params, onceKey) => { trackNativeMeta(event, params, onceKey); return true; }
          : trackMeta;
        if (name === "register") trackAd("CompleteRegistration", { content_name: "SlovakGO account", status: true }, `registration:${user.id}`);
        if (name === "paywall_view") trackAd("ViewContent", { content_name: "SlovakGO Plus", content_category: "subscription" });
        if (name === "onboarding_done") trackAd("OnboardingComplete", {}, `onboarding:${user.id}`, true);
        if (name === "lesson_complete" && props.first === true) trackAd("FirstLessonComplete", {}, `first-lesson:${user.id}`, true);
        if (name === "section_complete") trackAd("FreeSectionComplete", {}, `free-section:${user.id}`, true);
        // New people are asked after onboarding; people who onboarded before 1.0.5, after their next lesson.
        if (isNativeApp && (name === "onboarding_done" || name === "lesson_complete")) void askTrackingOnce();
      }
    }
    // Every event says where it happened, so iOS and web funnels can be told apart.
    queue.push({ name, props: { ...getAttribution(), platform: isNativeApp ? "ios" : "web", ...props } });
    if (timer) return;
    timer = setTimeout(() => flush(), FLUSH_DELAY_MS);
  } catch { /* analytics must never break the app */ }
}

/** Call once at startup so buffered events are not lost when the tab closes. */
export function initAnalytics(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("pagehide", () => flush(true));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush(true);
  });
}
