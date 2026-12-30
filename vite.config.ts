import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import brands from './apps/brands.json' with { type: 'json' };

/** Replaces %%VITE_FIREBASE_*%% placeholders in the built firebase-messaging-sw.js */
function injectFcmConfig() {
  return {
    name: 'inject-fcm-config',
    closeBundle() {
      const swPath = resolve(process.cwd(), 'dist/sw.js');
      if (!existsSync(swPath)) return;
      const keys = [
        'VITE_FIREBASE_API_KEY',
        'VITE_FIREBASE_AUTH_DOMAIN',
        'VITE_FIREBASE_PROJECT_ID',
        'VITE_FIREBASE_STORAGE_BUCKET',
        'VITE_FIREBASE_MESSAGING_SENDER_ID',
        'VITE_FIREBASE_APP_ID',
      ] as const;
      let content = readFileSync(swPath, 'utf-8');
      for (const key of keys) {
        content = content.replaceAll(`%%${key}%%`, process.env[key] ?? '');
      }
      writeFileSync(swPath, content);
    },
  };
}

/** Title, launch colour and colour tokens of a language app other than SlovakGO. See docs/MULTI-APP.md. */
export function brandHtml(html: string, appId: string | undefined): string {
  if (!appId || appId === 'sk') return html;
  const brand = brands[appId as keyof typeof brands];
  if (!brand) throw new Error(`No "${appId}" in apps/brands.json`);
  const c = brand.colors;
  const rgb = [1, 3, 5].map((i) => parseInt(c.main.slice(i, i + 2), 16)).join(' ');
  const root = `html[data-app="${appId}"]`;
  const css = `${root}{--brand:${c.main};--brand-rgb:${rgb};--brand-hero:${c.hero};--chest:${c.mascot};--chest-lid:color-mix(in srgb,${c.mascot} 80%,#fff)}`
    + `${root}.native-app{--accent:${c.main};--accent-soft:${c.soft};--surface-soft:${c.surfaceSoft}}`
    + `@media (prefers-color-scheme:dark){${root}.native-app{--accent:${c.darkAccent};--accent-soft:${c.darkSoft};--surface-soft:#2c2c2e;--hero:${c.darkHero}}}`;
  return html
    // Search and sharing tags describe the SlovakGO website.
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '')
    .replace(/<link rel="(?:alternate|manifest)"[^>]*>\s*/g, '')
    .replace(/<meta (?:property="(?:og|twitter):|name="(?:description|keywords|author|geo\.|ICBM|google-site|apple-itunes))[^>]*>\s*/g, '')
    .replace('<html lang="uk">', `<html lang="${brand.locales[0]}" data-app="${appId}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${brand.names.en}</title>\n    <style>${css}</style>`)
    .replace('background: #5a45d6;', `background: ${c.hero};`);
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), injectFcmConfig(), {
    name: 'language-app-brand',
    transformIndexHtml: { order: 'pre', handler: (html: string) => brandHtml(html, process.env.VITE_APP_ID) },
  }, {
    name: 'isolated-native-ui-fixture',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const nativeHtml = mode.startsWith('native')
          ? html.replace(/<link\b[^>]*(?:fonts\.googleapis\.com|fonts\.gstatic\.com)[^>]*>/g, '') : html;
        return mode === 'native-test' ? nativeHtml.replace('/src/main.tsx', '/src/testing/nativeTestMain.ts') : nativeHtml;
      },
    },
  }],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: false,
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}));
