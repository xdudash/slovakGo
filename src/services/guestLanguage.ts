import type { Locale } from "../types";
import { initialLocale } from "./localePreference";

let guestLanguageFallback: Locale = initialLocale();

export function getGuestLanguage(): Locale {
  let saved: string | null = null;
  try { saved = localStorage.getItem('slovakgo.guest-lang'); } catch { /* Use the default language when storage is unavailable. */ }
  if (saved && (saved === 'uk' || saved === 'ru' || saved === 'sk' || saved === 'en')) {
    return saved as Locale;
  }
  return guestLanguageFallback;
}

export function setGuestLanguage(lang: Locale) {
  guestLanguageFallback = lang;
  try { localStorage.setItem('slovakgo.guest-lang', lang); } catch { /* Language changes should not crash a private browser. */ }
  document.documentElement.lang = lang;
  window.dispatchEvent(new Event('languagechange'));
}

if (typeof document !== 'undefined') {
  const requestedLanguage = new URLSearchParams(window.location.search).get('lang');
  if (requestedLanguage && ['uk', 'ru', 'en', 'sk'].includes(requestedLanguage)) {
    try { localStorage.setItem('slovakgo.guest-lang', requestedLanguage); } catch { /* Storage may be disabled. */ }
  }
  document.documentElement.lang = getGuestLanguage();
}
