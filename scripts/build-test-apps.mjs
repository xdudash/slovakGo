import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * Browser versions of the language apps, for testing before the App Store: /test/ on the same
 * site, same server and database. They look like the iPhone app; purchases, Apple sign-in and
 * notifications need a real build. TEST_APPS=0 leaves them out.
 */
if (process.env.TEST_APPS === '0') process.exit(0);
const brands = JSON.parse(readFileSync('apps/brands.json', 'utf8'));

for (const app of Object.keys(brands)) {
  const base = `/test/${app}/`, outDir = `dist${base}`;
  const { status } = spawnSync('npx', ['vite', 'build', '--mode', 'native', '--base', base, '--outDir', outDir, '--emptyOutDir'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, VITE_APP_ID: app, VITE_TEST_APP: '1', VITE_API_BASE_URL: '/api' },
  });
  if (status !== 0) process.exit(status ?? 1);
  cpSync(`apps/${app}/public`, outDir, { recursive: true });
}

const links = Object.entries(brands).map(([app, { names, colors }]) =>
  `<a href="/test/${app}/" style="background:${colors.hero}"><img src="/test/${app}/apple-icon.png" alt="" width="56" height="56">${names.uk}</a>`).join('\n');
mkdirSync('dist/test', { recursive: true });
writeFileSync('dist/test/index.html', `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Тестові версії</title><style>body{font:17px/1.5 -apple-system,system-ui,sans-serif;max-width:420px;margin:0 auto;padding:32px 20px;color:#211946}a{display:flex;align-items:center;gap:14px;padding:14px;margin:12px 0;border-radius:18px;color:#fff;font-weight:700;text-decoration:none}img{border-radius:13px}</style></head>
<body><h1>Тестові версії</h1><p>Відкривай на телефоні. Акаунт потрібен окремий для кожного застосунку, SlovakGO це не зачепить.</p>
${links}
<p>Не працюють у браузері: покупки, вхід через Apple і сповіщення. Plus для перевірки можна увімкнути користувачу в адмінці.</p></body></html>`);
console.log(`Test versions: /test/ (${Object.keys(brands).join(', ')})`);
