#!/usr/bin/env python3
"""Собирает готовые уроки курсов для приложения: courses/<язык>/dist/.

  python3 courses/tools/pack.py [cs pl de]           собрать
  python3 courses/tools/pack.py --check [cs pl de]   проверить, что dist/ соответствует исходникам

Один уровень = один файл <уровень>.jsonl.gz, строка = урок сразу на всех языках объяснений.
manifest.json перечисляет уроки по уровням. Юнит с ошибкой формата в сборку не попадает и роняет команду.
Слепая проверка (review/) сборку не останавливает: сколько юнитов её прошли, показывает итог.
"""
import functools, gzip, hashlib, io, json, os, subprocess, sys
from pathlib import Path

COURSES = Path(__file__).resolve().parents[1]


def build(app):
    """Запускается отдельным процессом на курс: инструменты читают настройки языка при импорте."""
    sys.path.insert(0, str(COURSES / "tools"))
    import course as c, i18n as m
    # Исходники за время сборки не меняются, а проверка каждого юнита читает весь курс.
    for name in ('load', 'plan', 'vocabulary'): setattr(c, name, functools.lru_cache(maxsize=None)(getattr(c, name)))
    reviewed = sum(not c.compare_unit(u) for u in c.find([]))
    c.compare_unit = lambda *a, **k: []
    # Повторы ищутся по всему курсу: проверяем его один раз, а не заново для каждого юнита.
    whole = c.check_units(c.find([])); c.check_units = lambda units: {u["id"]: whole.get(u["id"], []) for u in units}
    levels, bad = {}, []
    for u in c.find([]):
        lessons, why = m.four(u)
        if why: bad.append(f"{u['id']}: {why[0]}")
        levels.setdefault(u["level"], []).extend(lessons)
    if bad: sys.exit("Ошибки формата:\n  " + "\n  ".join(bad))
    files, manifest = {}, {"app": app, "levels": {}}
    for lv in (x for x in c.LEVELS if x in levels):
        raw = "".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) + "\n" for x in levels[lv]).encode()
        out = io.BytesIO()
        with gzip.GzipFile(fileobj=out, mode="wb", compresslevel=9, mtime=0, filename="") as z: z.write(raw)
        files[f"{lv}.jsonl.gz"] = (raw, out.getvalue())
        manifest["levels"][lv] = {"sha256": hashlib.sha256(raw).hexdigest(), "ids": [x["id"] for x in levels[lv]]}
    return files, manifest, reviewed, len(c.find([]))


def one(app, check):
    files, manifest, reviewed, total = build(app)
    dist = COURSES / app / "dist"; text = json.dumps(manifest, ensure_ascii=False, indent=1) + "\n"
    n = sum(len(v["ids"]) for v in manifest["levels"].values())
    if check:
        ok = (dist / "manifest.json").exists() and (dist / "manifest.json").read_text("utf-8") == text
        # сравниваем содержимое: сжатые байты зависят от версии zlib
        ok = ok and all((dist / f).exists() and gzip.decompress((dist / f).read_bytes()) == raw for f, (raw, _) in files.items())
        if not ok: sys.exit(f"{app}: dist/ устарел. Запусти python3 courses/tools/pack.py {app}")
    else:
        dist.mkdir(exist_ok=True)
        for old in dist.glob("*.jsonl.gz"): old.unlink()
        for f, (_, packed) in files.items(): (dist / f).write_bytes(packed)
        (dist / "manifest.json").write_text(text, "utf-8")
    print(f"{app}: уроков {n}, уровни {', '.join(manifest['levels'])}; слепую проверку прошли юнитов {reviewed} из {total}")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--check"]; check = "--check" in sys.argv
    if os.environ.get("COURSE"): one(os.environ["COURSE"], check); sys.exit(0)
    apps = args or sorted(p.parent.name for p in COURSES.glob("*/course.json"))
    runs = [subprocess.Popen([sys.executable, __file__, *(["--check"] if check else [])], env={**os.environ, "COURSE": a}) for a in apps]
    sys.exit(max(r.wait() for r in runs))
