import { APPS, DEFAULT_APP, isAppId, type AppConfig, type AppId } from "../../shared/apps";

/** Which language app this build is. VITE_APP_ID is set at build time; SlovakGO without it. */
const configured: unknown = import.meta.env.VITE_APP_ID;
if (configured && !isAppId(configured)) throw new Error(`Unknown VITE_APP_ID "${String(configured)}"`);
export const CURRENT_APP: AppId = isAppId(configured) ? configured : DEFAULT_APP;
export const currentApp: AppConfig = APPS[CURRENT_APP];
