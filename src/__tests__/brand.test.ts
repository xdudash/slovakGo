import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import brands from "../../apps/brands.json";
import { APPS } from "../../shared/apps";
import { brandHtml } from "../../vite.config";
// @ts-expect-error plain build script without types
import { makeIosProject } from "../../scripts/ios-project.mjs";
import en from "../locales/en.json";
import ru from "../locales/ru.json";
import uk from "../locales/uk.json";
import viTexts from "../locales/vi.json";

type AppKey = keyof typeof brands;
const apps = Object.keys(brands) as AppKey[];
const files: Record<string, unknown> = { uk, ru, en, vi: viTexts };
const SLOVAK = /slovak|словац|словач|slovakia/i;

function leaves(value: unknown, path = ""): [string, string | string[]][] {
  if (typeof value === "string" || Array.isArray(value)) return [[path, value as string | string[]]];
  return Object.entries(value as object).flatMap(([key, v]) => leaves(v, path ? `${path}.${key}` : key));
}

async function load(app: string) {
  vi.resetModules();
  vi.stubEnv("VITE_APP_ID", app);
  const [brand, native, misc, offer] = await Promise.all([
    import("../brand"), import("../locales/native"), import("../locales/misc"), import("../locales/offerText"),
  ]);
  return { ...brand, ...native, ...misc, ...offer };
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

/** Texts only teachers, admins, the website or the Slovak placement test show. */
const OUTSIDE = /^(teacher|admin|landing|student\.(placement|scenario))\b|lang_sk$|web_subscription$/;

describe("language apps", () => {
  it.each(apps)("%s never mentions Slovak or SlovakGO to a learner", async (app) => {
    const m = await load(app);
    for (const lang of m.brand.locales) {
      const found: string[] = [];
      const check = (key: string, text: string) => { if (SLOVAK.test(text)) found.push(`${lang} ${key}: ${text}`); };
      for (const [key, shared] of leaves(files[lang])) {
        if (OUTSIDE.test(key)) continue;
        const text = m.brandOverlay(lang, key) ?? shared;
        for (const line of Array.isArray(text) ? text : [text]) check(key, m.brandText(line, lang));
      }
      for (const [key, text] of Object.entries(m.nativeCopy[lang])) check(key, typeof text === "string" ? text : text(3));
      for (const [key, text] of Object.entries(m.misc(lang))) if (typeof text === "string") check(key, text);
      check("offer", m.offerText(lang).free + m.shareLine(lang, "lesson") + m.shareLine(lang, "week"));
      expect(found).toEqual([]);
      expect(m.offerText(lang).free).toContain(String(APPS[app].freeLessons));
    }
  });

  it("keeps SlovakGO texts exactly as they are", async () => {
    const m = await load("sk");
    expect(m.brandText("SlovakGO: 10 уроків, A0–C2", "uk")).toBe("SlovakGO: 10 уроків, A0–C2");
    expect(m.brandOverlay("uk", "student.shop.desc")).toBeUndefined();
    expect(m.brand.locales).toEqual(["uk", "ru", "sk", "en"]);
    expect(m.shareLine("uk", "week")).toBe("Я вивчаю словацьку у SlovakGO!");
  });

  it("puts the facts of the app into shared texts", async () => {
    const m = await load("cs");
    expect(m.brandText("Перші 10 уроків безкоштовно", "uk")).toBe("Перші 20 уроків безкоштовно");
    expect(m.brandText("SlovakGO Plus", "ru")).toBe("Чешский с нуля Plus");
    expect(m.brandText("Письма от SlovakGO", "ru")).toBe("Письма от «Чешский с нуля»");
    expect(m.brandText("10 хвилин", "uk")).toBe("10 хвилин");
  });

  it("has every learner text in Vietnamese", async () => {
    const { brandOverlay } = await load("cs");
    const shape = (o: unknown) => leaves(o).filter(([key]) => /^(nav\.student|nav\.aria|auth|student)\b/.test(key))
      .map(([key, v]) => `${key}${Array.isArray(v) ? `[${v.length}]` : ""}`);
    // Sold only in the App Store, so the website's subscription texts are not needed.
    const webOnly = /student\.shop\.|web_subscription/;
    const missing = shape(en).filter((key) => !shape(viTexts).includes(key) && !webOnly.test(key) && !brandOverlay("vi", key.replace(/\[\d+\]$/, "")));
    expect(missing).toEqual([]);
  });

  it.each(apps)("%s gets its own colours and title in index.html", (app) => {
    const html = brandHtml(readFileSync("index.html", "utf8"), app);
    expect(html).toContain(`data-app="${app}"`);
    expect(html).toContain(`--brand:${brands[app].colors.main}`);
    expect(html).not.toMatch(/slovakgo\.sk|SlovakGO|Словац|#5a45d6|6830364262/);
  });

  it.each(apps)("%s makes a complete Xcode project", (app) => {
    const dir = mkdtempSync(join(tmpdir(), "ios-"));
    try {
      const { bundleId } = makeIosProject(app, brands[app], { to: join(dir, "ios") });
      expect(bundleId).toBe(APPS[app].apple.bundleId);
      const root = join(dir, "ios/App");
      const project = readFileSync(join(root, "App.xcodeproj/project.pbxproj"), "utf8");
      expect(project.match(new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = ${bundleId};`, "g"))).toHaveLength(2);
      const languages = readdirSync(join(root, "App")).filter((name) => name.endsWith(".lproj") && name !== "Base.lproj").map((name) => name.slice(0, -6)).sort();
      expect(languages).toEqual([...brands[app].locales].sort());
      for (const lang of languages) expect(project).toContain(`path = ${lang}.lproj/InfoPlist.strings`);
      const info = readFileSync(join(root, "App/Info.plist"), "utf8");
      expect(info).not.toMatch(/FacebookClientToken|NSUserTracking|SlovakGO/);
      expect(readFileSync(join(root, "App/Release.entitlements"), "utf8")).toContain(`6TU82NKL53.${bundleId}<`);
      for (const id of APPS[app].apple.productIds) expect(readFileSync(join(root, "App/SlovakGO.storekit"), "utf8")).toContain(id);
      expect(readFileSync(join(root, "App/SlovakGO.storekit"), "utf8")).toMatch(/"6\.99"[\s\S]*"49\.99"/);
      expect(existsSync(`apps/${app}/public/brand/mascot-wave.webp`)).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("ships the built courses to the server", () => {
    // Both files used to drop every dist folder, and the admin panel then found no lessons.
    for (const file of [".gitignore", ".vercelignore"]) {
      const rules = readFileSync(file, "utf8").split("\n").map((line) => line.trim());
      const dropsDist = rules.some((rule) => /^(\*\*\/)?dist\/?$/.test(rule));
      expect(dropsDist && !rules.includes("!courses/*/dist/"), file).toBe(false);
    }
  });
});
