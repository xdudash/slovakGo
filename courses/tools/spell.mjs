// Орфография: node ../tools/spell.mjs [A0 | cs-a0-u001] [ru | en | vi]. Нужен npm install.
// Неизвестное слово: исправь или, если оно точно верное (имя, название), добавь в tools/allow.txt.
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module";
// Словари ставятся в папке курса: npm install там, где лежит course.json.
const root = process.cwd(), code = JSON.parse(fs.readFileSync(path.join(root, "course.json"), "utf8")).language, nspell = createRequire(path.join(root, "package.json"))("nspell"), dict = (n) => { const d = path.join(root, "node_modules/dictionary-" + n + "/"); return nspell(fs.readFileSync(d + "index.aff"), fs.readFileSync(d + "index.dic")); };
const lang = process.argv[3], cs = dict(code), uk = dict(lang === "ru" ? "ru" : "uk"), other = lang === "en" || lang === "vi" ? dict(lang === "en" ? "en-gb" : lang) : null, allow = new Set(fs.readFileSync(path.join(root, "allow.txt"), "utf8").split(/\s+/).filter(Boolean).map((w) => w.toLowerCase()));
const only = process.argv[2]?.toLowerCase().replace(/^(a0|a1|a2|b1|b2|c1|c2)/, code + "-$1"), memo = new Map(), bad = new Map(); let n = 0;
const old = (w) => w.normalize("NFD").replace(/([oO])([\u0300\u0301\u0303\u0309\u0323])([aeAE])(?!\p{L})/gu, "$1$3$2").replace(/([uU])([\u0300\u0301\u0303\u0309\u0323])(y)(?!\p{L})/gu, "$1$3$2").normalize("NFC");
const known = (w, d) => { const k = w + d; if (!memo.has(k)) { const s = d === "uk" ? uk : cs; memo.set(k, s.correct(w) || s.correct(w.toLowerCase()) || (d === "cs" && !!other && (other.correct(w) || other.correct(w.toLowerCase()) || (lang === "vi" && other.correct(old(w.toLowerCase())))))); } return memo.get(k); };
const skip = new Set(["id", "source", "level", "type", "say", "allowSlovak", "mistakes", "wrong"]);  // в неверных вариантах ошибки бывают нарочно
function eat(o, id) {
  if (typeof o === "string") {
    const s = o.replace(/\[([^\[\]>]+)>([^\]]+)\]/g, "$2").replace(/\[([^\[\]|]+)\|[^\]]*\]/g, "$1");
    for (let w of s.match(/[\p{L}][\p{L}'’ʼ]*/gu) ?? []) {
      w = w.replace(/[’ʼ]/g, "'").replace(/'+$/, ""); if (w.length < 3 || allow.has(w.toLowerCase())) continue; n++;
      const d = /[а-яёіїєґ]/i.test(w) ? "uk" : "cs";
      if (!known(w, d) && !(d === "uk" && known(w.replace(/'/g, "’"), d))) { if (!bad.has(w)) bad.set(w, new Set()); bad.get(w).add(id); }
    }
  } else if (Array.isArray(o)) o.forEach((x) => eat(x, id));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) if (!skip.has(k)) { if (k === "sentence" && o.type === "correct_error") continue; eat(v, id); if (o.groups === v) Object.keys(v).forEach((x) => eat(x, id)); }
}
const dir = lang ? "i18n/" + lang : "lessons";
for (const f of fs.readdirSync(path.join(root, dir), { recursive: true }).filter((f) => f.endsWith(".json"))) {
  const id = path.basename(f, ".json"); if (only && !(id === only || id.startsWith(only + "-"))) continue;
  const j = JSON.parse(fs.readFileSync(path.join(root, dir, f), "utf8"));
  eat(lang ? [Object.entries(j.t).filter(([k]) => !k.endsWith(".say")).map(([, v]) => v), Object.values(j.replace ?? {})] : j, id);
}
for (const [w, ids] of [...bad].sort()) console.log(w, "→", [...ids].slice(0, 4).join(", "));
console.log(`\nСлов проверено: ${n}, неизвестных: ${bad.size}`); process.exit(bad.size ? 1 : 0);
