#!/usr/bin/env python3
"""Photographs the browser test version of a language app for the App Store pictures.

    pip install playwright pillow numpy
    python3 scripts/store/capture.py <site> <app> <language> <out_dir>

<site> must serve /test/<app>/ and the API from a throwaway database: the script registers
a learner there, and DB (path of the SQLite file) lets it give that learner some progress.
Output: 1.png ... 5.png, the raw screens for compose_languages.py.
"""
import json
import os
import sqlite3
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

NAMES = {"uk": "Олена", "ru": "Елена", "en": "Helen", "vi": "Linh"}
STATUS_BAR = 54  # the browser has no iPhone status bar; compose_languages.py draws it


def learner(site, app, lang):
    email = f"store-{app}-{lang}-{int(time.time())}@example.org"
    return email, "Store-Shots-1"


def progress(db, email, app):
    con = sqlite3.connect(db)
    uid = con.execute("SELECT id FROM users WHERE email = ? AND app = ?", (email, app)).fetchone()[0]
    done = [r[0] for r in con.execute("SELECT id FROM lessons WHERE app = ? AND (id LIKE ? OR id LIKE ?) ORDER BY id", (app, f"{app}-a1-%", f"{app}-a0-u00%"))][:310]
    day = time.strftime("%Y-%m-%d")
    con.execute("UPDATE users SET sub_status = 'plus', level = 'A1', free_preview_level = 'A1', ob_done = 1 WHERE id = ?", (uid,))
    con.execute("UPDATE progress SET completed_j = ?, xp_total = 1240, xp_weekly = 180, streak_days = 12, last_prac = ?, coins = 85, xp_daily_j = ? WHERE user_id = ?",
                (json.dumps(done), day, json.dumps({day: 15}), uid))
    con.commit()
    con.close()
    return uid


def main(site, app, lang, out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    base = f"{site}/test/{app}"
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROME") or None, args=["--no-sandbox"])
        context = browser.new_context(viewport={"width": 440, "height": 956 - STATUS_BAR}, device_scale_factor=3, service_workers="block", locale=lang)
        page = context.new_page()
        email, secret = learner(site, app, lang)
        page.goto(f"{base}/register?lang={lang}")
        page.fill("input[type=email]", email)
        page.fill("input[type=password]", secret)
        page.locator("form button[type=submit]").click()
        page.wait_for_url("**/onboarding*")
        page.wait_for_timeout(1500)
        uid = progress(os.environ["DB"], email, app)
        page.goto(f"{base}/app/path")
        page.wait_for_timeout(3500)
        page.screenshot(path=out / "1.png")

        def exercise(lesson, index):
            draft = {"phase": "exercise", "theoryIndex": 0, "index": index, "records": [], "savedAt": int(time.time() * 1000)}
            page.evaluate("([k, v]) => localStorage.setItem(k, v)", [f"slovakgo.lesson-draft:{uid}:{lesson}", json.dumps(draft)])
            page.goto(f"{base}/app/lesson/{lesson}")
            page.wait_for_timeout(2500)

        exercise(f"{app}-a2-u001-l01", 3)
        page.screenshot(path=out / "2.png")
        exercise(f"{app}-a2-u001-l09", 0)
        page.screenshot(path=out / "3.png")
        # A wrong answer on purpose: the picture is about the explanation.
        exercise(f"{app}-a2-u001-l09", 1)
        con = sqlite3.connect(os.environ["DB"])
        data = json.loads(con.execute("SELECT data_json FROM lessons WHERE id = ?", (f"{app}-a2-u001-l09",)).fetchone()[0])
        wrong = next(o for o in data["exercises"][1]["options"] if not o.get("correct"))["text"]
        page.get_by_text(wrong[lang] if isinstance(wrong, dict) else wrong, exact=True).first.click()
        page.locator("main button.btn-primary:enabled").last.click()
        page.wait_for_timeout(1500)
        page.screenshot(path=out / "4.png")
        page.goto(f"{base}/app/vocabulary")
        page.wait_for_timeout(2500)
        page.screenshot(path=out / "5.png")
        browser.close()


if __name__ == "__main__":
    main(*sys.argv[1:5])
