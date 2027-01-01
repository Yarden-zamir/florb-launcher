# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools>=4.60"]
# ///
"""Builds the Florb icon pack "Neo minimal" (tick3d neo-brutalism): pack.json and preview.html next to this file.

Run: uv run packs/neo-minimal/make.py
Every app in apps.json (the phone's "Share app list") gets an icon: a drawing from ICONS, else a monogram of its
label on a colour picked from its package name. catalog.mjs draws every other app that Lawnicons knows; run this
script again after a change there, because pack.json names the version of the catalogue. To draw an app, add one line to ICONS. A glyph is a drawing from
GLYPHS, or a monogram ("text", "Ab"). Apps that are not in apps.json get the pack fallback: their own icon, drawn again as a tile.
"""

import base64
import hashlib
import html
import json
import urllib.request
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).parent
FONT_URL = "https://github.com/google/fonts/raw/main/ofl/bricolagegrotesque/BricolageGrotesque%5Bopsz,wdth,wght%5D.ttf"
FONT_CACHE = Path.home() / ".cache" / "florb" / "bricolage.ttf"
HEBREW_URL = "https://github.com/google/fonts/raw/main/ofl/notosanshebrew/NotoSansHebrew%5Bwdth,wght%5D.ttf"
HEBREW_CACHE = Path.home() / ".cache" / "florb" / "hebrew.ttf"

# tick3d tokens (~/.claude/skills/neo-brutalism).
INK = "#000000"
COLORS = {
    "accent": "#6C5CE7", "yellow": "#FFE14D", "green": "#7CFF8A", "pink": "#FF9EB0", "info": "#00B3FF",
    "orange": "#FFB347", "red": "#FF5277", "white": "#FFFFFF", "lilac": "#E4E7FF", "black": "#000000",
}
# A glyph on these tiles is white; on every other tile it is ink.
DARK = {"accent", "black"}
# The colour words of Florb (`fallback.generate`, README) that COLORS has under another name.
WORDS = {"blue": "info", "purple": "accent"}

# Drawings in a 100 × 100 box. `{s}` is the line colour, `{f}` the tile colour (for cut-outs).
GLYPHS = {
    "play": '<path d="M30 18 L82 50 L30 82 Z" fill="{s}"/>',
    "folder": '<path d="M14 30 H42 L50 38 H86 V78 H14 Z" fill="none" stroke="{s}" stroke-width="10" stroke-linejoin="miter"/>',
    "drive": '<path d="M50 16 L88 80 H12 Z" fill="none" stroke="{s}" stroke-width="10" stroke-linejoin="miter"/>',
    "waves": '<path d="M38 30 Q54 50 38 70 M54 20 Q78 50 54 80" fill="none" stroke="{s}" stroke-width="10"/><circle cx="24" cy="50" r="8" fill="{s}"/>',
    "calc": '<path d="M20 30 H44 M32 18 V42 M58 30 H82 M20 66 L42 84 M42 66 L20 84 M58 64 H82 M58 80 H82" stroke="{s}" stroke-width="9" fill="none"/>',
    "cat": '<path d="M18 86 V38 L18 14 L40 32 H60 L82 14 V86 Z" fill="{s}"/><circle cx="37" cy="56" r="6" fill="{f}"/><circle cx="63" cy="56" r="6" fill="{f}"/>',
    "cross": '<path d="M38 14 H62 V38 H86 V62 H62 V86 H38 V62 H14 V38 H38 Z" fill="{s}"/>',
    "cart": '<path d="M10 22 H24 L34 66 H78 L86 36 H28" fill="none" stroke="{s}" stroke-width="10" stroke-linejoin="miter"/><circle cx="40" cy="82" r="7" fill="{s}"/><circle cx="72" cy="82" r="7" fill="{s}"/>',
    "cutlery": '<path d="M30 14 V86 M18 14 V38 Q18 48 30 48 Q42 48 42 38 V14 M70 86 V14 Q84 24 84 50 H70" fill="none" stroke="{s}" stroke-width="9"/>',
    "asterisk": '<path d="M50 14 V86 M19 32 L81 68 M19 68 L81 32" stroke="{s}" stroke-width="12" fill="none"/>',
    "key": '<circle cx="32" cy="50" r="17" fill="none" stroke="{s}" stroke-width="10"/><path d="M49 50 H88 M74 50 V68 M86 50 V64" stroke="{s}" stroke-width="10" fill="none"/>',
    "doc": '<path d="M22 10 H62 L80 28 V90 H22 Z" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/><path d="M34 44 H68 M34 58 H68 M34 72 H56" stroke="{s}" stroke-width="8"/>',
    "burst": '<path d="M50 10 V90 M10 50 H90 M22 22 L78 78 M22 78 L78 22" stroke="{s}" stroke-width="10" fill="none"/>',
    "hexagon": '<path d="M50 12 L83 31 V69 L50 88 L17 69 V31 Z" fill="none" stroke="{s}" stroke-width="10" stroke-linejoin="miter"/><circle cx="50" cy="50" r="9" fill="{s}"/>',
    "burst-duo": '<path d="M34 6 V62 M6 34 H62 M14 14 L54 54 M14 54 L54 14" stroke="{s}" stroke-width="8" fill="none"/><path d="M74 54 V94 M54 74 H94 M60 60 L88 88 M60 88 L88 60" stroke="{s}" stroke-width="7" fill="none"/>',
    "spark": '<path d="M50 8 Q54 46 92 50 Q54 54 50 92 Q46 54 8 50 Q46 46 50 8 Z" fill="{s}"/>',
    "board": '<rect x="14" y="14" width="72" height="72" fill="none" stroke="{s}" stroke-width="9"/><rect x="26" y="26" width="18" height="44" fill="{s}"/><rect x="56" y="26" width="18" height="28" fill="{s}"/>',
    "grid": '<path d="M16 16 H84 V84 H16 Z M16 39 H84 M16 61 H84 M43 16 V84" fill="none" stroke="{s}" stroke-width="8"/>',
    "slide": '<rect x="12" y="22" width="76" height="50" fill="none" stroke="{s}" stroke-width="9"/><path d="M50 72 V88 M34 88 H66" stroke="{s}" stroke-width="9"/><rect x="26" y="36" width="26" height="22" fill="{s}"/>',
    "bulb": '<path d="M36 64 Q20 52 20 38 A30 30 0 0 1 80 38 Q80 52 64 64 Z" fill="{s}"/><path d="M38 76 H62 M42 88 H58" stroke="{s}" stroke-width="8"/>',
    "diamond": '<path d="M50 10 L90 50 L50 90 L10 50 Z" fill="{s}"/><path d="M50 32 L68 50 L50 68 L32 50 Z" fill="{f}"/>',
    "bomb": '<circle cx="44" cy="58" r="30" fill="{s}"/><path d="M62 30 L72 20 Q80 12 88 18" fill="none" stroke="{s}" stroke-width="8"/><path d="M86 6 V14 M94 18 H86" stroke="{s}" stroke-width="5"/>',
    "pad": '<path d="M10 40 Q10 24 26 24 H74 Q90 24 90 40 L94 70 Q96 84 82 82 L68 70 H32 L18 82 Q4 84 6 70 Z" fill="{s}"/><circle cx="34" cy="46" r="7" fill="{f}"/><circle cx="66" cy="46" r="7" fill="{f}"/>',
    "hash": '<path d="M38 12 L30 88 M70 12 L62 88 M14 36 H88 M12 64 H86" stroke="{s}" stroke-width="11" fill="none"/>',
    "plane": '<path d="M8 46 L92 12 L74 88 L48 62 Z" fill="{s}"/><path d="M48 62 L92 12" stroke="{f}" stroke-width="6"/>',
    "bubble": '<path d="M12 16 H88 V68 H44 L24 86 V68 H12 Z" fill="none" stroke="{s}" stroke-width="10" stroke-linejoin="miter"/>',
    "bubble-lines": '<path d="M12 12 H88 V64 L70 82 H50 L36 94 V82 H12 Z" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/><path d="M42 30 V50 M64 30 V50" stroke="{s}" stroke-width="9"/>',
    "envelope": '<path d="M10 22 H90 V78 H10 Z M10 22 L50 54 L90 22" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/>',
    "pin": '<path d="M50 92 L24 54 A30 30 0 1 1 76 54 Z" fill="{s}"/><circle cx="50" cy="38" r="11" fill="{f}"/>',
    "smile": '<circle cx="50" cy="50" r="38" fill="none" stroke="{s}" stroke-width="10"/><circle cx="37" cy="42" r="6" fill="{s}"/><circle cx="63" cy="42" r="6" fill="{s}"/><path d="M34 60 Q50 74 66 60" fill="none" stroke="{s}" stroke-width="8"/>',
    "mountain": '<path d="M6 84 L38 26 L56 58 L68 42 L94 84 Z" fill="{s}"/>',
    "chart": '<path d="M12 12 V88 H90" fill="none" stroke="{s}" stroke-width="8"/><path d="M24 70 L44 48 L58 60 L84 26" fill="none" stroke="{s}" stroke-width="10"/>',
    "wallet": '<path d="M12 28 H80 V84 H12 Z" fill="none" stroke="{s}" stroke-width="9"/><path d="M12 28 L64 12 V28" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/><rect x="56" y="48" width="32" height="18" fill="{s}"/>',
    "cube": '<path d="M50 10 L86 30 V70 L50 90 L14 70 V30 Z M14 30 L50 50 L86 30 M50 50 V90" fill="none" stroke="{s}" stroke-width="8" stroke-linejoin="miter"/>',
    "bus": '<rect x="18" y="10" width="64" height="70" fill="none" stroke="{s}" stroke-width="9"/><rect x="28" y="22" width="44" height="26" fill="{s}"/><circle cx="34" cy="64" r="6" fill="{s}"/><circle cx="66" cy="64" r="6" fill="{s}"/><path d="M28 80 V92 M72 80 V92" stroke="{s}" stroke-width="9"/>',
    "train": '<path d="M24 12 H76 V70 H24 Z" fill="none" stroke="{s}" stroke-width="9"/><path d="M24 40 H76" stroke="{s}" stroke-width="7"/><circle cx="36" cy="56" r="5" fill="{s}"/><circle cx="64" cy="56" r="5" fill="{s}"/><path d="M34 72 L22 92 M66 72 L78 92" stroke="{s}" stroke-width="9"/>',
    "scooter": '<path d="M62 14 H74 L82 70 M20 70 H80" fill="none" stroke="{s}" stroke-width="9"/><circle cx="22" cy="76" r="11" fill="{s}"/><circle cx="80" cy="76" r="11" fill="{s}"/>',
    "calendar": '<rect x="12" y="20" width="76" height="68" fill="none" stroke="{s}" stroke-width="9"/><path d="M12 40 H88 M32 10 V28 M68 10 V28" stroke="{s}" stroke-width="9"/><rect x="28" y="54" width="18" height="16" fill="{s}"/>',
    "clock": '<circle cx="50" cy="50" r="38" fill="none" stroke="{s}" stroke-width="10"/><path d="M50 26 V52 H70" fill="none" stroke="{s}" stroke-width="9"/>',
    "tube": '<rect x="8" y="20" width="84" height="60" rx="14" fill="{s}"/><path d="M40 34 L66 50 L40 66 Z" fill="{f}"/>',
    "arcs": '<path d="M20 70 Q20 26 50 26 Q80 26 80 70 M34 70 Q34 42 50 42 Q66 42 66 70" fill="none" stroke="{s}" stroke-width="9"/><circle cx="50" cy="70" r="8" fill="{s}"/>',
    "stream": '<path d="M16 36 Q50 22 84 38 M22 54 Q50 44 78 56 M28 70 Q50 64 72 72" fill="none" stroke="{s}" stroke-width="10"/>',
    "cone": '<path d="M38 12 H62 L84 82 H16 Z" fill="{s}"/><path d="M30 40 H70 M24 62 H76" stroke="{f}" stroke-width="7"/><path d="M8 88 H92" stroke="{s}" stroke-width="8"/>',
    "lens": '<rect x="14" y="14" width="72" height="72" rx="18" fill="none" stroke="{s}" stroke-width="10"/><circle cx="50" cy="50" r="16" fill="none" stroke="{s}" stroke-width="10"/><circle cx="72" cy="28" r="5" fill="{s}"/>',
    "butterfly": '<path d="M50 50 Q30 10 10 20 Q4 46 40 54 Q14 66 26 84 Q44 86 50 58 Q56 86 74 84 Q86 66 60 54 Q96 46 90 20 Q70 10 50 50 Z" fill="{s}"/>',
    "petals": '<path d="M50 50 V14 A18 18 0 0 1 50 50 Z M50 50 H86 A18 18 0 0 1 50 50 Z M50 50 V86 A18 18 0 0 1 50 50 Z M50 50 H14 A18 18 0 0 1 50 50 Z" fill="{s}"/>',
    "camera": '<path d="M10 30 H32 L40 18 H60 L68 30 H90 V82 H10 Z" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/><circle cx="50" cy="56" r="14" fill="{s}"/>',
    "ring": '<circle cx="50" cy="50" r="38" fill="none" stroke="{s}" stroke-width="10"/><circle cx="50" cy="50" r="15" fill="{s}"/>',
    "person": '<circle cx="50" cy="34" r="18" fill="{s}"/><path d="M16 90 Q16 58 50 58 Q84 58 84 90 Z" fill="{s}"/>',
    "gear": '<circle cx="50" cy="50" r="24" fill="none" stroke="{s}" stroke-width="12"/><path d="M50 8 V24 M50 76 V92 M8 50 H24 M76 50 H92 M20 20 L31 31 M69 69 L80 80 M20 80 L31 69 M69 31 L80 20" stroke="{s}" stroke-width="12"/>',
    "sun": '<circle cx="50" cy="50" r="20" fill="{s}"/><path d="M50 6 V20 M50 80 V94 M6 50 H20 M80 50 H94 M19 19 L29 29 M71 71 L81 81 M19 81 L29 71 M71 29 L81 19" stroke="{s}" stroke-width="9"/>',
    "book": '<path d="M50 24 Q30 12 10 18 V82 Q30 76 50 88 Q70 76 90 82 V18 Q70 12 50 24 Z M50 24 V88" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/>',
    "mic": '<rect x="36" y="8" width="28" height="50" rx="14" fill="{s}"/><path d="M22 46 Q22 72 50 72 Q78 72 78 46 M50 72 V90 M34 90 H66" fill="none" stroke="{s}" stroke-width="9"/>',
    "house": '<path d="M10 48 L50 12 L90 48 M22 38 V88 H78 V38" fill="none" stroke="{s}" stroke-width="10" stroke-linejoin="miter"/><rect x="42" y="60" width="16" height="28" fill="{s}"/>',
    "keyboard": '<rect x="8" y="24" width="84" height="52" fill="none" stroke="{s}" stroke-width="8"/><path d="M20 40 H28 M36 40 H44 M52 40 H60 M68 40 H80 M28 62 H72" stroke="{s}" stroke-width="8"/>',
    "cloud": '<path d="M26 78 A18 18 0 0 1 26 42 A24 24 0 0 1 72 36 A20 20 0 0 1 74 78 Z" fill="{s}"/>',
    "wind": '<path d="M8 36 H62 A12 12 0 1 0 50 24 M8 56 H78 A12 12 0 1 1 66 68 M8 76 H40" fill="none" stroke="{s}" stroke-width="9"/>',
    "compass": '<circle cx="50" cy="50" r="38" fill="none" stroke="{s}" stroke-width="9"/><path d="M50 18 L62 50 L50 82 L38 50 Z" fill="{s}"/><circle cx="50" cy="50" r="5" fill="{f}"/>',
    "phone": '<path d="M26 10 L40 24 L32 36 Q42 56 64 68 L76 60 L90 74 L78 90 Q40 84 12 26 Z" fill="{s}"/>',
    # A round chat bubble with its tail at the bottom left, around a small handset: chat, not the dialer.
    "chat-phone": '<path d="M50 9 A41 41 0 1 1 25 82 L8 92 L16 73 A41 41 0 0 1 50 9 Z" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/><g transform="translate(29 29) scale(0.44)"><path d="M26 10 L40 24 L32 36 Q42 56 64 68 L76 60 L90 74 L78 90 Q40 84 12 26 Z" fill="{s}"/></g>',
    # Glyphs for the apps that had a monogram before.
    "map": '<path d="M12 22 L36 12 L64 22 L88 12 V78 L64 88 L36 78 L12 88 Z M36 12 V78 M64 22 V88" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="round"/>',
    "leaf": '<path d="M16 84 Q12 18 86 14 Q88 86 16 84 Z" fill="{s}"/><path d="M22 78 L62 38" stroke="{f}" stroke-width="7"/>',
    "puzzle": '<path d="M8 28 H32 A12 12 0 1 1 56 28 H78 V48 A12 12 0 1 1 78 72 V92 H8 Z" fill="{s}"/>',
    "wrench": '<path d="M20 80 L56 44" stroke="{s}" stroke-width="15" stroke-linecap="round"/><circle cx="62" cy="38" r="22" fill="{s}"/><circle cx="75" cy="25" r="12" fill="{f}"/>',
    "wand": '<path d="M16 84 L54 46" stroke="{s}" stroke-width="11" stroke-linecap="round"/><path d="M68 10 L74 26 L90 32 L74 38 L68 54 L62 38 L46 32 L62 26 Z" fill="{s}"/>',
    "cloche": '<path d="M14 72 A36 36 0 0 1 86 72 Z" fill="{s}"/><path d="M8 82 H92" stroke="{s}" stroke-width="9"/><circle cx="50" cy="28" r="7" fill="{s}"/>',
    "candles": '<path d="M24 12 V88 M50 22 V80 M76 10 V70" stroke="{s}" stroke-width="6"/><rect x="14" y="34" width="20" height="38" fill="{s}"/><rect x="40" y="36" width="20" height="28" fill="{f}" stroke="{s}" stroke-width="7"/><rect x="66" y="20" width="20" height="36" fill="{s}"/>',
    "halves": '<path d="M45 14 A36 36 0 0 0 45 86 Z" fill="{s}"/><path d="M55 14 A36 36 0 0 1 55 86 Z" fill="{s}"/>',
    "box": '<rect x="14" y="20" width="72" height="66" fill="none" stroke="{s}" stroke-width="9"/><path d="M14 40 H86" stroke="{s}" stroke-width="9"/><rect x="40" y="20" width="20" height="34" fill="{s}"/>',
    "signpost": '<path d="M46 10 V92" stroke="{s}" stroke-width="10"/><path d="M14 18 H72 L86 31 L72 44 H14 Z" fill="{s}"/><path d="M86 52 H30 L16 65 L30 78 H86 Z" fill="{s}"/>',
    "sim": '<path d="M22 10 H60 L78 28 V90 H22 Z" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/><rect x="34" y="44" width="32" height="32" fill="{s}"/><path d="M34 60 H66 M50 44 V76" stroke="{f}" stroke-width="4"/>',
    "bank": '<path d="M50 10 L90 34 H10 Z" fill="{s}"/><path d="M22 42 V74 M41 42 V74 M59 42 V74 M78 42 V74" stroke="{s}" stroke-width="9"/><path d="M10 85 H90" stroke="{s}" stroke-width="10"/>',
    "coins": '<rect x="8" y="74" width="50" height="14" rx="7" fill="{s}"/><rect x="14" y="56" width="50" height="14" rx="7" fill="{s}"/><circle cx="66" cy="36" r="24" fill="{s}"/><circle cx="66" cy="36" r="12" fill="none" stroke="{f}" stroke-width="6"/>',
    "bed": '<path d="M14 18 V88 M86 70 V88" stroke="{s}" stroke-width="10"/><rect x="14" y="50" width="72" height="22" fill="{s}"/><rect x="24" y="32" width="24" height="14" rx="4" fill="{s}"/>',
    "topo": '<path d="M28 90 L58 64 L34 40 L58 18" fill="none" stroke="{s}" stroke-width="8"/><circle cx="58" cy="64" r="9" fill="{s}"/><circle cx="34" cy="40" r="9" fill="{s}"/><circle cx="62" cy="16" r="10" fill="{f}" stroke="{s}" stroke-width="8"/>',
    "snowflake": '<path d="M50 90 L50 10 M50 26 L39 15 M50 26 L61 15 M15 70 L85 30 M71 38 L75 23 M71 38 L86 42 M15 30 L85 70 M71 62 L86 58 M71 62 L75 77 M50 74 L61 85 M50 74 L39 85 M29 62 L25 77 M29 62 L14 58 M29 38 L14 42 M29 38 L25 23" fill="none" stroke="{s}" stroke-width="9"/>',
    "magnet": '<path d="M24 12 V50 A26 26 0 0 0 76 50 V12" fill="none" stroke="{s}" stroke-width="18"/><path d="M14 28 H34 M66 28 H86" stroke="{f}" stroke-width="6"/>',
    "vacuum": '<circle cx="50" cy="50" r="40" fill="{s}"/><path d="M14 44 H86" stroke="{f}" stroke-width="6"/><circle cx="50" cy="26" r="8" fill="{f}"/><circle cx="50" cy="68" r="10" fill="none" stroke="{f}" stroke-width="5"/>',
    "swipe": '<rect x="26" y="8" width="48" height="84" rx="8" fill="none" stroke="{s}" stroke-width="9"/><path d="M38 78 H62" stroke="{s}" stroke-width="7"/><path d="M50 64 V28 M36 42 L50 28 L64 42" fill="none" stroke="{s}" stroke-width="9"/>',
    "ticket": '<path d="M10 26 H90 V42 A8 8 0 0 0 90 58 V74 H10 V58 A8 8 0 0 0 10 42 Z" fill="{s}"/><path d="M64 32 V40 M64 46 V54 M64 60 V68" stroke="{f}" stroke-width="5"/>',
    "jet": '<path d="M50 6 Q58 6 58 20 V40 L92 60 V68 L58 58 V78 L70 88 V94 L50 88 L30 94 V88 L42 78 V58 L8 68 V60 L42 40 V20 Q42 6 50 6 Z" fill="{s}" transform="rotate(45 50 50)"/>',
    "gauge": '<path d="M14 66 A36 36 0 0 1 86 66" fill="none" stroke="{s}" stroke-width="10"/><path d="M50 66 L72 38" stroke="{s}" stroke-width="9"/><circle cx="50" cy="66" r="10" fill="{s}"/><path d="M10 82 H90" stroke="{s}" stroke-width="8"/>',
    "search": '<circle cx="42" cy="42" r="26" fill="none" stroke="{s}" stroke-width="11"/><path d="M61 61 L86 86" stroke="{s}" stroke-width="14"/>',
    "bubbles": '<path d="M10 12 H58 V48 H30 L18 60 V48 H10 Z" fill="{s}"/><path d="M42 40 H90 V76 H82 V90 L68 76 H42 Z" fill="{f}" stroke="{s}" stroke-width="8" stroke-linejoin="miter"/>',
    "hourglass": '<path d="M20 10 H80 M20 90 H80" stroke="{s}" stroke-width="9"/><path d="M28 14 H72 Q72 40 50 50 Q72 60 72 86 H28 Q28 60 50 50 Q28 40 28 14 Z" fill="none" stroke="{s}" stroke-width="8"/><path d="M36 84 H64 Q60 68 50 64 Q40 68 36 84 Z" fill="{s}"/>',
    "actioncam": '<rect x="62" y="16" width="18" height="12" fill="{s}"/><rect x="10" y="26" width="80" height="58" rx="6" fill="{s}"/><circle cx="36" cy="55" r="17" fill="{f}"/><circle cx="36" cy="55" r="8" fill="{s}"/><rect x="62" y="36" width="18" height="12" fill="{f}"/>',
    "suitcase": '<path d="M36 30 V16 H64 V30" fill="none" stroke="{s}" stroke-width="8"/><rect x="12" y="30" width="76" height="56" rx="6" fill="{s}"/><path d="M34 30 V86 M66 30 V86" stroke="{f}" stroke-width="6"/>',
    "sword": '<g transform="rotate(45 50 50)"><path d="M50 2 L61 16 V60 H39 V16 Z" fill="{s}"/><rect x="24" y="60" width="52" height="10" fill="{s}"/><rect x="44" y="70" width="12" height="16" fill="{s}"/><circle cx="50" cy="91" r="8" fill="{s}"/></g>',
    "bars": '<rect x="12" y="58" width="20" height="30" fill="{s}"/><rect x="40" y="38" width="20" height="50" fill="{s}"/><rect x="68" y="14" width="20" height="74" fill="{s}"/>',
    "stopwatch": '<circle cx="50" cy="56" r="30" fill="none" stroke="{s}" stroke-width="10"/><path d="M38 10 H62 M50 10 V26 M50 56 L64 40 M76 22 L84 30" stroke="{s}" stroke-width="9"/>',
    "tag": '<path d="M12 12 H50 L90 52 L52 90 L12 50 Z" fill="{s}"/><circle cx="32" cy="32" r="8" fill="{f}"/>',
    "umbrella": '<path d="M8 52 A42 42 0 0 1 92 52 Z" fill="{s}"/><path d="M50 52 V78 A10 10 0 0 1 30 78" fill="none" stroke="{s}" stroke-width="9"/>',
    "badge": '<path d="M36 6 L50 28 L64 6" fill="none" stroke="{s}" stroke-width="8"/><rect x="20" y="28" width="60" height="64" rx="4" fill="{s}"/><circle cx="50" cy="52" r="11" fill="{f}"/><path d="M34 78 H66" stroke="{f}" stroke-width="7"/>',
    "phones": '<rect x="10" y="18" width="30" height="56" rx="5" fill="none" stroke="{s}" stroke-width="8"/><rect x="60" y="26" width="30" height="56" rx="5" fill="{s}"/><path d="M44 50 H56 M49 43 L56 50 L49 57" fill="none" stroke="{s}" stroke-width="6"/>',
    "bookmark": '<path d="M24 10 H76 V90 L50 70 L24 90 Z" fill="{s}"/><path d="M50 24 L55 37 L68 42 L55 47 L50 60 L45 47 L32 42 L45 37 Z" fill="{f}"/>',
    "door": '<path d="M16 90 H84 M26 90 V10 H74 V90" fill="none" stroke="{s}" stroke-width="9"/><path d="M26 12 L60 22 V84 L26 90 Z" fill="{s}"/><circle cx="51" cy="54" r="5" fill="{f}"/>',
    "remote": '<rect x="16" y="52" width="28" height="40" rx="6" fill="{s}"/><circle cx="30" cy="64" r="5" fill="{f}"/><path d="M23 76 H37 M23 84 H37" stroke="{f}" stroke-width="4"/><path d="M34 37 A16 16 0 0 1 45 48 M38 23 A30 30 0 0 1 59 44 M41 9 A44 44 0 0 1 73 41" fill="none" stroke="{s}" stroke-width="8"/>',
    "joystick": '<path d="M50 70 L38 38" stroke="{s}" stroke-width="10"/><circle cx="36" cy="28" r="16" fill="{s}"/><rect x="64" y="58" width="16" height="10" fill="{s}"/><rect x="12" y="68" width="76" height="22" rx="6" fill="{s}"/>',
    "phone-check": '<rect x="24" y="8" width="52" height="84" rx="8" fill="none" stroke="{s}" stroke-width="9"/><path d="M36 50 L46 60 L66 38" fill="none" stroke="{s}" stroke-width="9"/>',
    "peak": '<path d="M50 32 V8" stroke="{s}" stroke-width="6"/><path d="M50 8 H74 L67 15 L74 22 H50 Z" fill="{s}"/><path d="M6 88 L50 30 L94 88 Z" fill="{s}"/>',
    "newspaper": '<rect x="10" y="18" width="80" height="66" fill="none" stroke="{s}" stroke-width="9"/><rect x="22" y="30" width="26" height="22" fill="{s}"/><path d="M56 33 H78 M56 49 H78 M22 66 H78" stroke="{s}" stroke-width="7"/>',
    "brackets": '<path d="M32 24 L10 50 L32 76 M68 24 L90 50 L68 76 M58 16 L42 84" fill="none" stroke="{s}" stroke-width="10"/>',
    "terminal": '<rect x="8" y="16" width="84" height="68" rx="4" fill="{s}"/><path d="M24 36 L38 50 L24 64 M46 66 H72" fill="none" stroke="{f}" stroke-width="8"/>',
    "card": '<rect x="8" y="20" width="84" height="60" rx="8" fill="{s}"/><path d="M8 38 H92" stroke="{f}" stroke-width="9"/><path d="M20 64 H44" stroke="{f}" stroke-width="7"/>',
    "sine": '<path d="M8 50 H92" stroke="{s}" stroke-width="5"/><path d="M10 50 Q20 10 30 50 Q40 90 50 50 Q60 10 70 50 Q80 90 90 50" fill="none" stroke="{s}" stroke-width="9"/>',
    "wave": '<path d="M15 40 V60 M29 28 V72 M43 12 V88 M57 26 V74 M71 18 V82 M85 38 V62" stroke="{s}" stroke-width="9" stroke-linecap="round"/>',
    "note": '<path d="M37 76 V20 L83 12 V68 M37 32 L83 24" fill="none" stroke="{s}" stroke-width="9"/><ellipse cx="27" cy="76" rx="14" ry="11" fill="{s}"/><ellipse cx="73" cy="68" rx="14" ry="11" fill="{s}"/>',
    "synth": '<rect x="8" y="20" width="84" height="60" fill="none" stroke="{s}" stroke-width="8"/><circle cx="28" cy="38" r="7" fill="{s}"/><circle cx="50" cy="38" r="7" fill="{s}"/><path d="M66 38 H80 M8 54 H92 M29 54 V80 M50 54 V80 M71 54 V80" stroke="{s}" stroke-width="7"/>',
    "nespad": '<rect x="6" y="28" width="88" height="46" rx="6" fill="{s}"/><path d="M18 51 H44 M31 38 V64" stroke="{f}" stroke-width="8"/><circle cx="62" cy="56" r="7" fill="{f}"/><circle cx="80" cy="56" r="7" fill="{f}"/>',
    "star": '<path d="M50 11 L61 38 L90 40 L67 59 L75 87 L50 71 L25 87 L33 59 L10 40 L39 38 Z" fill="{s}"/>',
    "apps": '<rect x="14" y="14" width="30" height="30" rx="6" fill="{s}"/><rect x="56" y="14" width="30" height="30" rx="6" fill="{s}"/><rect x="14" y="56" width="30" height="30" rx="6" fill="{s}"/><rect x="60" y="60" width="22" height="22" rx="4" fill="none" stroke="{s}" stroke-width="8"/>',
    "bolt": '<path d="M58 6 L18 56 H46 L38 94 L82 40 H54 Z" fill="{s}"/>',
    "battery": '<rect x="10" y="26" width="70" height="48" rx="6" fill="none" stroke="{s}" stroke-width="9"/><rect x="82" y="40" width="9" height="20" fill="{s}"/><rect x="22" y="38" width="30" height="24" fill="{s}"/>',
    "moon": '<circle cx="46" cy="54" r="36" fill="{s}"/><circle cx="66" cy="36" r="30" fill="{f}"/>',
    "nfc": '<rect x="10" y="10" width="80" height="80" rx="16" fill="none" stroke="{s}" stroke-width="9"/><circle cx="30" cy="50" r="6" fill="{s}"/><path d="M38 38 A16 16 0 0 1 38 62 M46 30 A28 28 0 0 1 46 70 M55 22 A40 40 0 0 1 55 78" fill="none" stroke="{s}" stroke-width="7"/>',
    "tram": '<path d="M36 4 L50 16 L64 4" fill="none" stroke="{s}" stroke-width="6"/><rect x="22" y="18" width="56" height="62" rx="12" fill="none" stroke="{s}" stroke-width="9"/><rect x="32" y="28" width="36" height="22" fill="{s}"/><circle cx="37" cy="65" r="5" fill="{s}"/><circle cx="63" cy="65" r="5" fill="{s}"/><path d="M14 92 H86" stroke="{s}" stroke-width="7"/>',
    "check": '<path d="M12 52 L38 78 L90 22" fill="none" stroke="{s}" stroke-width="15"/>',
    "pie": '<path d="M46 54 V20 A34 34 0 1 0 80 54 Z" fill="{s}"/><path d="M54 46 V12 A34 34 0 0 1 88 46 Z" fill="{s}"/>',
    "ladder": '<path d="M30 8 V92 M70 8 V92 M30 24 H70 M30 44 H70 M30 64 H70 M30 84 H70" stroke="{s}" stroke-width="9"/>',
    "swap": '<path d="M14 34 H80 M64 18 L80 34 L64 50 M86 66 H20 M36 50 L20 66 L36 82" fill="none" stroke="{s}" stroke-width="10"/>',
    "link": '<g transform="rotate(-45 50 50)"><rect x="6" y="36" width="50" height="28" rx="14" fill="none" stroke="{s}" stroke-width="9"/><rect x="44" y="36" width="50" height="28" rx="14" fill="none" stroke="{s}" stroke-width="9"/></g>',
    "passport": '<rect x="20" y="8" width="60" height="84" rx="4" fill="{s}"/><circle cx="50" cy="42" r="17" fill="none" stroke="{f}" stroke-width="6"/><path d="M33 42 H67 M34 74 H66" stroke="{f}" stroke-width="6"/>',
    "gift": '<path d="M50 34 Q30 8 24 24 Q22 34 50 34 Q78 34 76 24 Q70 8 50 34 Z" fill="none" stroke="{s}" stroke-width="7"/><rect x="12" y="34" width="76" height="18" fill="{s}"/><rect x="18" y="56" width="64" height="34" fill="{s}"/><path d="M50 34 V90" stroke="{f}" stroke-width="8"/>',
    "dumbbell": '<path d="M24 50 H76" stroke="{s}" stroke-width="10"/><rect x="18" y="22" width="14" height="56" rx="3" fill="{s}"/><rect x="68" y="22" width="14" height="56" rx="3" fill="{s}"/><rect x="6" y="34" width="10" height="32" rx="3" fill="{s}"/><rect x="84" y="34" width="10" height="32" rx="3" fill="{s}"/>',
    "bike": '<circle cx="25" cy="64" r="17" fill="none" stroke="{s}" stroke-width="8"/><circle cx="75" cy="64" r="17" fill="none" stroke="{s}" stroke-width="8"/><path d="M25 64 H50 L38 36 H68 L50 64 M68 36 L75 64 M30 28 H46 M68 36 L64 24 H76" fill="none" stroke="{s}" stroke-width="7" stroke-linejoin="round"/>',
    "factory": '<path d="M8 90 V48 L30 62 V48 L52 62 V48 L72 62 V16 H88 V90 Z" fill="{s}"/><rect x="18" y="72" width="12" height="10" fill="{f}"/><rect x="40" y="72" width="12" height="10" fill="{f}"/>',
    "car": '<path d="M8 70 V56 L22 52 L34 32 H66 L80 52 L92 56 V70 Z" fill="{s}"/><path d="M39 38 H48 V52 H29 Z M54 38 H63 L72 52 H54 Z" fill="{f}"/><circle cx="28" cy="72" r="12" fill="{s}" stroke="{f}" stroke-width="5"/><circle cx="72" cy="72" r="12" fill="{s}" stroke="{f}" stroke-width="5"/>',
    "shield": '<path d="M50 8 L86 20 V48 Q86 78 50 92 Q14 78 14 48 V20 Z" fill="{s}"/><path d="M34 50 L46 62 L68 38" fill="none" stroke="{f}" stroke-width="9"/>',
    "crosshair": '<circle cx="50" cy="50" r="30" fill="none" stroke="{s}" stroke-width="9"/><path d="M50 6 V30 M50 70 V94 M6 50 H30 M70 50 H94" stroke="{s}" stroke-width="9"/><circle cx="50" cy="50" r="8" fill="{s}"/>',
    "people": '<circle cx="66" cy="32" r="12" fill="{s}"/><path d="M44 80 Q44 54 66 54 Q90 54 90 80 Z" fill="{s}"/><circle cx="36" cy="38" r="15" fill="{s}" stroke="{f}" stroke-width="6"/><path d="M8 90 Q8 60 36 60 Q64 60 64 90 Z" fill="{s}" stroke="{f}" stroke-width="6"/>',
    "chip": '<path d="M36 10 V26 M50 10 V26 M64 10 V26 M36 74 V90 M50 74 V90 M64 74 V90 M10 36 H26 M10 50 H26 M10 64 H26 M74 36 H90 M74 50 H90 M74 64 H90" stroke="{s}" stroke-width="7"/><rect x="24" y="24" width="52" height="52" fill="{s}"/><rect x="38" y="38" width="24" height="24" fill="{f}"/>',
    "upvote": '<path d="M50 8 L88 50 H66 V90 H34 V50 H12 Z" fill="{s}"/>',
    "checklist": '<path d="M10 20 L18 28 L30 14 M10 50 L18 58 L30 44" fill="none" stroke="{s}" stroke-width="7"/><rect x="12" y="74" width="16" height="16" fill="none" stroke="{s}" stroke-width="6"/><path d="M42 22 H90 M42 52 H90 M42 82 H90" stroke="{s}" stroke-width="10"/>',
    "stack": '<path d="M50 12 L90 32 L50 52 L10 32 Z" fill="{s}"/><path d="M10 50 L50 70 L90 50 M10 68 L50 88 L90 68" fill="none" stroke="{s}" stroke-width="9"/>',
    "pot": '<path d="M42 30 Q42 20 50 20 Q58 20 58 30" fill="none" stroke="{s}" stroke-width="7"/><path d="M14 36 H86" stroke="{s}" stroke-width="8"/><path d="M18 46 H82 V78 Q82 88 72 88 H28 Q18 88 18 78 Z" fill="{s}"/><path d="M6 54 H18 M82 54 H94" stroke="{s}" stroke-width="8"/>',
    "server": '<rect x="12" y="12" width="76" height="22" fill="{s}"/><rect x="12" y="39" width="76" height="22" fill="{s}"/><rect x="12" y="66" width="76" height="22" fill="{s}"/><path d="M22 23 H30 M22 50 H30 M22 77 H30 M60 23 H78 M60 50 H78 M60 77 H78" stroke="{f}" stroke-width="5"/>',
    "carabiner": '<g transform="rotate(30 50 50)"><rect x="26" y="8" width="48" height="84" rx="24" fill="none" stroke="{s}" stroke-width="10"/><rect x="66" y="32" width="16" height="30" fill="{f}"/><path d="M64 30 L70 64" stroke="{s}" stroke-width="6"/></g>',
    "shelf": '<rect x="12" y="20" width="14" height="66" fill="{s}"/><rect x="30" y="12" width="16" height="74" fill="{s}"/><rect x="50" y="26" width="14" height="60" fill="{s}"/><path d="M68 30 L80 26 L92 84 L80 86 Z" fill="{s}"/><path d="M6 91 H94" stroke="{s}" stroke-width="6"/>',
    "tent": '<path d="M8 86 L50 14 L92 86 Z" fill="{s}"/><path d="M50 42 L64 86 H36 Z" fill="{f}"/><path d="M4 89 H96" stroke="{s}" stroke-width="6"/>',
    "fox": '<path d="M12 12 L36 30 H64 L88 12 L84 56 L50 90 L16 56 Z" fill="{s}"/><path d="M16 56 L50 64 L84 56 L50 90 Z" fill="{f}"/><circle cx="36" cy="46" r="5" fill="{f}"/><circle cx="64" cy="46" r="5" fill="{f}"/><circle cx="50" cy="82" r="6" fill="{s}"/>',
    "film": '<rect x="22" y="8" width="56" height="84" fill="{s}"/><rect x="36" y="18" width="28" height="28" fill="{f}"/><rect x="36" y="54" width="28" height="28" fill="{f}"/><path d="M29 14 V20 M29 28 V34 M29 42 V48 M29 56 V62 M29 70 V76 M29 82 V88 M71 14 V20 M71 28 V34 M71 42 V48 M71 56 V62 M71 70 V76 M71 82 V88" stroke="{f}" stroke-width="5"/>',
    "popcorn": '<circle cx="26" cy="40" r="13" fill="{s}"/><circle cx="42" cy="26" r="15" fill="{s}"/><circle cx="60" cy="24" r="15" fill="{s}"/><circle cx="75" cy="40" r="13" fill="{s}"/><circle cx="50" cy="40" r="14" fill="{s}"/><path d="M18 50 H82 L73 94 H27 Z" fill="{f}" stroke="{s}" stroke-width="7" stroke-linejoin="miter"/><path d="M38 52 L41 92 M62 52 L59 92" stroke="{s}" stroke-width="7"/>',
    "clapper": '<path d="M10 22 L82 8 L85 22 L13 36 Z" fill="{s}"/><path d="M28 19 L36 31 M50 15 L58 27 M72 11 L78 21" stroke="{f}" stroke-width="6"/><rect x="10" y="40" width="80" height="50" fill="{s}"/><path d="M10 54 H90" stroke="{f}" stroke-width="5"/>',
    "bat": '<path d="M50 36 L42 20 L40 38 Q22 24 4 32 Q16 44 14 64 Q26 54 34 66 Q40 54 50 78 Q60 54 66 66 Q74 54 86 64 Q84 44 96 32 Q78 24 60 38 L58 20 Z" fill="{s}"/>',
    "tower": '<path d="M24 10 H36 V20 H44 V10 H56 V20 H64 V10 H76 V36 L68 44 V90 H32 V44 L24 36 Z" fill="{s}"/><rect x="45" y="52" width="10" height="18" fill="{f}"/>',
    "globe": '<circle cx="50" cy="50" r="38" fill="none" stroke="{s}" stroke-width="9"/><path d="M12 50 H88 M50 12 Q24 50 50 88 Q76 50 50 12" fill="none" stroke="{s}" stroke-width="7"/>',
    "broadcast": '<circle cx="50" cy="50" r="9" fill="{s}"/><path d="M34 34 Q26 50 34 66 M66 34 Q74 50 66 66 M22 22 Q6 50 22 78 M78 22 Q94 50 78 78" fill="none" stroke="{s}" stroke-width="9"/>',
    "hold": '<path d="M14 64 Q6 40 24 30 Q30 12 52 16 Q70 8 82 26 Q96 44 86 66 Q78 88 54 86 Q36 92 24 80 Q16 76 14 64 Z" fill="{s}"/><circle cx="52" cy="50" r="9" fill="{f}"/>',
    "contour": '<path d="M14 54 Q12 20 46 16 Q86 12 88 46 Q90 82 54 86 Q16 88 14 54 Z M30 54 Q28 30 50 30 Q74 30 74 52 Q74 72 52 72 Q32 72 30 54 Z" fill="none" stroke="{s}" stroke-width="8"/><circle cx="52" cy="51" r="8" fill="{s}"/>',
    "trail": '<path d="M16 88 Q16 60 42 60 Q66 60 66 38 Q66 26 70 22" fill="none" stroke="{s}" stroke-width="9" stroke-dasharray="11 8"/><path d="M70 6 V40" stroke="{s}" stroke-width="6"/><path d="M70 6 H92 L86 14 L92 22 H70 Z" fill="{s}"/><circle cx="16" cy="88" r="7" fill="{s}"/>',
    "sprout": '<path d="M50 88 V44" stroke="{s}" stroke-width="9"/><path d="M50 54 Q18 54 12 24 Q44 22 50 54 Z" fill="{s}"/><path d="M50 46 Q56 14 88 10 Q86 44 50 46 Z" fill="{s}"/><path d="M24 89 H76" stroke="{s}" stroke-width="9"/>',
    "scan": '<path d="M14 36 V14 H36 M64 14 H86 V36 M86 64 V86 H64 M36 86 H14 V64" fill="none" stroke="{s}" stroke-width="10" stroke-linejoin="miter"/><path d="M32 42 H68 M32 58 H58" stroke="{s}" stroke-width="9"/>',
    "brush": '<path d="M84 16 L50 50" stroke="{s}" stroke-width="12"/><path d="M42 48 L52 58 Q50 84 16 86 Q16 56 42 48 Z" fill="{s}"/>',
    "printer3d": '<path d="M16 88 V14 H84 V88 M10 88 H90" fill="none" stroke="{s}" stroke-width="9" stroke-linejoin="miter"/><rect x="38" y="24" width="24" height="16" fill="{s}"/><path d="M44 40 H56 L50 50 Z" fill="{s}"/><path d="M32 62 H68 M32 72 H68 M32 82 H68" stroke="{s}" stroke-width="7"/>',
    "chefhat": '<path d="M28 62 Q8 58 12 38 Q16 20 36 24 Q42 8 58 10 Q72 12 72 26 Q92 24 90 44 Q88 60 72 62 Z" fill="{s}"/><rect x="28" y="68" width="44" height="18" fill="{s}"/>',
    "tray-down": '<path d="M50 10 V58 M30 38 L50 58 L70 38" fill="none" stroke="{s}" stroke-width="10"/><path d="M12 60 V86 H88 V60" fill="none" stroke="{s}" stroke-width="10"/>',
}

# package name: (tile colour, glyph or ("text", monogram)). Labels are in comments.
ICONS = {
    "com.android.vending": ("green", "play"),  # Play Store
    "com.google.android.apps.nbu.files": ("yellow", "folder"),  # Files
    "com.google.android.apps.docs": ("yellow", "drive"),  # Drive
    "cn.com.aftershokz.app": ("orange", "waves"),  # Shokz
    "com.oneplus.calculator": ("white", "calc"),  # Calculator
    "com.github.android": ("black", "cat"),  # GitHub
    "clalit.android": ("info", "cross"),  # Clalit
    "com.alibaba.aliexpresshd": ("orange", ("text", "A")),  # AliExpress
    "com.Shufersal": ("red", "cart"),  # Shufersal
    "com.wolt.android": ("info", ("text", "w")),  # Wolt
    "com.sodexo.mysodexo": ("yellow", "cutlery"),  # Cibus-Pluxee
    "com.google.android.apps.authenticator2": ("accent", "asterisk"),  # Authenticator
    "com.google.android.apps.credentialmanager": ("yellow", "key"),  # Passwords
    "com.google.android.apps.docs.editors.docs": ("info", "doc"),  # Docs
    "com.anthropic.claude": ("orange", "burst"),  # Claude
    "com.anthropic.aibo": ("orange", "burst-duo"),  # Claude Duet
    "com.openai.chatgpt": ("white", "hexagon"),  # ChatGPT
    "com.google.android.apps.bard": ("lilac", "spark"),  # Gemini
    "com.trello": ("info", "board"),  # Trello
    "com.google.android.apps.docs.editors.sheets": ("green", "grid"),  # Sheets
    "com.google.android.apps.docs.editors.slides": ("yellow", "slide"),  # Slides
    "com.google.android.keep": ("yellow", "bulb"),  # Keep notes
    "com.microsoft.office.word": ("accent", ("text", "W")),  # Word
    "com.atlassian.android.jira.core": ("info", "diamond"),  # Jira
    "com.steelcrategames.keeptalkingandnobodyexplodes": ("pink", "bomb"),  # Keep Talking and Nobody Explodes
    "com.discord": ("accent", "pad"),  # Discord
    "com.Slack": ("pink", "hash"),  # Slack
    "org.telegram.messenger": ("info", "plane"),  # Telegram
    "com.google.android.apps.messaging": ("lilac", "bubble"),  # Messages
    "com.google.android.gm": ("red", "envelope"),  # Gmail
    "com.microsoft.office.outlook": ("info", ("text", "O")),  # Outlook
    "com.microsoft.teams": ("accent", ("text", "T")),  # Teams
    "com.google.android.apps.maps": ("green", "pin"),  # Maps
    "com.waze": ("info", "smile"),  # Waze
    "com.tranzmate": ("orange", ("text", "M")),  # Moovit
    "com.alltrails.alltrails": ("green", "mountain"),  # AllTrails
    "de.komoot.android": ("yellow", ("text", "k")),  # Komoot
    "com.bnhp.payments.paymentsapp": ("info", ("text", "bit")),  # bit
    "com.pepper.ldb": ("pink", ("text", "P")),  # PEPPER
    "com.leumi.iLeumiTrade.UI": ("lilac", "chart"),  # Leumi Trade
    "com.google.android.apps.walletnfcrel": ("white", "wallet"),  # Wallet
    "com.payboxapp": ("pink", "cube"),  # PayBox
    "com.egged.egg": ("green", "bus"),  # egg
    "com.gettaxi.android": ("yellow", ("text", "G")),  # Gett
    "com.moblin.israeltrain": ("info", "train"),  # Israel Railways
    "com.limebike": ("green", "scooter"),  # Lime
    "com.google.android.calendar": ("white", "calendar"),  # Calendar
    "com.oneplus.deskclock": ("white", "clock"),  # Clock
    "com.google.android.youtube": ("red", "tube"),  # YouTube
    "com.audible.application": ("orange", "arcs"),  # Audible
    "com.spotify.music": ("green", "stream"),  # Spotify
    "org.videolan.vlc": ("orange", "cone"),  # VLC
    "com.instagram.android": ("pink", "lens"),  # Instagram
    "com.facebook.katana": ("info", ("text", "f")),  # Facebook
    "xyz.blueskyweb.app": ("lilac", "butterfly"),  # Bluesky
    "com.linkedin.android": ("info", ("text", "in")),  # LinkedIn
    "tv.twitch.android.app": ("accent", "bubble-lines"),  # Twitch
    "com.yardenzamir.t3code": ("black", ("text", "T3")),  # T3 Code Preview
    "com.yardenzamir.t3code.nitro": ("black", "bolt"),  # T3 Nitro
    "com.google.android.apps.photos": ("yellow", "petals"),  # Photos
    "com.oplus.camera": ("white", "camera"),  # Camera
    "com.android.chrome": ("yellow", "ring"),  # Chrome
    "com.whatsapp": ("green", "chat-phone"),  # WhatsApp
    # Apps that are not on the Home page, where a drawing reads better than a letter.
    "com.google.android.contacts": ("info", "person"),  # Contacts
    "com.google.android.dialer": ("green", "phone"),  # Phone
    "com.android.settings": ("white", "gear"),  # Settings
    "net.oneplus.weather": ("yellow", "sun"),  # Weather
    "com.windyty.android": ("info", "wind"),  # Windy
    "com.amazon.kindle": ("info", "book"),  # Kindle
    "com.oneplus.soundrecorder": ("red", "mic"),  # Recorder
    "com.google.android.apps.chromecast.app": ("white", "house"),  # Home
    "com.google.android.inputmethod.latin": ("lilac", "keyboard"),  # Gboard
    "com.google.android.apps.cloudconsole": ("info", "cloud"),  # Google Cloud
    "com.coloros.compass2": ("white", "compass"),  # Compass
    "com.oneplus.note": ("yellow", "doc"),  # Notes
    "andes.oplus.documentsreader": ("info", "doc"),  # Documents
    "com.oneplus.filemanager": ("yellow", "folder"),  # My Files
    "com.oneplus.gallery": ("pink", "petals"),  # Photos (OnePlus)
    "com.coloros.video": ("red", "play"),  # Videos
    "com.microsoft.office.excel": ("green", "grid"),  # Excel
    "com.microsoft.office.powerpoint": ("orange", "slide"),  # PowerPoint
    "us.zoom.videomeetings": ("info", "camera"),  # Zoom
    "com.google.android.apps.tachyon": ("green", "camera"),  # Meet
    "com.google.ar.lens": ("white", "lens"),  # Lens
    "com.google.android.apps.adm": ("green", "pin"),  # Find Hub
    "com.google.android.apps.giant": ("orange", "chart"),  # Analytics
    "app.revanced.android.youtube": ("black", "tube"),  # YouTube (ReVanced)
    "com.google.android.apps.youtube.music": ("red", "ring"),  # YT Music
    "md.obsidian": ("accent", "diamond"),  # Obsidian
    "com.chrome.beta": ("black", "ring"),  # Chrome Beta
    "com.valvesoftware.android.steam.friendsui": ("black", "bubble"),  # Steam Chat
    "com.okta.android.auth": ("info", "asterisk"),  # Okta Verify
    "com.bluegate.app": ("yellow", "key"),  # PalGate
    "org.chromium.webapk.a9b4187085fd8b450_v2": ("red", "cart"),  # Groceries web app (old install)
    "com.google.android.apps.googleassistant": ("lilac", "spark"),  # Assistant
    # Apps that had a monogram before: a symbol of what the app does.
    "app.comaps.google": ("yellow", "map"),  # CoMaps
    "app.organicmaps": ("green", "leaf"),  # Organic Maps
    "app.morphe.manager": ("accent", "wand"),  # Morphe
    "app.revanced.android.gms": ("lilac", "puzzle"),  # microG Settings
    "app.revanced.manager.flutter": ("pink", "wrench"),  # ReVanced Manager
    "app.tabit.il_prd": ("orange", "cloche"),  # Tabit
    "atws.app": ("red", "candles"),  # IBKR Mobile
    "com.Splitwise.SplitwiseMobile": ("green", "halves"),  # Splitwise
    "com.aefyr.sai": ("orange", "box"),  # SAI
    "com.airbnb.android": ("pink", "house"),  # Airbnb
    "com.amudanan.amudanan": ("yellow", "signpost"),  # Amudanan
    "com.android.stk": ("white", "sim"),  # SIM services
    "com.bnhp.openapp": ("yellow", "coins"),  # Poalim open
    "com.booking": ("info", "bed"),  # Booking.com
    "com.crags27.crags27": ("orange", "topo"),  # The Topo
    "com.daikineurope.control.assistant": ("info", "snowflake"),  # Madoka Assistant
    "com.delphicoder.flud": ("red", "magnet"),  # Flud
    "com.eco.global.app": ("white", "vacuum"),  # ECOVACS HOME
    "com.fb.fluid": ("lilac", "swipe"),  # FNG
    "com.futo.platformplayer": ("black", "play"),  # Grayjay
    "com.goeuro.rosie": ("pink", "ticket"),  # Omio
    "com.google.android.apps.playconsole": ("green", "gauge"),  # Play Console
    "com.google.android.apps.subscriptions.red": ("info", ("text", "1")),  # Google One
    "com.google.android.apps.translate": ("info", "bubbles"),  # Translate
    "com.google.android.apps.wellbeing": ("green", "hourglass"),  # Digital Wellbeing
    "com.google.android.apps.youtube.creator": ("red", "clapper"),  # YT Studio
    "com.google.android.googlequicksearchbox": ("white", "search"),  # Google
    "com.gopro.smarty": ("black", "actioncam"),  # GoPro Quik
    "com.harel360rn": ("info", "suitcase"),  # Harel travel insurance
    "com.humble.SlayTheSpire": ("red", "sword"),  # Slay the Spire
    "com.ibidev.ibitrade": ("accent", "bars"),  # IBI Smart
    "com.ideomobile.hapoalim": ("red", "bank"),  # Bank Hapoalim
    "com.kfir.Meckano": ("green", "stopwatch"),  # Meckano
    "com.levinew.app": ("yellow", "tag"),  # Levi Yitzhak price list
    "com.libra.chik": ("pink", "umbrella"),  # CHIK car insurance
    "com.mapeak": ("info", "peak"),  # Mapeak
    "com.mobiquityinc.awsevents": ("orange", "badge"),  # AWS Events
    "com.qlikconnect.qlikevents": ("green", "badge"),  # Qlik Events
    "com.oneplus.backuprestore": ("red", "phones"),  # Clone Phone
    "com.onoapps.cal4u": ("info", "card"),  # Cal
    "com.oplus.aimemory": ("accent", "bookmark"),  # Mind Space
    "com.oplus.consumerIRApp": ("red", "remote"),  # IR Remote
    "com.oplus.games": ("black", "joystick"),  # Game Assistant
    "bbl.intl.bambulab.com": ("green", "printer3d"),  # Bambu Handy
    "com.coloros.ocrscanner": ("info", "scan"),  # OSee
    "com.oplus.themestore": ("pink", "brush"),  # Theme Store
    "com.oplus.phonemanager": ("green", "phone-check"),  # Phone Manager
    "com.pepper.invest": ("pink", "sprout"),  # Pepper Invest
    "com.pinkbike.trailforks": ("orange", "bike"),  # Trailforks
    "com.poncle.vampiresurvivors": ("accent", "bat"),  # Vampire Survivors
    "com.prineside.tdi2": ("info", "tower"),  # Infinitode 2
    "com.project9a.redpoint": ("yellow", "hold"),  # KAYA
    "com.recaipy.recaipy": ("white", "chefhat"),  # recaipy
    "com.replit.app": ("orange", "brackets"),  # Replit
    "com.saily.android": ("lilac", "broadcast"),  # Saily
    "com.shazam.android": ("info", "wave"),  # Shazam
    "com.simon.harmonichackernews": ("orange", "newspaper"),  # Harmonic
    "com.stremio.one": ("accent", "popcorn"),  # Stremio
    "com.suno.android": ("black", "note"),  # Suno
    "com.superultra.superwhisper": ("orange", "mic"),  # Superwhisper
    "com.teslacoilsw.launcher": ("red", "star"),  # Nova Launcher
    "com.unicell.pangoandroid": ("info", ("text", "P")),  # Pango (the parking sign)
    "com.urbandroid.dontkillmyapp": ("green", "battery"),  # DontKillMyApp
    "com.urbandroid.lux": ("accent", "moon"),  # Twilight
    "com.voyeglobal.voyesim": ("yellow", "globe"),  # Voye Global
    "com.wakdev.wdnfc": ("info", "nfc"),  # NFC Tools
    "com.yardenzamir.quietlauncher": ("lilac", "apps"),  # Quiet Launcher
    "com.yardenzamir.tick3d": ("yellow", "check"),  # tick3d
    "com.youneedabudget.evergreen.app": ("info", "pie"),  # YNAB
    "cz.alpskyvudce.alpskyvudce": ("orange", "ladder"),  # FerrataGuide
    "dev.imranr.obtainium.fdroid": ("accent", "tray-down"),  # Obtainium
    "dev.vigov5.wisp": ("pink", "swap"),  # Wisp
    "ee.mtakso.client": ("green", "bolt"),  # Bolt
    "eu.mobeepass.nfcniceticket": ("yellow", "tram"),  # Lignes d'Azur Tickets
    "fe.linksheet": ("lilac", "link"),  # LinkSheet
    "gov.dhs.cbp.esta": ("accent", "passport"),  # ESTA
    "guidebook.apk": ("yellow", "book"),  # ILCA Guidebook
    "il.co.elal.mobile": ("white", "jet"),  # EL AL
    "il.co.inmanage.htzone": ("pink", "gift"),  # Htzone
    "il.co.offline.fizikalapp": ("orange", "dumbbell"),  # Fizikal App
    "il.gov.police.civilbicycle": ("info", "bike"),  # Police bicycles
    "il.org.osm.israelhiking": ("green", "trail"),  # Israel Hiking Map
    "io.anuke.mindustry": ("yellow", "factory"),  # Mindustry
    "it.sicilybycar.mysbc": ("info", "car"),  # MySBC
    "mdmt.sabp": ("red", "shield"),  # Simple ABP
    "me.mindspace.android": ("yellow", "door"),  # Mindspace
    "menion.android.locus": ("green", "crosshair"),  # Locus Map
    "mobi.drupe.app": ("pink", "phone"),  # drupe
    "moe.shizuku.privileged.api": ("info", "chip"),  # Shizuku
    "net.oneplus.forums": ("red", "people"),  # Community
    "net.osmand": ("orange", "contour"),  # OsmAnd
    "nightradio.sunvox": ("black", "synth"),  # SunVox
    "o.o.joey": ("orange", "upvote"),  # Joey
    "org.chromium.webapk.a1fe443ea69d93bd1_v2": ("yellow", "checklist"),  # Digest web app
    "org.chromium.webapk.a21905707e642158c_v2": ("black", "stack"),  # Graphite web app
    "org.chromium.webapk.a4327b56421ccc702_v2": ("pink", "pot"),  # kit web app
    "org.chromium.webapk.a83e179fa4a996981_v2": ("accent", "server"),  # T3 machines web app
    "org.chromium.webapk.a8de3cfc524fa05c3_v2": ("green", "carabiner"),  # Climbing web app
    "org.chromium.webapk.ab64a433f966a479d_v2": ("info", "shelf"),  # Z-Library web app
    "org.chromium.webapk.ac0eb8c960b5352a1_v2": ("red", "tent"),  # GR52 web app
    "org.connectbot": ("black", "terminal"),  # ConnectBot
    "org.famistudio": ("pink", "nespad"),  # FamiStudio
    "org.intoorbit.spectrum": ("black", "sine"),  # Spectroid
    "org.jellyfin.mobile": ("accent", "film"),  # Jellyfin
    "org.mozilla.firefox": ("orange", "fox"),  # Firefox
}

AUTO_COLOURS = ["accent", "yellow", "green", "pink", "info", "orange", "red", "white", "lilac", "black"]


def auto_icon(package: str, label: str) -> tuple[str, tuple[str, str]]:
    """A monogram on a colour that the package name picks, so it stays the same on every build."""
    words = [word for word in "".join(ch for ch in label if ch.isprintable() and ch not in "\u200e\u200f").split() if word[:1].isalnum()]
    if not words:
        words = [package.rsplit(".", 1)[-1]]
    # Monograms draw left to right, so a Hebrew label gets one letter.
    hebrew = any("\u0590" <= ch <= "\u05ff" for ch in words[0])
    if hebrew:
        text = words[0][0]
    elif len(words[0]) <= 3 and len(words) == 1:
        text = words[0]
    elif len(words) >= 2:
        text = (words[0][0] + words[1][0]).upper()
    else:
        text = words[0][0].upper()
    colour = AUTO_COLOURS[int(hashlib.sha256(package.encode()).hexdigest(), 16) % len(AUTO_COLOURS)]
    return colour, ("text", text)


def load_font(url: str, cache: Path, axes: dict[str, float]) -> TTFont:
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(url, cache)
    return instantiateVariableFont(TTFont(cache), axes)


def font_for(fonts: tuple[TTFont, TTFont], text: str) -> TTFont:
    """Bricolage Grotesque has no Hebrew letters; Hebrew text uses Noto Sans Hebrew."""
    return fonts[1] if any("\u0590" <= ch <= "\u05ff" for ch in text) else fonts[0]


def monogram(font: TTFont, text: str, fill: str) -> str:
    """The text as one path, scaled to fit an 80 × 64 box in the middle of the 100 × 100 glyph box."""
    cmap, glyphs, hmtx = font.getBestCmap(), font.getGlyphSet(), font["hmtx"]
    names = [cmap[ord(ch)] for ch in text]
    width = sum(hmtx[name][0] for name in names)
    cap = font["OS/2"].sCapHeight or font["head"].unitsPerEm * 0.7
    scale = min(80 / width, 64 / cap)
    pen = SVGPathPen(glyphs)
    x = 0
    for name in names:
        # Font units grow upwards; SVG grows downwards. Centre the cap height on y = 50.
        glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, 50 - width * scale / 2 + x * scale, 50 + cap * scale / 2)))
        x += hmtx[name][0]
    return f'<path d="{pen.getCommands()}" fill="{fill}"/>'


def icon_svg(fonts: tuple[TTFont, TTFont], colour: str, glyph: str | tuple[str, str]) -> str:
    fill = COLORS[colour]
    line = "#FFFFFF" if colour in DARK else INK
    drawing = monogram(font_for(fonts, glyph[1]), glyph[1], line) if isinstance(glyph, tuple) else GLYPHS[glyph].format(s=line, f=fill)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192" width="192" height="192">'
        f'<rect x="22" y="22" width="156" height="156" rx="16" fill="{INK}"/>'
        f'<rect x="14" y="14" width="156" height="156" rx="16" fill="{fill}" stroke="{INK}" stroke-width="8"/>'
        f'<g transform="translate(42 42)">{drawing}</g>'
        "</svg>"
    )


def tile_svg(fill: str, inner: str) -> str:
    """A Neo tile around `inner`, in the 100 x 100 space of a drawing."""
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192" width="192" height="192">'
        f'<rect x="22" y="22" width="156" height="156" rx="16" fill="{INK}"/>'
        f'<rect x="14" y="14" width="156" height="156" rx="16" fill="{fill}" stroke="{INK}" stroke-width="8"/>'
        f'<g transform="translate(42 42)">{inner}</g>'
        "</svg>"
    )


# Live icons (README R36): SVG templates that the launcher fills with the date and time. Only {day}, {weekday},
# {month}, {hour}, {minute}, {hourAngle} and {minuteAngle} change; the rest is the same drawing as a static icon.
LIVE = {
    # Calendar: the month on an ink band, the day of the month below it.
    "com.google.android.calendar": tile_svg(
        "#FFFFFF",
        f'<rect x="6" y="6" width="88" height="88" fill="none" stroke="{INK}" stroke-width="8"/>'
        f'<rect x="6" y="6" width="88" height="26" fill="{INK}"/>'
        '<text x="50" y="26" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="18" fill="#FFFFFF">{month}</text>'
        f'<text x="50" y="80" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="44" fill="{INK}">{{day}}</text>',
    ),
    # Clock: a face with the hands at the time.
    "com.oneplus.deskclock": tile_svg(
        "#FFFFFF",
        f'<circle cx="50" cy="50" r="42" fill="none" stroke="{INK}" stroke-width="9"/>'
        f'<path d="M50 50 V26" stroke="{INK}" stroke-width="10" stroke-linecap="square" transform="rotate({{hourAngle}} 50 50)"/>'
        f'<path d="M50 50 V16" stroke="{INK}" stroke-width="6" stroke-linecap="square" transform="rotate({{minuteAngle}} 50 50)"/>'
        f'<circle cx="50" cy="50" r="6" fill="{INK}"/>',
    ),
}


def main() -> None:
    fonts = (
        load_font(FONT_URL, FONT_CACHE, {"wght": 800, "opsz": 96, "wdth": 100}),
        load_font(HEBREW_URL, HEBREW_CACHE, {"wght": 800, "wdth": 100}),
    )
    labels = {app["packageName"]: app["label"] for app in json.loads((HERE / "apps.json").read_text())["apps"]}
    chosen = {package: ICONS.get(package) or auto_icon(package, label) for package, label in labels.items()}
    chosen |= ICONS
    svgs = {package: icon_svg(fonts, colour, glyph) for package, (colour, glyph) in sorted(chosen.items())}
    icons = {package: "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode() for package, svg in svgs.items()}
    # Apps installed later: their own icon on a white tile, in the space of a drawing.
    tile = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192" width="192" height="192">'
        f'<rect x="22" y="22" width="156" height="156" rx="16" fill="{INK}"/>'
        f'<rect x="14" y="14" width="156" height="156" rx="16" fill="#FFFFFF" stroke="{INK}" stroke-width="8"/></svg>'
    )
    # The phone draws an app's own icon again as a Neo tile (NeoStyle in IconStyle.kt). When the icon is not clear
    # enough for that, or Florb is 5.1 or older, a monochrome icon layer shows in ink on the tile, else the own icon.
    words = ("red", "orange", "yellow", "green", "blue", "purple", "pink", "white", "black")
    names = {word: WORDS.get(word, word) for word in words}
    generate = {"style": "neo", "palette": {word: [COLORS[name], "#FFFFFF" if name in DARK else INK] for word, name in names.items()}}
    fallback = {"background": "data:image/svg+xml;base64," + base64.b64encode(tile.encode()).decode(), "scale": 0.55, "monochrome": INK, "generate": generate}
    # The phone downloads the pack again when the version changes (settings.iconPackSources), so it follows the icons.
    # The catalogue has its own folder for each version of its script, so no cache mixes two of them.
    catalog = {"path": "neo-minimal-" + hashlib.sha256((HERE / "catalog.mjs").read_bytes()).hexdigest()[:8], "shards": 256}
    digest = hashlib.sha256(json.dumps([icons, fallback, LIVE, catalog], sort_keys=True).encode()).hexdigest()[:8]
    pack = {"florbIconPack": 1, "id": "neo-minimal", "name": "Neo minimal", "version": f"1-{digest}", "icons": icons, "fallback": fallback, "live": LIVE, "catalog": catalog}
    (HERE / "pack.json").write_text(json.dumps(pack, separators=(",", ":")))
    tiles = "".join(f'<figure>{svg}<figcaption title="{package}">{html.escape(labels.get(package, package))}</figcaption></figure>'
        for package, svg in svgs.items())
    sample = {"{day}": "6", "{weekday}": "Fri", "{month}": "Nov", "{hour}": "15", "{minute}": "42", "{hourAngle}": "111", "{minuteAngle}": "252"}
    for package, template in LIVE.items():
        for name, value in sample.items():
            template = template.replace(name, value)
        tiles += f'<figure>{template}<figcaption>live: {html.escape(labels.get(package, package))}</figcaption></figure>'

    (HERE / "preview.html").write_text(
        "<!doctype html><meta charset=utf-8><title>Neo minimal</title><style>"
        "body{margin:0;padding:16px;background:#E4E7FF radial-gradient(#00000026 1.2px,transparent 1.2px) 0 0/16px 16px;"
        "font:600 11px system-ui}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:12px}"
        "figure{margin:0;text-align:center}svg{width:72px;height:72px}figcaption{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"
        f"</style><main>{tiles}</main>"
    )
    print(f"{len(svgs)} icons, pack.json {len((HERE / 'pack.json').read_text())} characters")


if __name__ == "__main__":
    main()
