/**
 * Every language app that shares this backend, database and admin panel.
 *
 * `users.app` and `lessons.app` hold one of these ids. A learner belongs to the
 * app they registered in, so everything keyed by user id (progress, words,
 * subscriptions, push tokens) is separated without its own column.
 * See docs/MULTI-APP.md before adding a language.
 */
export const APP_IDS = ["sk", "cs", "pl", "de"] as const;
export type AppId = typeof APP_IDS[number];
/** Installed SlovakGO builds send no app id, and every account before this column was Slovak. */
export const DEFAULT_APP: AppId = "sk";
/** Header the client uses to say which app it is. */
export const APP_HEADER = "x-app";

export interface AppConfig {
  id: AppId;
  name: string;
  /** Line under the name in emails. */
  tagline: string;
  /** Lessons a learner can open without a subscription. */
  freeLessons: number;
  /** Sold on the web through Stripe as well as in the App Store. */
  web: boolean;
  apple: {
    bundleId: string;
    /** App Store Connect → App Information → Apple ID; null until the app record exists. */
    appId: number | null;
    /** Must match the auto-renewable subscriptions in App Store Connect. */
    productIds: readonly string[];
  };
}

const plus = (bundleId: string) => [`${bundleId}.plus.monthly`, `${bundleId}.plus.yearly`] as const;

export const APPS: Record<AppId, AppConfig> = {
  sk: {
    id: "sk", name: "SlovakGO", tagline: "Вивчення словацької мови", freeLessons: 10, web: true,
    apple: { bundleId: "sk.slovakgo.app", appId: 6830364262, productIds: plus("sk.slovakgo.app") },
  },
  cs: {
    id: "cs", name: "Чеська з нуля", tagline: "Вивчення чеської мови", freeLessons: 20, web: false,
    apple: { bundleId: "sk.slovakgo.cs", appId: null, productIds: plus("sk.slovakgo.cs") },
  },
  pl: {
    id: "pl", name: "Польська з нуля", tagline: "Вивчення польської мови", freeLessons: 20, web: false,
    apple: { bundleId: "sk.slovakgo.pl", appId: null, productIds: plus("sk.slovakgo.pl") },
  },
  de: {
    id: "de", name: "Німецька з нуля", tagline: "Вивчення німецької мови", freeLessons: 20, web: false,
    apple: { bundleId: "sk.slovakgo.de", appId: null, productIds: plus("sk.slovakgo.de") },
  },
};

export function isAppId(value: unknown): value is AppId {
  return typeof value === "string" && (APP_IDS as readonly string[]).includes(value);
}

/** App of a stored row; rows written before the column existed are Slovak. */
export function appOf(value: unknown): AppId {
  return isAppId(value) ? value : DEFAULT_APP;
}
