#!/usr/bin/env python3
"""App Store pictures (1320x2868, iPhone 6.9") of a language app, in its own colours.

    python3 scripts/store/compose_languages.py <app> <language> <raw_dir> <out_dir>

<raw_dir> holds 1.png ... 5.png from capture.py. The layout is the one of SlovakGO
(compose_screenshots.py); *...* marks the highlighted words.
"""
import importlib.util
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

import compose_screenshots as base

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("brand_assets", ROOT / "scripts/brand-assets.py")
brand_assets = importlib.util.module_from_spec(spec)
spec.loader.exec_module(brand_assets)

FIRST = {
    "cs": {"uk": "Чеська *для життя*\nз першого слова", "ru": "Чешский *для жизни*\nс первого слова", "en": "Czech *for real life*\nfrom word one", "vi": "Tiếng Séc\n*cho cuộc sống thật*"},
    "pl": {"uk": "Польська *для життя*\nз першого слова", "ru": "Польский *для жизни*\nс первого слова", "en": "Polish *for real life*\nfrom word one"},
    "de": {"uk": "Німецька *для життя*\nз першого слова", "ru": "Немецкий *для жизни*\nс первого слова", "en": "German *for real life*\nfrom word one"},
}
REST = {
    "uk": ["Розмови *вдома,*\nв магазині, на роботі", "Розумій *оголошення*\nй повідомлення", "Помилка?\n*Поясню чому*", "Нові слова\n*з прикладами*"],
    "ru": ["Разговоры *дома,*\nв магазине, на работе", "Понимай *объявления*\nи сообщения", "Ошибка?\n*Объясню почему*", "Новые слова\n*с примерами*"],
    "en": ["Talk *at home,*\nin shops, at work", "Understand *notices*\nand messages", "Wrong answer?\n*See why*", "New words\n*with examples*"],
    "vi": ["Trò chuyện *ở nhà,*\ncửa hàng, chỗ làm", "Hiểu *thông báo*\nvà tin nhắn", "Trả lời sai?\n*Xem lý do*", "Từ mới\n*kèm ví dụ*"],
}
# The mascot speaks the language being learned.
BUBBLES = {
    "cs": ["Ahoj!", "Dobrý den!", "Vítej!", "Nevadí!", "Výborně!"],
    "pl": ["Cześć!", "Dzień dobry!", "Witaj!", "Nic nie szkodzi!", "Świetnie!"],
    "de": ["Hallo!", "Guten Tag!", "Willkommen!", "Kein Problem!", "Super!"],
}


def with_status_bar(shot):
    """Browser pictures have no iPhone status bar: adds one, with the screen's own background."""
    raw = Image.open(shot).convert("RGB")
    height = round(raw.width * 54 / 440)
    out = Image.new("RGB", (raw.width, raw.height + height), raw.getpixel((4, 4)))
    out.paste(raw, (0, height))
    draw = ImageDraw.Draw(out)
    s = raw.width / 440
    draw.text((58 * s, 32 * s), "9:41", font=base.font("Rubik.ttf", round(17 * s), "SemiBold"), fill=base.INK, anchor="mm")
    draw.rounded_rectangle([(220 - 62) * s, 11 * s, (220 + 62) * s, 47 * s], radius=18 * s, fill="black")
    draw.rounded_rectangle([370 * s, 26 * s, 394 * s, 38 * s], radius=4 * s, outline=base.INK, width=round(1.4 * s))
    draw.rounded_rectangle([372.5 * s, 28.5 * s, 391.5 * s, 35.5 * s], radius=2 * s, fill=base.INK)
    draw.rounded_rectangle([395 * s, 30 * s, 396.6 * s, 34 * s], radius=s, fill=base.INK)
    return out


def main(app, lang, raw_dir, out_dir):
    colors = json.loads((ROOT / "apps/brands.json").read_text("utf-8"))[app]["colors"]
    rgb = brand_assets.rgb
    base.PURPLE_TOP = tuple(round((a * 2 + b) / 3) for a, b in zip(rgb(colors["hero"]), rgb(colors["deep"])))
    base.PURPLE_BOTTOM = rgb(colors["mascot"])
    base.GLOW = tuple(min(255, round(v + (255 - v) * 0.35)) for v in rgb(colors["mascot"]))
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    work = out / ".work"
    work.mkdir(exist_ok=True)
    for name in base.MASCOTS:
        brand_assets.recolour(Image.open(base.ASSETS / name).convert("RGBA"), colors["mascot"]).save(work / name)
    for name in ("Unbounded.ttf", "Rubik.ttf"):
        (work / name).write_bytes((base.ASSETS / name).read_bytes())
    base.ASSETS = work
    base.BUBBLES = BUBBLES[app]
    for i, text in enumerate([FIRST[app][lang], *REST[lang]]):
        shot = work / f"{i + 1}.png"
        with_status_bar(Path(raw_dir) / f"{i + 1}.png").save(shot)
        base.compose(shot, text, i).save(out / f"{i + 1}.jpg", quality=90, subsampling=0, optimize=True)
    for file in work.iterdir():
        file.unlink()
    work.rmdir()


if __name__ == "__main__":
    main(*sys.argv[1:5])
