#!/usr/bin/env python3
"""Инструмент курса, общий для всех языков. Только стандартный Python 3.9+. Один юнит = один файл = 10 коротких уроков.
Запускать из папки курса (courses/cs): настройки языка в course.json.

  python3 ../tools/course.py next   [N]               следующие N юнитов без файла (по порядку плана)
  python3 ../tools/course.py taken  слово, слово      какие слова уже введены и где
  python3 ../tools/course.py check  [уровень|юнит]    проверка
  python3 ../tools/course.py blind  <юнит>            задания без ответов для слепого решения
  python3 ../tools/course.py compare <уровень|юнит>   сверка слепых ответов с ключами
  python3 ../tools/course.py status                   что готово
"""
import collections, hashlib, json, os, random, re, sys, unicodedata
from pathlib import Path

def course_root():
    """Папка курса: переменная COURSE (код языка) или текущая папка."""
    here = Path(__file__).resolve().parents[1] / os.environ["COURSE"] if os.environ.get("COURSE") else Path.cwd()
    for d in (here, *here.parents):
        if (d / "course.json").exists(): return d
    sys.exit("Запусти из папки курса, например: cd courses/cs")


ROOT = course_root()
CONF = json.loads((ROOT / "course.json").read_text("utf-8"))
ON_LANG = CONF["onLanguage"]  # «на чешском»: для сообщений проверки
LEVELS = ["A0", "A1", "A2", "B1", "B2", "C1", "C2"]
MIN_LEVEL = {  # с какого уровня разрешён тип
    "single_choice": "A0", "multiple_select": "A0", "true_false": "A0", "matching": "A0",
    "drag_to_category": "A0", "dropdown_blank": "A0", "fill_blank": "A0", "sentence_builder": "A0",
    "dialogue_choose_reply": "A0", "natural_phrase": "A0", "dialogue_order": "A0", "word_bank": "A0",
    "real_document": "A0", "real_message": "A0", "real_schedule": "A0", "real_menu": "A0",
    "true_false_list": "A1", "find_error": "A1", "transformation": "A1", "reading_comprehension": "A1",
    "cloze_text": "A1", "branching_dialogue": "A1", "meaning_in_context": "A1",
    "correct_error": "A2", "hidden_meaning": "A2",
}
CHOICE = {"single_choice", "multiple_select", "dialogue_choose_reply", "natural_phrase", "meaning_in_context",
          "hidden_meaning", "real_document", "real_message", "real_schedule"}
UK_OPTIONS = {"meaning_in_context", "hidden_meaning"}
TYPED = {"fill_blank", "cloze_text", "correct_error", "transformation"}
MAX_TYPED = {"A0": 1, "A1": 2, "A2": 2, "B1": 2, "B2": 3, "C1": 3, "C2": 3}
SKILL = {"single_choice": ["vocabulary"], "multiple_select": ["vocabulary"], "true_false": ["reading"],
         "true_false_list": ["reading"], "matching": ["vocabulary"], "drag_to_category": ["vocabulary"],
         "dropdown_blank": ["grammar"], "fill_blank": ["grammar", "writing"], "cloze_text": ["grammar", "writing"],
         "word_bank": ["vocabulary", "grammar"], "sentence_builder": ["grammar", "writing"],
         "dialogue_order": ["dialogue"], "dialogue_choose_reply": ["dialogue"], "branching_dialogue": ["dialogue", "real_life"],
         "find_error": ["grammar"], "correct_error": ["grammar", "writing"], "transformation": ["grammar", "writing"],
         "reading_comprehension": ["reading"], "meaning_in_context": ["vocabulary", "nuance"],
         "natural_phrase": ["natural_language"], "hidden_meaning": ["pragmatics"], "real_document": ["reading", "real_life"],
         "real_message": ["reading", "real_life"], "real_schedule": ["reading", "real_life"], "real_menu": ["reading", "real_life"]}
FIELDS = {
    "single_choice": "right wrong ?prompt", "multiple_select": "right wrong ?prompt", "true_false": "statement answer ?text",
    "true_false_list": "text true false", "fill_blank": "sentence answers ?hint", "dropdown_blank": "sentence",
    "cloze_text": "text", "word_bank": "sentences extra", "drag_to_category": "groups", "matching": "pairs",
    "sentence_builder": "sentence context", "dialogue_order": "lines", "dialogue_choose_reply": "dialogue right wrong",
    "branching_dialogue": "steps success", "find_error": "sentence", "correct_error": "sentence answers",
    "transformation": "source answers", "reading_comprehension": "text questions", "meaning_in_context": "context target right wrong",
    "natural_phrase": "situation right wrong", "hidden_meaning": "context right wrong",
    "real_document": "title fields question right wrong", "real_message": "sender body question right wrong",
    "real_schedule": "title rows question right wrong", "real_menu": "items questions"}
# Слова и буквы соседнего языка, которых в изучаемом нет.
FOREIGN_WORDS = set(CONF.get("foreignWords", []))
FOREIGN_LETTERS = re.compile(CONF["foreignLetters"])
CYR = re.compile(r"[а-яіїєґА-ЯІЇЄҐ]")
WORD = re.compile(r"[^\W\d_]+", re.U)


def norm(s): return re.sub(r"[.!?]", "", s.strip().lower())
def fold(s): return "".join(c for c in unicodedata.normalize("NFD", s.lower().replace("ł", "l")) if not unicodedata.combining(c))
def rng(key): return random.Random(int(hashlib.sha256(key.encode()).hexdigest()[:12], 16))
def shuffled(items, key, avoid_same=False):
    out = list(items); r = rng(key)
    for _ in range(20):
        r.shuffle(out)
        if not avoid_same or out != list(items) or len(set(map(str, items))) < 2: break
    return out


def as_list(v): return v if isinstance(v, list) else [v]
def braces(s): return re.findall(r"\{([^{}]+)\}", s)
def brackets(s): return re.findall(r"\[([^\[\]]+)\]", s)


PRACTICE = {3, 6, 9, 10}      # уроки без новых слов: закрепление, диалог, жизнь, игра-повторение
BLIND = {3, 6, 10}            # эти уроки решает вслепую другой агент; в C1-C2 все десять
HEAVY = {"branching_dialogue", "reading_comprehension", "true_false_list", "word_bank", "cloze_text", "real_menu"}
REAL = {"real_document", "real_message", "real_schedule", "real_menu"}
TEXT = {"A0": 120, "A1": 250, "A2": 400, "B1": 600, "B2": 800, "C1": 1000, "C2": 1200}
SCHOOL = re.compile(r"наголос|приголосн|голосн(ий|і|ого) звук|довг\w+ голосн|абетк|відмінк|відмінок|дієслов|іменник|прикметник|займенник|інфінітив|"
                    r"родов(ий|ого) |знахідн|давальн|орудн|(чоловіч|жіноч|середн)\w+ р(ід|оду)|однин|множин|суфікс|префікс|закінченн", re.I)


def plan():
    return json.loads((ROOT / "plan/plan.json").read_text("utf-8"))["units"]


def unit_file(u): return ROOT / "lessons" / u["level"] / f"{u['id']}.json"


def number(L): return int(L["id"][-2:])


def is_mix(L): return number(L) in PRACTICE


def find(targets):
    """Юниты плана по уровню или id. Без аргументов: все, у которых есть файл."""
    P = plan()
    if not targets: return [u for u in P if unit_file(u).exists()]
    out = []
    for t in targets:
        hit = [u for u in P if t.lower() in (u["id"], u["level"].lower())]
        if not hit: sys.exit(f"Нет в плане: {t}")
        got = [u for u in hit if unit_file(u).exists()]
        if len(hit) == 1 and not got: sys.exit(f"Файла ещё нет: {unit_file(hit[0])}")
        out += got
    return out


def read_unit(u):
    """Возвращает (уроки с id и level, ошибка)."""
    D, e = load(unit_file(u))
    if e: return [], e
    ls = D.get("lessons") if isinstance(D, dict) else None
    if not isinstance(ls, list) or not all(isinstance(x, dict) for x in ls): return [], "нужен объект {id, lessons: [...]}"
    if D.get("id") != u["id"]: return [], f"id должен быть {u['id']}"
    return [{**x, "id": f"{u['id']}-l{i:02d}", "level": u["level"]} for i, x in enumerate(ls, 1)], None if len(ls) == 10 else f"уроков {len(ls)}, нужно 10"


# ---------- сборка в формат приложения ----------
def options(task, key, uk):
    lab = "text" if uk else "cs"
    opts = [(o, True) for o in as_list(task["right"])] + [(o, False) for o in task["wrong"]]
    return [{"id": "abcdefgh"[i], lab: o, "correct": c} for i, (o, c) in enumerate(shuffled(opts, key))]


def questions(qs, key):
    return [{"question": q["q"], "options": options(q, f"{key}q{i}", bool(q.get("uk")) or bool(CYR.search(as_list(q["right"])[0])))}
            for i, q in enumerate(qs)]


def tokens(sentence):
    """Знаки препинания остаются приклеены к слову: отдельных кнопок для точки нет."""
    return sentence.split()


def build_task(t, lid, n, words):
    ty, eid = t["type"], f"{lid}-ex{n:02d}"
    ex = {"id": eid, "lessonId": lid, "type": ty, "order": n, "instruction": t["instruction"], "skill": SKILL[ty],
          "explanation": t["why"]}
    body = json.dumps(t, ensure_ascii=False)
    ids = [w["id"] for w in words if mentions(w["cs"], body)]
    if ids: ex["wordIds"] = ids
    if ty in CHOICE:
        uk = ty in UK_OPTIONS or bool(CYR.search(as_list(t["right"])[0]))
        ex["options"] = options(t, eid, uk)
    if ty == "single_choice" and t.get("prompt"): ex["prompt"] = t["prompt"]
    if ty == "multiple_select":
        if t.get("prompt"): ex["prompt"] = t["prompt"]
        ex["instruction"] = f'{t["instruction"].rstrip()} (правильних: {len(t["right"])})'
    if ty == "true_false":
        ex.update(statement=t["statement"], correctAnswer=t["answer"])
        if t.get("text"): ex["text"] = t["text"]
    if ty == "true_false_list":
        st = [(s, True) for s in t["true"]] + [(s, False) for s in t["false"]]
        ex.update(text=t["text"], statements=[{"cs": s, "correct": c} for s, c in shuffled(st, eid)])
    if ty == "fill_blank":
        ex.update(sentence=t["sentence"].replace("___", "______"), acceptedAnswers=t["answers"])
        if t.get("hint"): ex["hint"] = t["hint"]
    if ty in ("dropdown_blank", "cloze_text"):
        parts, b = [], 0
        pat = r"(\[[^\[\]]+\])" if ty == "dropdown_blank" else r"(\{[^{}]+\})"
        for p in re.split(pat, t["sentence"] if ty == "dropdown_blank" else t["text"]):
            if not p: continue
            if p[0] in "[{" and p[-1] in "]}":
                b += 1; v = [x.strip() for x in p[1:-1].split("|")]
                parts.append({"blankId": f"b{b}", "options": shuffled(v, f"{eid}b{b}"), "correct": v[0]} if ty == "dropdown_blank"
                             else {"blankId": f"b{b}", "acceptedAnswers": v})
            else: parts.append({"text": p})
        ex["sentenceParts" if ty == "dropdown_blank" else "textParts"] = parts
    if ty == "word_bank":
        items = [{"sentence": re.sub(r"\{[^{}]+\}", "______", s), "correct": braces(s)[0]} for s in t["sentences"]]
        ex.update(items=items, wordBank=shuffled([i["correct"] for i in items] + t["extra"], eid), extraWords=[])
    if ty == "drag_to_category":
        ex["categories"] = [{"id": k, "title": k} for k in t["groups"]]
        ex["items"] = shuffled([{"cs": i, "category": k} for k, v in t["groups"].items() for i in v], eid)
    if ty == "matching": ex["pairs"] = [{"left": a, "right": b} for a, b in t["pairs"]]
    if ty == "sentence_builder":
        ex.update(tokens=shuffled(tokens(t["sentence"]), eid, True), correctSentence=t["sentence"], context=t["context"])
    if ty == "dialogue_order":
        ls = [{"id": f"l{i+1}", "cs": s} for i, s in enumerate(t["lines"])]
        ex.update(lines=shuffled(ls, eid, True), correctOrder=[x["id"] for x in ls])
    if ty == "dialogue_choose_reply": ex["dialogue"] = [{"speaker": a, "cs": b} for a, b in t["dialogue"]]
    if ty == "branching_dialogue":
        nodes = {}
        for i, s in enumerate(t["steps"], 1):
            ch = [(s["right"], True)] + [(w, False) for w in s["wrong"]]
            nxt = f"n{i+1}" if i < len(t["steps"]) else "success"
            nodes[f"n{i}"] = {"speaker": s["speaker"], "cs": s["cs"], "choices": [
                {"id": f"n{i}c{j}", "cs": o, "next": nxt if c else "fail", "quality": "best" if c else "wrong"}
                for j, (o, c) in enumerate(shuffled(ch, f"{eid}n{i}"), 1)]}
        ex.update(nodes=nodes, startNode="n1", successMessage=t["success"])
    if ty == "find_error":
        bad, good = [x.strip() for x in brackets(t["sentence"])[0].split(">")]
        ex.update(sentence=re.sub(r"\[[^\]]+\]", bad, t["sentence"]), errorToken=bad, correctToken=good)
    if ty == "correct_error": ex.update(sentence=t["sentence"], acceptedAnswers=t["answers"])
    if ty == "transformation": ex.update(source=t["source"], acceptedAnswers=t["answers"])
    if ty == "reading_comprehension": ex.update(text=t["text"], questions=questions(t["questions"], eid))
    if ty == "meaning_in_context": ex.update(context=t["context"], target=t["target"])
    if ty == "natural_phrase": ex["situation"] = t["situation"]
    if ty == "hidden_meaning": ex["context"] = t["context"]
    if ty in ("real_document", "real_message", "real_schedule"): ex["question"] = t["question"]
    if ty == "real_document": ex["document"] = {"title": t["title"], "fields": [{"label": a, "value": b} for a, b in t["fields"]]}
    if ty == "real_message": ex["message"] = {"sender": t["sender"], "body": t["body"]}
    if ty == "real_schedule": ex["schedule"] = {"title": t["title"], "rows": [{"day": a, "hours": b} for a, b in t["rows"]]}
    if ty == "real_menu":
        ex.update(menuData=[{"category": a, "item": b, "price": c} for a, b, c in t["items"]], questions=questions(t["questions"], eid))
    return ex


def seconds(L):
    return 10 + 20 * bool(L.get("tip")) + 8 * len(L["words"]) + sum(35 if t.get("type") in TYPED | HEAVY else 18 for t in L["tasks"])


DONE = ["Готово! Ще один крок зроблено.", "Чудово! Ці фрази вже твої.", "Супер! Завтра буде ще легше.", "Молодець! Рухаємось далі."]


def build(L, order=0, topic="", nxt=None):
    lid = L["id"]; sec = lid.rsplit("-", 1)[0]
    words = [{"id": f"{lid}-w{i:02d}", **w} for i, w in enumerate(L["words"], 1)]
    W = [{"id": w["id"], "cs": w["cs"], "uk": w["uk"], "exampleCs": w["exCs"], "exampleUk": w["exUk"], "pronunciationUk": w["say"],
          "level": L["level"], "topic": topic, "lessonId": lid, "tags": [sec, L["level"].lower()]} for w in words]
    ex = [build_task(t, lid, i, words) for i, t in enumerate(L["tasks"], 1)]
    m = max(2, round(seconds(L) / 60)); done = DONE[number(L) % len(DONE)]; tip = L.get("tip")
    B = {
        "id": lid, "sectionId": sec, "level": L["level"], "title": L["title"], "description": L["goal"], "topic": topic,
        "order": order, "xpReward": 10, "estimatedMinutes": m, "isPublished": False, "isLocked": False, "intro": L["goal"],
        "completionMessage": done, "updatedAt": "2026-12-27T00:00:00+01:00", "words": W,
        "startScreen": {"screenType": "lesson_start", "eyebrow": f'{L["level"]} · {topic}', "title": L["title"], "shortDescription": L["goal"],
                        "outcomes": [L["goal"]], "newWords": [w["cs"] for w in words], "exercisesCount": len(ex), "reward": "+10 XP",
                        "estimatedMinutes": m, "button": "Почати урок →"},
        "theoryScreens": [{"id": "theory-1", "screenType": "theory", "order": 1, "title": tip["title"], "text": tip["text"],
                           "examples": tip["examples"], "shortRule": tip["rule"], "button": "Далі →"}] if tip else [],
        "exercises": ex,
        "resultScreen": {"screenType": "lesson_result", "title": "Урок завершено!", "text": done,
                         "nowYouKnow": [f'{w["cs"]}: {w["uk"]}' for w in words] or [L["goal"]],
                         "newWordsCount": len(words), "exercisesCompleted": len(ex), "xpReward": 10, "mistakesMessage": "Повторити помилки",
                         "buttons": ["Продовжити", "Пройти ще раз", "Повторити помилки"], **({"nextLesson": nxt} if nxt else {})},
        "localization": {"uiLanguages": ["uk"], "targetLanguage": CONF["language"], "fallbackUiLanguage": "uk"}}
    if words:  # без wordId: иначе приложение теряет подсказку произношения
        B["wordsScreen"] = {"screenType": "lesson_words", "title": "Нові слова й фрази", "subtitle": "Поглянь на приклади: далі вони будуть у вправах.",
                            "items": [{"cs": w["cs"], "uk": w["uk"], "pronunciationUk": w["say"], "exampleCs": w["exCs"], "exampleUk": w["exUk"]} for w in words],
                            "button": "До вправ →"}
    return B


# ---------- проверки ----------
def strings(o, path=""):
    if isinstance(o, str): yield path, o
    elif isinstance(o, dict):
        for k, v in o.items():
            yield from strings(k, path + ".key") if path.endswith("groups") else ()
            yield from strings(v, f"{path}.{k}")
    elif isinstance(o, list):
        for i, v in enumerate(o): yield from strings(v, f"{path}[{i}]")


def mentions(word, text):
    """Слово встречается в любой форме: сравнение по основе без диакритики."""
    hay = [fold(w) for w in WORD.findall(text)]
    parts = [fold(w) for w in WORD.findall(word)]
    big = [p for p in parts if len(p) > 3] or parts
    return any(any(h.startswith(p[:max(3, len(p) - 2)]) if len(p) > 3 else h == p for h in hay) for p in big)


def check_choice(t, where, E):
    r, w = as_list(t["right"]), t["wrong"]
    al = r + w
    if t.get("type") == "multiple_select":
        if not 2 <= len(r) <= 4 or len(w) < 2: E(where, "multiple_select: 2-4 верных и минимум 2 неверных")
    elif len(r) != 1 or not 2 <= len(w) <= 3: E(where, "нужен ровно 1 верный и 2-3 неверных варианта")
    if len({norm(str(x)) for x in al}) != len(al): E(where, "варианты повторяются")
    if len({bool(CYR.search(x)) for x in al}) > 1: E(where, "варианты на разных языках: язык выдаёт ответ")
    if any(re.search(r"усі (варіанти|відповіді)|жоден з", x.lower()) for x in al): E(where, "запрещены «усі варіанти» и «жоден з»")


def check(L, earlier=None):
    """earlier: слова всех предыдущих уроков курса; None, если проверять повторение не нужно."""
    errs = []
    E = lambda w, m: errs.append(f"{w}: {m}")
    miss = [k for k in ("title", "goal", "words", "tasks", "repeat") if k not in L]
    if miss: return [f"нет полей: {', '.join(miss)}"]
    extra = set(L) - {"id", "level", "title", "goal", "words", "tasks", "repeat", "tip", "allowSlovak"}
    if extra: E("урок", f"лишние поля: {', '.join(sorted(extra))}")
    lv, mix, T = L["level"], is_mix(L), L["tasks"]
    if not 3 <= len(L["title"]) <= 45: E("title", "3-45 знаков")
    if not 10 <= len(L["goal"]) <= 110: E("goal", "10-110 знаков: что ученик сможет сделать")
    if mix and L["words"]: E("words", "в уроках 3, 6, 9, 10 новых слов нет")
    if not mix and not 4 <= len(L["words"]) <= 6: E("words", "нужно 4-6 новых слов")
    if not mix and lv in ("A0", "A1", "A2") and not any(" " in w.get("cs", "") for w in L["words"]): E("words", "хотя бы одна готовая фраза, а не только отдельные слова")
    lo, hi = (7, 9) if mix else (6, 8)
    if not lo <= len(T) <= hi: E("tasks", f"нужно {lo}-{hi} заданий, сейчас {len(T)}")
    blob = [json.dumps(t, ensure_ascii=False) for t in T]
    if L.get("tip"):
        t = L["tip"]
        for k in ("title", "text", "examples", "rule"):
            if not t.get(k): E("tip", f"нет {k}")
        if len(t.get("text", "")) > 220: E("tip", "текст до 220 знаков")
        if not 2 <= len(t.get("examples", [])) <= 3: E("tip", "2-3 примера")
    for w in L["words"]:
        c = w.get("cs", "?")
        for k in ("cs", "uk", "say", "exCs", "exUk"):
            if not w.get(k): E(f"слово {c}", f"нет {k}")
        if re.search(r"[,;/()]", w.get("uk", "")): E(f"слово {c}", "uk: только один перевод, без запятых и скобок")
        if not mentions(c, w.get("exCs", "")): E(f"слово {c}", "примера с этим словом нет")
        n = sum(mentions(c, b) for b in blob)
        if n < 2: E(f"слово {c}", f"встречается в {n} заданиях, нужно минимум 2")
    need = 6 if mix else 2
    if earlier is not None:
        need = min(need, len(earlier))
        if len(set(L["repeat"])) < need: E("repeat", f"повтори минимум {need} слов из прошлых уроков")
        for c in L["repeat"]:
            if norm(c) not in earlier: E("repeat", f"«{c}» раньше не вводилось")
            elif not any(mentions(c, b) for b in blob): E("repeat", f"«{c}» нет ни в одном задании")
    if seconds(L) > (330 if lv in ("A0", "A1", "A2") else 390): E("урок", f"слишком длинный: около {round(seconds(L) / 60, 1)} мин. Убери тяжёлое задание")
    typed, seq, longest, choice_n, tf = 0, [], 0, 0, []
    for i, t in enumerate(T, 1):
        ty = t.get("type"); at = f"ex{i:02d} {ty}"
        if ty not in MIN_LEVEL: E(at, "неизвестный тип"); continue
        seq.append(ty)
        if LEVELS.index(lv) < LEVELS.index(MIN_LEVEL[ty]): E(at, f"разрешён только с {MIN_LEVEL[ty]}")
        spec = FIELDS[ty].split(); req = [f for f in spec if f[0] != "?"] + ["instruction", "why"]
        ok = {f.lstrip("?") for f in spec} | {"type", "instruction", "why"}
        bad = [f for f in req if f not in t or t[f] in ("", [], {}, None)]
        if bad: E(at, f"нет полей: {', '.join(bad)}"); continue
        if set(t) - ok: E(at, f"лишние поля: {', '.join(set(t) - ok)}")
        if not CYR.search(t["instruction"]): E(at, "инструкция должна быть на украинском")
        if not 10 <= len(t["why"]) <= 160 or not CYR.search(t["why"]): E(at, "why: 10-160 знаков, на украинском")
        typed += ty in TYPED
        if ty in CHOICE:
            check_choice(t, at, E)
            if ty != "multiple_select":
                choice_n += 1; longest += len(as_list(t["right"])[0]) > max(map(len, t["wrong"]))
        if ty in UK_OPTIONS and not CYR.search(as_list(t["right"])[0]): E(at, "варианты должны быть на украинском")
        if ty == "natural_phrase" and CYR.search(as_list(t["right"])[0]): E(at, f"варианты должны быть {ON_LANG}")
        if ty == "true_false":
            if not isinstance(t["answer"], bool): E(at, "answer: true или false")
            tf.append(t["answer"])
        if ty == "true_false_list" and not 3 <= len(t["true"]) + len(t["false"]) <= 5: E(at, "нужно 3-5 утверждений")
        if ty == "fill_blank":
            if t["sentence"].count("___") != 1 or "____" in t["sentence"]: E(at, "в предложении ровно один пропуск ___")
        if ty in ("fill_blank", "correct_error", "transformation"):
            a = t["answers"]
            if len(a) > 3: E(at, "больше 3 ответов: задание слишком открытое, сузь его")
            if len({norm(x) for x in a}) != len(a): E(at, "ответы отличаются только регистром или . ! ? (приложение это не различает)")
            if any(CYR.search(x) for x in a): E(at, f"ответ должен быть {ON_LANG}")
            if lv == "A0" and not all(x.isascii() for x in a): E(at, f"A0: набирать только слова без {CONF['specialLetters']}: такой клавиатуры у новичка ещё нет. Знаки тренируй выбором")
            if any("," in x for x in a) and not re.search(r"ком[аиоу]", t["instruction"]): E(at, "запятая в набираемом ответе: приложение требует её точно, перефразируй")
            if ty == "fill_blank" and any(len(x.split()) > 3 for x in a): E(at, "в пропуск не больше 3 слов")
            if ty != "fill_blank" and any(len(x.split()) > 9 for x in a): E(at, "набирать не больше 9 слов")
            src = t.get("source") or (t["sentence"] if ty == "correct_error" else None)
            if src and norm(src) in {norm(x) for x in a}: E(at, "исходная фраза совпадает с ответом: задание нерешаемо")
        if ty == "dropdown_blank":
            bl = brackets(t["sentence"])
            if not 1 <= len(bl) <= 3: E(at, "нужно 1-3 пропуска [верно|неверно|неверно]")
            for b in bl:
                v = [x.strip() for x in b.split("|")]
                if not 2 <= len(v) <= 4 or len(set(v)) != len(v) or "=" in b: E(at, f"плохой пропуск [{b}]")
        if ty == "cloze_text":
            if not 2 <= len(braces(t["text"])) <= 4: E(at, "нужно 2-4 пропуска {ответ}")
        if ty == "word_bank":
            if not 3 <= len(t["sentences"]) <= 5 or any(len(braces(s)) != 1 for s in t["sentences"]): E(at, "3-5 предложений, в каждом один {ответ}")
            b = [braces(s)[0] for s in t["sentences"] if braces(s)] + t["extra"]
            if len(set(b)) != len(b): E(at, "слова в банке повторяются")
            if not 1 <= len(t["extra"]) <= 3: E(at, "нужно 1-3 лишних слова")
        if ty == "drag_to_category":
            g = t["groups"]; al = [x for v in g.values() for x in v]
            if not 2 <= len(g) <= 3 or not 5 <= len(al) <= 9: E(at, "2-3 группы, всего 5-9 карточек")
            if len(set(al)) != len(al): E(at, "карточка попала в две группы")
            if any(":" in k or re.fullmatch(r"[a-zA-Z]?\d+", k) for k in g): E(at, "название группы: понятный текст без двоеточия, его видит ученик")
        if ty == "matching":
            a, b = [x[0] for x in t["pairs"]], [x[1] for x in t["pairs"]]
            if not 4 <= len(a) <= 6: E(at, "нужно 4-6 пар")
            if len(set(a)) != len(a) or len({norm(x) for x in b}) != len(b): E(at, "одинаковые карточки: два верных решения")
        if ty == "sentence_builder":
            n = len(tokens(t["sentence"])); first = tokens(t["sentence"])[0].strip(",.!?")
            if not 3 <= n <= 9: E(at, "нужно 3-9 слов")
            if first not in t["context"] + t["instruction"]: E(at, f"порядок слов свободный: назови в context первое слово «{first}»")
        if ty == "dialogue_order" and not 3 <= len(t["lines"]) <= 5: E(at, "нужно 3-5 реплик")
        if ty == "branching_dialogue":
            if not 3 <= len(t["steps"]) <= 5: E(at, "нужно 3-5 шагов")
            for s in t["steps"]:
                if not all(s.get(k) for k in ("speaker", "cs", "right", "wrong")): E(at, "в шаге нужны speaker, cs, right, wrong"); continue
                check_choice(s, at, E)
        if ty == "find_error":
            b = brackets(t["sentence"])
            if len(b) != 1 or b[0].count(">") != 1: E(at, "ровно одна отметка [ошибка>верно]")
            else:
                x, y = [q.strip() for q in b[0].split(">")]
                plain = re.sub(r"\[[^\]]+\]", x, t["sentence"])
                if " " in x or " " in y: E(at, "ошибка и исправление: по одному слову")
                if norm(x) == norm(y): E(at, "ошибка совпадает с исправлением")
                if [norm(q) for q in plain.split()].count(norm(x)) != 1: E(at, "слово с ошибкой должно стоять один раз и не перед запятой")
        if ty in ("reading_comprehension", "real_menu"):
            if not 2 <= len(t["questions"]) <= 4: E(at, "нужно 2-4 вопроса")
            for q in t["questions"]:
                if not all(q.get(k) for k in ("q", "right", "wrong")): E(at, "в вопросе нужны q, right, wrong"); continue
                check_choice(q, at, E)
        if ty == "meaning_in_context" and t["target"] not in t["context"]: E(at, "target должен дословно стоять в context")
        body = t.get("text") or t.get("body") or t.get("context")
        if isinstance(body, str) and len(body) > TEXT[lv]: E(at, f"текст слишком длинный для {lv}: до {TEXT[lv]} знаков")
    if typed > MAX_TYPED[lv]: E("tasks", f"набирать руками {typed} раз, для {lv} максимум {MAX_TYPED[lv]}")
    c = collections.Counter(seq)
    for k, n in c.items():
        if n > 2: E("tasks", f"{k} повторяется {n} раза, максимум 2")
    if len(c) < 5: E("tasks", f"разных типов {len(c)}, нужно минимум 5")
    if sum(c[k] for k in HEAVY) > 2: E("tasks", "длинных заданий максимум 2")
    if number(L) == 9 and sum(c[k] for k in REAL) < 2: E("tasks", "урок 9 про жизнь: минимум 2 задания real_*")
    for a, b in zip(seq, seq[1:]):
        if a == b: E("tasks", f"два {a} подряд")
    if seq and seq[0] in TYPED: E("tasks", "урок не начинается с ввода: сначала узнавание")
    if choice_n >= 4 and longest / choice_n > 0.6: E("tasks", f"верный вариант самый длинный в {longest} из {choice_n}: ответ угадывается по длине")
    if len(tf) >= 2 and len(set(tf)) == 1: E("tasks", "все true_false с одинаковым ответом")
    allow = {w.lower() for w in L.get("allowSlovak", [])}
    for path, s in strings({k: v for k, v in L.items() if k not in ("id", "level", "allowSlovak")}):
        if path.endswith(".type"): continue
        if lv[0] != "C" and CYR.search(s) and SCHOOL.search(s) and (lv in ("A0", "A1") or not path.startswith(".tip")):
            E(path, f"школьный термин «{SCHOOL.search(s).group(0).strip()}»: " + ("в A0-A1 грамматику не называем" if lv in ("A0", "A1") else "только в tip"))
        for w in WORD.findall(s):
            lw = w.lower()
            if CYR.search(w):
                if re.search(r"[ыэъёЫЭЪЁ]", w): E(path, f"русская буква в слове «{w}»")
                if re.search(r"[a-zA-Z]", w): E(path, f"латиница внутри кириллицы: «{w}»")
            elif lw not in allow and (lw in FOREIGN_WORDS or FOREIGN_LETTERS.search(lw)): E(path, f"слово другого языка «{w}»")
        if s != s.strip() or "  " in s: E(path, "лишние пробелы")
    return errs


def load(f):
    try: return json.loads(Path(f).read_text("utf-8")), None
    except Exception as e: return None, f"битый JSON: {e}"


def vocabulary(upto=None):
    """Все введённые слова по порядку плана: слово -> id урока."""
    out = {}
    for u in find([]):
        if u["id"] == upto: break
        for L in read_unit(u)[0]:
            for w in L.get("words", []): out.setdefault(norm(w.get("cs", "")), L["id"])
    return out


def check_units(units):
    """id юнита -> список ошибок. Повторы слов и заданий ищутся по всему курсу."""
    want = {u["id"] for u in units}; out = collections.defaultdict(list); earlier, sigs = {}, {}
    for u in find([]):
        ls, e = read_unit(u); O = out[u["id"]]
        if e: O.append(e)
        seqs, titles, kinds, typed, tips = {}, {}, set(), 0, 0
        for L in ls:
            n = L["id"][-3:]
            try: O += [f"{n} {x}" for x in check(L, earlier)] if u["id"] in want else []
            except (KeyError, TypeError, IndexError, AttributeError) as x: O.append(f"{n} неверная структура: {type(x).__name__} {x}"); continue
            q = tuple(t.get("type") for t in L.get("tasks", []))
            if q in seqs: O.append(f"{n} порядок типов точь-в-точь как в {seqs[q]}")
            seqs.setdefault(q, n); kinds |= set(q); typed += sum(k in TYPED for k in q); tips += bool(L.get("tip"))
            if L.get("title") in titles: O.append(f"{n} название как в {titles[L['title']]}")
            titles[L.get("title")] = n
            for w in L.get("words", []):
                c = norm(w.get("cs", ""))
                if c in earlier: O.append(f"{n} слово «{c}» уже введено в {earlier[c]}: замени новым или поставь в repeat")
                earlier.setdefault(c, L["id"])
            for i, t in enumerate(L.get("tasks", []), 1):
                g = norm(json.dumps({a: b for a, b in t.items() if a not in ("instruction", "why")}, ensure_ascii=False, sort_keys=True))
                if g in sigs: O.append(f"{n} ex{i:02d}: такое же задание уже есть в {sigs[g]}")
                sigs.setdefault(g, f"{L['id']} ex{i:02d}")
        if ls:
            if len(kinds) < 12: O.append(f"в юните {len(kinds)} типов заданий, нужно минимум 12")
            lim = {"A0": 2, "A1": 2, "A2": 3}.get(u["level"], 4)
            if tips > lim: O.append(f"подсказок tip {tips}, для {u['level']} максимум {lim}")
            if typed < 3: O.append(f"заданий с вводом {typed}, нужно минимум 3 на юнит")
    return {k: v for k, v in out.items() if k in want}


def cmd_check(args):
    units = find(args); R = check_units(units); bad = 0
    for u in units:
        if R.get(u["id"]): bad += 1; print(f"\n✗ {u['id']}"); [print("   ", m) for m in R[u["id"]]]
    print(f"\nЮнитов проверено: {len(units)}, без ошибок: {len(units) - bad}, с ошибками: {bad}")
    return 1 if bad else 0


def cmd_next(args):
    todo = [u for u in plan() if not unit_file(u).exists()][:int(args[0]) if args else 1]
    for u in todo: print(json.dumps(u, ensure_ascii=False))
    return 0


def cmd_taken(args):
    V = vocabulary()
    for w in " ".join(args).split(","):
        w = norm(w)
        if w: print(f"{w}: {V.get(w, 'свободно')}")
    return 0


def public_task(e):
    """Задание так, как его видит ученик, без ключей."""
    drop = {"id", "lessonId", "order", "skill", "explanation", "wordIds", "correctAnswer", "acceptedAnswers", "correctSentence",
            "correctOrder", "errorToken", "correctToken", "successMessage", "extraWords"}
    d = json.loads(json.dumps({k: v for k, v in e.items() if k not in drop}, ensure_ascii=False))
    def strip(o):
        if isinstance(o, dict):
            for k in ("correct", "quality", "next", "category", "acceptedAnswers"):
                if e["type"] == "real_menu" and k == "category": continue
                o.pop(k, None)
            for v in o.values(): strip(v)
        elif isinstance(o, list): [strip(v) for v in o]
    strip(d)
    if e["type"] == "matching":
        d["left"] = [p["left"] for p in e["pairs"]]; d["right"] = shuffled([p["right"] for p in e["pairs"]], e["id"]); d.pop("pairs")
    return d


def key_of(e):
    ty = e["type"]; label = lambda o: o.get("cs", o.get("text"))
    if ty == "multiple_select": return sorted(label(o) for o in e["options"] if o["correct"])
    if ty in CHOICE: return next(label(o) for o in e["options"] if o["correct"])
    if ty == "true_false": return e["correctAnswer"]
    if ty == "true_false_list": return [s["correct"] for s in e["statements"]]
    if ty in ("fill_blank", "correct_error", "transformation"): return {"any": e["acceptedAnswers"]}
    if ty == "dropdown_blank": return [p["correct"] for p in e["sentenceParts"] if "blankId" in p]
    if ty == "cloze_text": return [{"any": p["acceptedAnswers"]} for p in e["textParts"] if "blankId" in p]
    if ty == "word_bank": return [i["correct"] for i in e["items"]]
    if ty == "drag_to_category": return {i["cs"]: i["category"] for i in e["items"]}
    if ty == "matching": return {p["left"]: p["right"] for p in e["pairs"]}
    if ty == "sentence_builder": return e["correctSentence"]
    if ty == "dialogue_order": return e["correctOrder"]
    if ty == "branching_dialogue": return [next(c["cs"] for c in n["choices"] if c["quality"] == "best") for n in e["nodes"].values()]
    if ty == "find_error": return e["errorToken"]
    return [next(label(o) for o in q["options"] if o["correct"]) for q in e["questions"]]


def same(k, a):
    if isinstance(k, dict) and set(k) == {"any"}: return isinstance(a, str) and norm(a) in map(norm, k["any"])
    if isinstance(k, dict): return isinstance(a, dict) and set(k) == set(a) and all(same(k[x], a[x]) for x in k)
    if isinstance(k, list): return isinstance(a, list) and len(k) == len(a) and all(map(same, k, a))
    if isinstance(k, bool): return a is k
    return isinstance(a, str) and norm(k) == norm(a)


def digest(L): return hashlib.sha256(json.dumps(L["tasks"], ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]


def need_blind(L): return number(L) in BLIND or L["level"][0] == "C"


def print_blind(L):
    B = build(L); T = {f"ex{x['order']:02d}": public_task(x) for x in B["exercises"]}
    print(json.dumps({"lesson": L["id"][-2:], "digest": digest(L), "tasks": T}, ensure_ascii=False))


def cmd_blind(args):
    if not args: sys.exit("Укажи юнит")
    for u in find(args):
        for L in read_unit(u)[0]:
            if need_blind(L): print_blind(L)
    return 0


def compare_lesson(L, R):
    """R: содержимое файла review для юнита."""
    r = R.get(L["id"][-2:])
    if not r: return ["нет слепого решения"]
    if r.get("digest") != digest(L): return ["урок изменён после слепого решения: реши заново"]
    out, A, D = [], r.get("answers", {}), r.get("doubts", {})
    for x in build(L)["exercises"]:
        k, v = f"ex{x['order']:02d}", key_of(x); a = A.get(k)
        if x["type"] == "multiple_select" and isinstance(a, list): a = sorted(a)
        if a is None: out.append(f"{k}: нет ответа")
        elif not same(v, a): out.append(f"{k}: ключ {json.dumps(v, ensure_ascii=False)}, решение {json.dumps(a, ensure_ascii=False)}")
        if D.get(k): out.append(f"{k}: сомнение: {D[k]}")
    return out


def compare_unit(u, ls=None, folder="", need=need_blind):
    f = ROOT / "review" / folder / f"{u['id']}.json"
    R = load(f)[0] or {} if f.exists() else {}
    return [f"{L['id'][-3:]} {m}" for L in (ls or read_unit(u)[0]) if need(L) for m in compare_lesson(L, R)]


def cmd_compare(args):
    units = find(args); bad = 0
    for u in units:
        o = compare_unit(u)
        if o: bad += 1; print(f"\n✗ {u['id']}"); [print("   ", m) for m in o]
    print(f"\nЮнитов сверено: {len(units)}, совпало полностью: {len(units) - bad}")
    return 1 if bad else 0


def cmd_status(args):
    P = plan(); R = check_units(find([])); T = collections.Counter(); D = collections.Counter()
    for u in P:
        T[u["level"]] += 1
        if unit_file(u).exists():
            e = R.get(u["id"], []) + compare_unit(u)
            if e: print(f"{u['id']}: не готов, замечаний {len(e)}")
            else: D[u["level"]] += 1
    for lv in LEVELS: print(f"{lv}: готово {D[lv] * 10} из {T[lv] * 10} уроков")
    print(f"Всего: {sum(D.values()) * 10} из {len(P) * 10}. Слов введено: {len(vocabulary())}")
    return 0


def to_app(o):
    """Приложение хранит текст изучаемого языка в полях sk / exampleSk."""
    if isinstance(o, dict): return {{"cs": "sk", "exampleCs": "exampleSk"}.get(k, k): to_app(v) for k, v in o.items()}
    return [to_app(x) for x in o] if isinstance(o, list) else o


def write_dist(folder, lv, ready):
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob(f"{lv}_*.json"): old.unlink()
    for k in range(0, len(ready), 100):  # админка принимает до 100 уроков за раз
        (folder / f"{lv}_{k // 100 + 1:02d}.json").write_text(json.dumps(ready[k:k + 100], ensure_ascii=False), "utf-8")


if __name__ == "__main__":
    cmds = {"check": cmd_check, "blind": cmd_blind, "compare": cmd_compare, "status": cmd_status, "next": cmd_next, "taken": cmd_taken}
    if len(sys.argv) < 2 or sys.argv[1] not in cmds: sys.exit(__doc__)
    sys.exit(cmds[sys.argv[1]](sys.argv[2:]))
