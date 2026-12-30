import { useSyncExternalStore } from "react";
import ukData from './locales/uk.json';
import ruData from './locales/ru.json';
import skData from './locales/sk.json';
import enData from './locales/en.json';
import { useAppStore } from './store/useAppStore';
import type { Locale } from './types';
import { getGuestLanguage, setGuestLanguage } from './services/guestLanguage';
import { isNativeApp } from './services/platform';

export type { Locale };
export { getGuestLanguage, setGuestLanguage };

const locales: Record<Locale, Record<string, unknown>> = {
  uk: ukData as Record<string, unknown>,
  ru: ruData as Record<string, unknown>,
  sk: skData as Record<string, unknown>,
  en: enData as Record<string, unknown>,
};

function dig(dict: Record<string, unknown>, key: string): unknown {
  const parts = key.split('.');
  let v: unknown = dict;
  for (const k of parts) v = (v as Record<string, unknown>)?.[k];
  return v;
}

function subscribeGuestLanguage(onChange: () => void) {
  window.addEventListener("languagechange", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("languagechange", onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useT() {
  const guestLanguage = useSyncExternalStore(subscribeGuestLanguage, getGuestLanguage, () => "uk" as Locale);
  const userLanguage = useAppStore((s) => s.data.users.find((u) => u.id === s.currentUserId)?.settings?.language);
  const lang = (isNativeApp ? guestLanguage : userLanguage ?? guestLanguage) as Locale;

  const dict = locales[lang] ?? locales.uk;
  const fallback = locales.uk;

  function t(key: string): string {
    const v = dig(dict, key);
    if (typeof v === 'string' && v !== '') return v;
    const fb = dig(fallback, key);
    return typeof fb === 'string' ? fb : key;
  }

  function ta(key: string): string[] {
    const v = dig(dict, key);
    if (Array.isArray(v) && (v as unknown[]).length > 0) return v as string[];
    const fb = dig(fallback, key);
    return Array.isArray(fb) ? (fb as string[]) : [];
  }

  return { t, ta, lang };
}

