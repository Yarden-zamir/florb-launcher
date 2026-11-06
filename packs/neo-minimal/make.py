# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools>=4.60"]
# ///
"""Builds the Florb icon pack "Neo minimal" (tick3d neo-brutalism): pack.json and preview.html next to this file.

Run: uv run packs/neo-minimal/make.py
Add an app: add one line to ICONS. A glyph is a drawing from GLYPHS, or a monogram ("text", "Ab").
Known limit: only the apps of Yarden's Home page have icons. Other apps keep their own icon (no fallback).
"""

import base64
import hashlib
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

# tick3d tokens (~/.claude/skills/neo-brutalism).
INK = "#000000"
COLORS = {
    "accent": "#6C5CE7", "yellow": "#FFE14D", "green": "#7CFF8A", "pink": "#FF9EB0", "info": "#00B3FF",
    "orange": "#FFB347", "red": "#FF5277", "white": "#FFFFFF", "lilac": "#E4E7FF", "black": "#000000",
}
# A glyph on these tiles is white; on every other tile it is ink.
DARK = {"accent", "black"}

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
    "phone": '<path d="M26 10 L40 24 L32 36 Q42 56 64 68 L76 60 L90 74 L78 90 Q40 84 12 26 Z" fill="{s}"/>',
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
    "com.google.android.apps.photos": ("yellow", "petals"),  # Photos
    "com.oplus.camera": ("white", "camera"),  # Camera
    "com.android.chrome": ("yellow", "ring"),  # Chrome
    "com.whatsapp": ("green", "phone"),  # WhatsApp
}


def load_font() -> TTFont:
    if not FONT_CACHE.exists():
        FONT_CACHE.parent.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(FONT_URL, FONT_CACHE)
    font = TTFont(FONT_CACHE)
    return instantiateVariableFont(font, {"wght": 800, "opsz": 96, "wdth": 100})


def monogram(font: TTFont, text: str, fill: str) -> str:
    """The text as one path, scaled to fit an 80 × 64 box in the middle of the 100 × 100 glyph box."""
    cmap, glyphs, hmtx = font.getBestCmap(), font.getGlyphSet(), font["hmtx"]
    names = [cmap[ord(ch)] for ch in text]
    width = sum(hmtx[name][0] for name in names)
    cap = font["OS/2"].sCapHeight
    scale = min(80 / width, 64 / cap)
    pen = SVGPathPen(glyphs)
    x = 0
    for name in names:
        # Font units grow upwards; SVG grows downwards. Centre the cap height on y = 50.
        glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, 50 - width * scale / 2 + x * scale, 50 + cap * scale / 2)))
        x += hmtx[name][0]
    return f'<path d="{pen.getCommands()}" fill="{fill}"/>'


def icon_svg(font: TTFont, colour: str, glyph: str | tuple[str, str]) -> str:
    fill = COLORS[colour]
    line = "#FFFFFF" if colour in DARK else INK
    drawing = monogram(font, glyph[1], line) if isinstance(glyph, tuple) else GLYPHS[glyph].format(s=line, f=fill)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192" width="192" height="192">'
        f'<rect x="22" y="22" width="156" height="156" rx="16" fill="{INK}"/>'
        f'<rect x="14" y="14" width="156" height="156" rx="16" fill="{fill}" stroke="{INK}" stroke-width="8"/>'
        f'<g transform="translate(42 42)">{drawing}</g>'
        "</svg>"
    )


def main() -> None:
    font = load_font()
    svgs = {package: icon_svg(font, colour, glyph) for package, (colour, glyph) in ICONS.items()}
    icons = {package: "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode() for package, svg in svgs.items()}
    # The phone downloads the pack again when the version changes (settings.iconPackSources), so it follows the icons.
    digest = hashlib.sha256(json.dumps(icons, sort_keys=True).encode()).hexdigest()[:8]
    pack = {"florbIconPack": 1, "id": "neo-minimal", "name": "Neo minimal", "version": f"1-{digest}", "icons": icons}
    (HERE / "pack.json").write_text(json.dumps(pack, separators=(",", ":")))
    tiles = "".join(f'<figure>{svg}<figcaption>{package}</figcaption></figure>' for package, svg in svgs.items())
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
