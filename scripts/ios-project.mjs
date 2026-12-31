import { cpSync, existsSync, readFileSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Makes ios-<app>/ for a language app out of ios/ (SlovakGO): same Swift code, own bundle id,
 * name, icon, colours, languages and version. ios/ itself is never changed.
 * The folder is not in git: change ios/ or apps/, then run `APP=<id> npm run ios:sync` again.
 */
const SOURCE = { bundleId: 'sk.slovakgo.app', name: 'SlovakGO' };
const TEXT = /\.(swift|plist|strings|storekit|entitlements|storyboard|pbxproj|xcscheme)$/;

const permissions = {
  uk: ['Камера потрібна, лише коли ти робиш нове фото для профілю.', 'Доступ до фото потрібен, лише коли ти обираєш зображення для профілю.'],
  ru: ['Камера нужна, только когда ты делаешь новое фото для профиля.', 'Доступ к фото нужен, только когда ты выбираешь изображение для профиля.'],
  en: ['The camera is used only when you take a new profile photo.', 'Your photos are opened only when you choose a profile picture.'],
  vi: ['Máy ảnh chỉ được dùng khi bạn chụp ảnh hồ sơ mới.', 'Ảnh của bạn chỉ được mở khi bạn chọn ảnh hồ sơ.'],
};

function replaceOnce(text, from, to, where, times = 1) {
  const found = typeof from === 'string' ? text.split(from).length - 1 : (text.match(from) ?? []).length;
  // ios/ changed in a way this script does not know about: stop instead of shipping a half-renamed app.
  if (found !== times) throw new Error(`${where}: expected ${times} × ${from}, found ${found}. Update scripts/ios-project.mjs.`);
  return typeof from === 'string' ? text.replaceAll(from, to) : text.replace(from, to);
}

function editEach(dir, edit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) editEach(path, edit);
    else if (TEXT.test(entry.name)) {
      const before = readFileSync(path, 'utf8');
      const after = edit(before);
      if (after !== before) writeFileSync(path, after);
    }
  }
}

export function makeIosProject(app, brand, { from = 'ios', to = `ios-${app}` } = {}) {
  const bundleId = `sk.slovakgo.${app}`;
  const name = brand.names.en;
  const plusName = `${name} Plus`;
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, {
    recursive: true,
    filter: (path) => !/\/(public|DerivedData|build|output|xcuserdata|capacitor-cordova-ios-plugins)$|capacitor\.config\.json$|config\.xml$/.test(path),
  });
  const appDir = join(to, 'App/App');
  const file = (path, edit) => { const p = join(to, path); writeFileSync(p, edit(readFileSync(p, 'utf8'))); };

  editEach(to, (text) => text.replaceAll(SOURCE.bundleId, bundleId));
  file('App/App/SlovakGO.storekit', (text) => text.replaceAll('SlovakGO Plus', plusName)
    .replace('"3.99"', '"6.99"').replace('"29.99"', '"49.99"').replaceAll('A0 до C2', `A0 до ${app === 'de' ? 'B2' : 'C2'}`));
  file('App/AppUITests/IPhoneExperienceTests.swift', (text) => text.replaceAll('SlovakGO —', `${name} —`));

  // Launch screen colour: storyboard, first native view and the web splash must match.
  const channel = (i) => parseInt(brand.colors.hero.slice(i, i + 2), 16);
  file('App/App/Base.lproj/LaunchScreen.storyboard', (text) => replaceOnce(text, 'red="0.353" green="0.271" blue="0.839"',
    [['red', 1], ['green', 3], ['blue', 5]].map(([key, i]) => `${key}="${(channel(i) / 255).toFixed(3)}"`).join(' '), 'LaunchScreen.storyboard'));
  file('App/App/SceneDelegate.swift', (text) => replaceOnce(text, 'red: 90 / 255, green: 69 / 255, blue: 214 / 255',
    `red: ${channel(1)} / 255, green: ${channel(3)} / 255, blue: ${channel(5)} / 255`, 'SceneDelegate.swift'));

  const art = join('apps', app, 'ios');
  cpSync(join(art, 'AppIcon.png'), join(appDir, 'Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'));
  for (const suffix of ['', '-1', '-2']) cpSync(join(art, 'Splash.png'), join(appDir, `Assets.xcassets/Splash.imageset/splash-2732x2732${suffix}.png`));

  // No Meta SDK: without a client token MetaPlugin never starts and never asks for tracking,
  // so the tracking text goes too and App Privacy can say "no tracking".
  file('App/App/Info.plist', (source) => {
    let text = source;
    for (const key of ['FacebookAppID', 'FacebookClientToken', 'FacebookDisplayName', 'NSUserTrackingUsageDescription']) {
      text = replaceOnce(text, new RegExp(`\\t<key>${key}</key>\\n\\t<string>[^<]*</string>\\n`, 'g'), '', `Info.plist ${key}`);
    }
    text = replaceOnce(text, /\t<key>SKAdNetworkItems<\/key>\n\t<array>[\s\S]*?\n\t<\/array>\n/g, '', 'Info.plist SKAdNetworkItems');
    text = replaceOnce(text, /(<key>CFBundleLocalizations<\/key>\n\t<array>\n)[\s\S]*?(\t<\/array>)/g,
      `$1${brand.locales.map((lang) => `\t\t<string>${lang}</string>\n`).join('')}$2`, 'Info.plist languages');
    text = replaceOnce(text, `<string>${SOURCE.name}</string>`, `<string>${name}</string>`, 'Info.plist name');
    text = replaceOnce(text, /(<key>NSCameraUsageDescription<\/key>\n\t<string>)[^<]*/g, `$1${permissions.en[0]}`, 'Info.plist camera');
    return replaceOnce(text, /(<key>NSPhotoLibraryUsageDescription<\/key>\n\t<string>)[^<]*/g, `$1${permissions.en[1]}`, 'Info.plist photos');
  });

  const shipped = readdirSync(appDir).filter((dir) => dir.endsWith('.lproj') && dir !== 'Base.lproj').map((dir) => dir.slice(0, -6));
  for (const lang of shipped) rmSync(join(appDir, `${lang}.lproj`), { recursive: true });
  for (const lang of brand.locales) {
    const [camera, photos] = permissions[lang];
    mkdirSync(join(appDir, `${lang}.lproj`));
    writeFileSync(join(appDir, `${lang}.lproj/InfoPlist.strings`),
      `"CFBundleDisplayName" = "${brand.names[lang]}";\n"NSCameraUsageDescription" = "${camera}";\n"NSPhotoLibraryUsageDescription" = "${photos}";\n`);
  }

  file('App/App.xcodeproj/project.pbxproj', (source) => {
    let text = source;
    // Drop the languages this app does not have and add the ones SlovakGO does not.
    for (const lang of shipped.filter((lang) => !brand.locales.includes(lang))) {
      const id = text.match(new RegExp(`(\\w{24}) /\\* ${lang} \\*/ = \\{isa = PBXFileReference`))?.[1];
      if (!id) throw new Error(`project.pbxproj: no ${lang}.lproj`);
      text = replaceOnce(text, new RegExp(`.*${id}.*\\n`, 'g'), '', `project.pbxproj ${lang}`, 2);
      text = replaceOnce(text, `\t\t\t\t${lang},\n`, '', `project.pbxproj region ${lang}`);
    }
    brand.locales.filter((lang) => !shipped.includes(lang)).forEach((lang, i) => {
      const id = `B10C0AF${i}2FF1000100000001`;
      text = replaceOnce(text, '/* End PBXFileReference section */',
        `\t\t${id} /* ${lang} */ = {isa = PBXFileReference; lastKnownFileType = text.plist.strings; name = ${lang}; path = ${lang}.lproj/InfoPlist.strings; sourceTree = "<group>"; };\n/* End PBXFileReference section */`, 'project.pbxproj files');
      text = replaceOnce(text, /(\/\* InfoPlist\.strings \*\/ = \{\n\t\t\tisa = PBXVariantGroup;\n\t\t\tchildren = \(\n)/g, `$1\t\t\t\t${id} /* ${lang} */,\n`, 'project.pbxproj strings');
      text = replaceOnce(text, '\t\t\t\tBase,\n', `\t\t\t\tBase,\n\t\t\t\t${lang},\n`, 'project.pbxproj regions');
    });
    text = replaceOnce(text, /MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${brand.ios.version};`, 'project.pbxproj version', 2);
    text = replaceOnce(text, /CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${brand.ios.build};`, 'project.pbxproj build', 2);
    return replaceOnce(text, '"SlovakGO App Store."', `"${brand.ios.provisioningProfile}"`, 'project.pbxproj profile');
  });

  const left = [];
  editEach(join(to, 'App'), (text) => { if (text.includes(SOURCE.bundleId)) left.push(text); return text; });
  if (left.length || !existsSync(join(appDir, 'Info.plist'))) throw new Error('SlovakGO bundle id is still in the project.');
  return { dir: to, bundleId, name };
}
