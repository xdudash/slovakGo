#!/usr/bin/env python3
"""Объяснения на русском, английском и вьетнамском поверх готового украинского юнита.

  python3 ../tools/i18n.py extract ru <юнит>           строки для перевода (путь: украинский текст)
  python3 ../tools/i18n.py check   ru <уровень|юнит>   проверка переводов
  python3 ../tools/i18n.py blind   ru <юнит>           задания без ответов на этом языке
  python3 ../tools/i18n.py compare ru <уровень|юнит>   сверка с review/ru/
  python3 ../tools/i18n.py status                      что готово по языкам
  python3 ../tools/i18n.py export  [A0 ...]            сборка проверенных юнитов в ready/: один урок = один JSON сразу с 4 языками
"""
import copy, hashlib, json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import course as c

LANGS = tuple(c.CONF["translations"])
LATIN = re.compile(r"[^\W\d_]+", re.U)
KEEP = {"mail", "e", "sms", "pin"}  # можно писать иначе
UI = {
    "Почати урок →": ("Начать урок →", "Start the lesson →", "Bắt đầu bài học →"),
    "Далі →": ("Дальше →", "Next →", "Tiếp →"),
    "Нові слова й фрази": ("Новые слова и фразы", "New words and phrases", "Từ và cụm từ mới"),
    "Поглянь на приклади: далі вони будуть у вправах.": ("Посмотри на примеры: дальше они будут в упражнениях.", "Look at the examples: you will need them in the exercises.", "Hãy xem ví dụ: bạn sẽ gặp lại chúng trong bài tập."),
    "Готово! Ще один крок зроблено.": ("Готово! Ещё один шаг сделан.", "Done! One more step forward.", "Xong! Bạn đã tiến thêm một bước."),
    "Чудово! Ці фрази вже твої.": ("Отлично! Эти фразы уже твои.", "Great! These phrases are yours now.", "Tuyệt vời! Những câu này đã là của bạn."),
    "Супер! Завтра буде ще легше.": ("Супер! Завтра будет ещё легче.", "Super! Tomorrow will be even easier.", "Siêu quá! Ngày mai sẽ còn dễ hơn."),
    "Молодець! Рухаємось далі.": ("Молодец! Двигаемся дальше.", "Well done! Let's keep going.", "Giỏi lắm! Chúng ta đi tiếp nào."),
    "До вправ →": ("К упражнениям →", "To the exercises →", "Vào bài tập →"),
    "Урок завершено!": ("Урок завершён!", "Lesson complete!", "Hoàn thành bài học!"),
    "Повторити помилки": ("Повторить ошибки", "Review mistakes", "Ôn lại lỗi sai"),
    "Продовжити": ("Продолжить", "Continue", "Tiếp tục"),
    "Пройти ще раз": ("Пройти ещё раз", "Do it again", "Làm lại"),
}
COUNT = ("правильных", "correct answers", "số đáp án đúng")
FOREIGN = {"ru": r"(как|звук\w*|букв\w*)\s+(в\s+)?украинск", "en": r"(like|as) (the |in )?Ukrainian|Ukrainian (letter|sound)", "vi": r"(như|giống)[^.]{0,20}tiếng Ukrain"}


def walk(o, path=()):
    """Все строки, которые видит ученик и которые написаны на украинском."""
    if isinstance(o, str):
        if c.CYR.search(o): yield ".".join(path), o
    elif isinstance(o, dict):
        for i, (k, v) in enumerate(o.items()):
            if path and path[-1] == "groups" and c.CYR.search(k): yield ".".join(path + (f"@{i}",)), k
            yield from walk(v, path + (str(i) if path and path[-1] == "groups" else k,))
    elif isinstance(o, list):
        for i, v in enumerate(o): yield from walk(v, path + (str(i),))


def put(o, path, val):
    *head, last = path
    for h in head: o = list(o.values())[int(h)] if isinstance(o, dict) and h.isdigit() else o[int(h)] if isinstance(o, list) else o[h]
    if last[0] == "@":
        items = list(o.items()); items[int(last[1:])] = (val, items[int(last[1:])][1]); o.clear(); o.update(items)
        if len(o) != len(items): raise ValueError("две группы получили одно название")
    elif isinstance(o, list): o[int(last)] = val
    else: o[last] = val


def digest(L): return hashlib.sha256(json.dumps(L, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]
def tfile(lang, uid): return c.ROOT / "i18n" / lang / f"{uid}.json"


def overlay(lang, uid):
    """Файл перевода юнита: {id, unit, source: {"01": ...}, t: {"01.title": ...}, replace: {"04.tasks.2": {...}}}"""
    f = tfile(lang, uid)
    return c.load(f) if f.exists() else (None, "нет перевода")


def part(T, n):
    pick = lambda d: {k[3:]: v for k, v in d.items() if k[:3] == n + "."}
    return {"source": T.get("source", {}).get(n), "t": pick(T.get("t", {})), "replace": pick(T.get("replace", {}))}


def localize(L, lang, T):
    """Возвращает (урок на языке lang, ошибки)."""
    T = part(T, L["id"][-2:])
    errs = []; rep = T.get("replace", {}); tr = T.get("t", {}); out = copy.deepcopy(L)
    if T.get("source") != digest(L): errs.append("украинский урок изменился после перевода: сделай extract заново и обнови перевод")
    need = {p: s for p, s in walk(L) if not any(p == r or p.startswith(r + ".") for r in rep)}
    for p in need.keys() - tr.keys(): errs.append(f"не переведено: {p}")
    for p in tr.keys() - need.keys(): errs.append(f"лишний путь: {p}")
    for r in rep:
        if not re.fullmatch(r"tasks\.\d+|tip", r): errs.append(f"replace: можно заменить только tasks.N или tip, а не {r}")
    if errs: return None, errs
    try:
        for p, v in tr.items():
            if not isinstance(v, str) or not v.strip(): errs.append(f"{p}: пусто"); continue
            put(out, p.split("."), v)
            # слова изучаемого языка из объяснения не должны потеряться или измениться
            if not p.endswith(".say"):
                have = {w.lower() for w in LATIN.findall(v)}
                lost = [w for w in LATIN.findall(need[p]) if not c.CYR.search(w) and w.lower() not in have | KEEP]
                if lost: errs.append(f"{p}: пропало слово урока: {', '.join(lost)}")
        for r, v in rep.items():
            if r == "tip": out["tip"] = v
            else: out["tasks"][int(r[6:])] = v
    except (KeyError, IndexError, ValueError, TypeError) as x: return None, [f"неверный путь или группа: {x}"]
    for p, s in walk(out) if lang != "ru" else []: errs.append(f"{p}: осталась кириллица: {s[:40]}")
    for p, s in c.strings(out):
        if lang == "ru" and re.search(r"[іїєґІЇЄҐ]", s): errs.append(f"{p}: украинские буквы: {s[:40]}")
        if re.search(FOREIGN[lang], s, re.I): errs.append(f"{p}: сравнение с украинским этому ученику не поможет, замени")
    return out, errs


def check_one(L, lang, T):
    out, errs = localize(L, lang, T)
    if not out: return None, errs
    skip = ("на украинском", "на разных языках", "слово другого языка", "русская буква", "текст до 220", "слишком длинный", c.ON_LANG, "10-160", "3-45 знаков", "10-110 знаков")
    try: errs += [e for e in c.check(out) if not any(s in e for s in skip)]
    except (KeyError, TypeError, IndexError, AttributeError) as x: errs.append(f"неверная структура: {type(x).__name__} {x}")
    if out.get("tip") and len(out["tip"]["text"]) > 300: errs.append("tip: текст до 300 знаков")
    if len(out["title"]) > 60: errs.append("title: до 60 знаков")
    for i, t in enumerate(out["tasks"], 1):
        if not 8 <= len(t["why"]) <= 220: errs.append(f"ex{i:02d}: why 8-220 знаков")
    return out, errs


def check_unit(u, lang):
    """(уроки на языке, ошибки) без слепой проверки."""
    T, e = overlay(lang, u["id"])
    if e: return [], [e]
    errs = [] if isinstance(T.get("unit"), str) and T["unit"].strip() else ["нет перевода названия юнита: поле unit"]
    out = []
    for L in c.read_unit(u)[0]:
        o, e = check_one(L, lang, T); errs += [f"{L['id'][-3:]} {x}" for x in e]
        if o: out.append(o)
    return out, errs


def needs(lang, uid):
    """Вслепую решается урок 06 и каждый урок с заменённым заданием."""
    T, _ = overlay(lang, uid); rep = {k[:2] for k in (T or {}).get("replace", {})}
    return lambda L: L["id"][-2:] == "06" or L["id"][-2:] in rep


def problems(u, lang):
    out, errs = check_unit(u, lang)
    return out, errs or c.compare_unit(u, out, lang, needs(lang, u["id"]))


def finish(o, k):
    """Служебные надписи на языке объяснений."""
    if isinstance(o, dict): return {a: finish(b, k) for a, b in o.items()}
    if isinstance(o, list): return [finish(x, k) for x in o]
    if isinstance(o, str):
        if o in UI: return UI[o][("ru", "en", "vi").index(LANGS[k])]
        o = o.replace("(правильних:", f"({COUNT[("ru", "en", "vi").index(LANGS[k])]}:")
    return o


def merge(vals):
    """Одинаковое на всех языках остаётся как есть, текст превращается в {uk, ru, en, vi}."""
    first = vals[0]
    if all(v == first for v in vals): return first
    if all(isinstance(v, dict) for v in vals) and all(v.keys() == first.keys() for v in vals) and len({v.get("type") for v in vals if isinstance(v.get("type"), str)}) < 2:
        return {k: merge([v[k] for v in vals]) for k in first}
    if all(isinstance(v, list) and len(v) == len(first) for v in vals): return [merge(list(x)) for x in zip(*vals)]
    return dict(zip(("uk", *LANGS), vals))


def align(a, b):
    """Вариант ответа лежит в поле text или sk: в переводах берём то же поле, что в украинском."""
    if isinstance(a, dict) and isinstance(b, dict):
        for x, y in (("text", "sk"), ("sk", "text")):
            if x in a and y not in a and y in b and x not in b: b = {x if k == y else k: v for k, v in b.items()}
        return {k: align(a[k], v) if k in a else v for k, v in b.items()}
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b): return [align(x, y) for x, y in zip(a, b)]
    return b


def four(u):
    """10 уроков юнита, каждый сразу на четырёх языках, и список причин, если юнит не готов."""
    why = c.check_units([u]).get(u["id"], []) + c.compare_unit(u); sets = [(c.read_unit(u)[0], u["title"])]
    for lang in LANGS:
        out, errs = problems(u, lang); why += [f"{lang}: {e}" for e in errs]
        if not errs: sets.append((out, overlay(lang, u["id"])[0]["unit"]))
    if why: return [], why
    pos = [x["id"] for x in c.plan()].index(u["id"]); res = []
    for i in range(10):
        builds = []
        for j, (ls, name) in enumerate(sets):
            nx = ls[i + 1] if i < 9 else None
            B = c.build(ls[i], pos * 10 + i + 1, name, {"id": nx["id"], "title": nx["title"]} if nx else None)
            builds.append(c.to_app(finish(B, j - 1) if j else B))
        for B in builds: B.pop("localization")
        M = merge([builds[0]] + [align(builds[0], B) for B in builds[1:]])
        for k, w in enumerate(M["words"]):  # поля, которые приложение уже умеет показывать на языке ученика
            w.update(uk=builds[0]["words"][k]["uk"], exampleUk=builds[0]["words"][k]["exampleUk"], topic=u["title"],
                     translation=merge([B["words"][k]["uk"] for B in builds]),
                     example={"sk": w["exampleSk"], "translation": merge([B["words"][k]["exampleUk"] for B in builds])})
        M["localization"] = {"uiLanguages": ["uk", *LANGS], "targetLanguage": c.CONF["language"], "fallbackUiLanguage": "uk"}
        res.append(M)
    return res, []


def main():
    a = sys.argv[1:]
    if not a or a[0] not in ("extract", "check", "blind", "compare", "status", "export"): sys.exit(__doc__)
    if a[0] == "status":
        n = len(c.plan())
        for lang in LANGS: print(f"{lang}: готово юнитов {sum(not problems(u, lang)[1] for u in c.find([]) if tfile(lang, u['id']).exists())}, украинских {len(c.find([]))}, в плане {n}")
        return 0
    if a[0] == "export":
        for lv in a[1:] or c.LEVELS:
            ready, skip = [], []
            for u in c.find([]):
                if u["level"] != lv: continue
                res, why = four(u); ready += res
                if why: skip.append(f"{u['id']} ({why[0]})")
            c.write_dist(c.ROOT / "ready", lv, ready)
            print(f"{lv}: собрано уроков на 4 языках {len(ready)}. Не готовы: {'; '.join(skip) or 'нет'}")
        return 0
    if len(a) < 2 or a[1] not in LANGS: sys.exit(f"Укажи язык: {', '.join(LANGS)}")
    cmd, lang, rest = a[0], a[1], a[2:]; bad = 0
    if not rest: sys.exit("Укажи уровень или юнит")
    if cmd == "extract":
        for u in c.find(rest):
            ls = c.read_unit(u)[0]
            print(json.dumps({"id": u["id"], "unit": u["title"], "source": {L["id"][-2:]: digest(L) for L in ls},
                              "t": {f"{L['id'][-2:]}.{p}": s for L in ls for p, s in walk(L)}}, ensure_ascii=False, indent=0))
        return 0
    if cmd == "blind":
        for u in c.find(rest):
            out, errs = check_unit(u, lang)
            if errs: sys.exit(f"{u['id']}: сначала check без ошибок")
            for L in out:
                if needs(lang, u["id"])(L): c.print_blind(L)
        return 0
    if cmd in ("check", "compare"):
        us = c.find(rest)
        for u in us:
            errs = (check_unit if cmd == "check" else problems)(u, lang)[1]
            if errs: bad += 1; print(f"\n✗ {lang} {u['id']}"); [print("   ", e) for e in errs]
        print(f"\n{lang}: юнитов проверено {len(us)}, без ошибок {len(us) - bad}")
        return 1 if bad else 0
    return 0


if __name__ == "__main__": sys.exit(main())
