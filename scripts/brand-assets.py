#!/usr/bin/env python3
"""Draws the pictures of a language app from the SlovakGO ones, in the colours of apps/brands.json.

    pip install pillow numpy
    python3 scripts/brand-assets.py cs        # one app; without arguments, all of them

Writes apps/<id>/public (copied over the web build) and apps/<id>/ios (icon and launch image).
The results are committed: run it again only after changing a colour, letter or mascot.
"""
import colorsys
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
PURPLE = "#6f57e8"


def rgb(color):
    return tuple(int(color[i:i + 2], 16) for i in (1, 3, 5))


def recolour(image, target):
    """Purple turns into `target`; white, yellow and the alpha channel stay. Shades keep their order."""
    rgba = image.convert("RGBA")
    data = np.asarray(rgba).astype(float) / 255
    r, g, b = data[..., 0], data[..., 1], data[..., 2]
    top, low = data[..., :3].max(-1), data[..., :3].min(-1)
    light, chroma = (top + low) / 2, top - low
    safe = np.where(chroma == 0, 1, chroma)
    hue = np.where(top == r, ((g - b) / safe) % 6, np.where(top == g, (b - r) / safe + 2, (r - g) / safe + 4)) / 6
    purple = (chroma > 0.004) & (hue > 0.58) & (hue < 0.80)
    sat = np.where(chroma == 0, 0, chroma / np.maximum(1 - np.abs(2 * light - 1), 1e-6)).clip(0, 1)

    _, from_l, from_s = colorsys.rgb_to_hls(*(v / 255 for v in rgb(PURPLE)))
    to_h, to_l, to_s = colorsys.rgb_to_hls(*(v / 255 for v in rgb(target)))
    new_l = np.where(light < from_l, light * to_l / from_l, to_l + (light - from_l) / (1 - from_l) * (1 - to_l))
    new_s = (sat * to_s / from_s).clip(0, 1)
    c = (1 - np.abs(2 * new_l - 1)) * new_s
    parts = []
    for offset in (0, 8, 4):  # HSL to RGB for one hue
        k = (offset + to_h * 12) % 12
        parts.append(new_l - c / 2 * max(-1, min(k - 3, 9 - k, 1)))
    out = data.copy()
    for i, part in enumerate(parts):
        out[..., i] = np.where(purple, part, out[..., i])
    result = Image.fromarray((out.clip(0, 1) * 255).round().astype("uint8"), "RGBA")
    return result if image.mode == "RGBA" else result.convert("RGB")


def bubble(n):
    """The mascot's speech bubble without its face, as an n x n mask."""
    k = 4 * n / 1024
    big = Image.new("L", (4 * n, 4 * n))
    draw = ImageDraw.Draw(big)
    draw.rounded_rectangle([v * k for v in (186, 186, 838, 796)], radius=205 * k, fill=255)
    big = big.rotate(6, Image.BICUBIC, center=(512 * k, 491 * k))
    ImageDraw.Draw(big).polygon([(x * k, y * k) for x, y in ((258, 700), (262, 768), (196, 884), (372, 800), (420, 700))], fill=255)
    # Blur and cut again: rounds the tip and the corners where the tail joins.
    big = big.filter(ImageFilter.GaussianBlur(13 * k)).point(lambda v: 255 if v > 127 else 0)
    return big.resize((n, n), Image.LANCZOS)


def icon(brand):
    n = 1024
    main, deep = np.array(rgb(brand["colors"]["main"]), float), np.array(rgb(brand["colors"]["deep"]), float)
    lit = main + (255 - main) * 0.14
    shade = main + (deep - main) * 0.45
    ramp = np.linspace(0, 1, n)[:, None]
    column = lit * (1 - ramp) + shade * ramp
    image = Image.fromarray(np.repeat(column[:, None, :], n, axis=1).round().astype("uint8"), "RGB")

    mask = bubble(n)
    shadow = Image.new("L", (n, n))
    shadow.paste(mask, (4, 18))
    shadow = shadow.filter(ImageFilter.GaussianBlur(22)).point(lambda v: int(v * 0.38))
    image.paste(Image.new("RGB", (n, n), tuple(int(v) for v in deep)), (0, 0), shadow)
    image.paste(Image.new("RGB", (n, n), "white"), (0, 0), mask)

    font = ImageFont.truetype(str(ROOT / "scripts/store/assets/Rubik.ttf"), 470)
    font.set_variation_by_axes([800])
    letter = Image.new("L", (n, n))
    draw = ImageDraw.Draw(letter)
    left, top, right, bottom = draw.textbbox((0, 0), brand["letter"], font=font)
    centre = (512, 488)
    draw.text((centre[0] - (left + right) / 2, centre[1] - (top + bottom) / 2), brand["letter"], font=font, fill=255)
    letter = letter.rotate(6, Image.BICUBIC, center=centre)
    image.paste(Image.new("RGB", (n, n), tuple(int(v) for v in main)), (0, 0), letter)
    return image


def splash(brand):
    n = 2732
    image = Image.new("RGB", (n, n), rgb(brand["colors"]["hero"]))
    mascot = recolour(Image.open(ROOT / "public/brand/mascot-white.png").convert("RGBA"), brand["colors"]["hero"])
    width = 560
    mascot = mascot.resize((width, round(width * mascot.height / mascot.width)), Image.LANCZOS)
    image.paste(mascot, ((n - width) // 2, (n - mascot.height) // 2), mascot)
    return image


def build(app, brand):
    out = ROOT / "apps" / app
    (out / "public/brand").mkdir(parents=True, exist_ok=True)
    (out / "ios").mkdir(exist_ok=True)
    # Lighter than the cards the mascot stands on, or its body would vanish.
    for source in [*sorted((ROOT / "public/brand").glob("*.webp")), ROOT / "public/brand-avatar-v1.webp"]:
        recolour(Image.open(source), brand["colors"]["mascot"]).save(out / source.relative_to(ROOT), quality=88, method=6)
    white = recolour(Image.open(ROOT / "public/brand/mascot-white.png").convert("RGBA"), brand["colors"]["hero"])
    white.save(out / "public/brand/mascot-white.png", optimize=True)
    art = icon(brand)
    art.save(out / "ios/AppIcon.png", optimize=True)
    art.resize((180, 180), Image.LANCZOS).save(out / "public/apple-icon.png", optimize=True)
    art.resize((32, 32), Image.LANCZOS).save(out / "public/favicon-32-v1.png", optimize=True)
    art.save(out / "public/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    splash(brand).save(out / "ios/Splash.png", optimize=True)
    print(f"{app}: done")


if __name__ == "__main__":
    brands = json.loads((ROOT / "apps/brands.json").read_text("utf-8"))
    for name in sys.argv[1:] or brands:
        build(name, brands[name])
