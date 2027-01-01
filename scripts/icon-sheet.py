# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow>=12"]
# ///
"""A contact sheet of the icons that the phone draws by itself (IconAnalysis.kt, IconStyle.kt): each picture, then its icon.

Run: uv run scripts/icon-sheet.py <folder of pictures> <sheet.png> [neo | neo-pop | sticker | neon-line] [background colour]
It needs JAVA_HOME and ANDROID_HOME (CLAUDE.md). A picture that the analysis refuses shows as on the phone: small on the tile of
the pack Neo minimal, or in the frame of the style. "sticker" and "neon-line" show in the circle that the grid can cut.
"""

import os
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).parent.parent
COLUMNS, CELL = 8, 96


def argb(image: Image.Image) -> bytes:
    r, g, b, a = image.split()
    return Image.merge("RGBA", (a, r, g, b)).tobytes()


def from_argb(data: bytes, side: int) -> Image.Image:
    a, r, g, b = Image.frombytes("RGBA", (side, side), data).split()
    return Image.merge("RGBA", (r, g, b, a))


def kept(picture: Image.Image) -> Image.Image:
    tile = Image.new("RGBA", (192, 192))
    draw = ImageDraw.Draw(tile)
    draw.rounded_rectangle((22, 22, 177, 177), 16, "#000000")
    draw.rounded_rectangle((10, 10, 173, 173), 20, "#FFFFFF", "#000000", 8)
    small = picture.resize((105, 105), Image.Resampling.LANCZOS)
    tile.alpha_composite(small, (43, 43))
    return tile


def main(source: Path, target: Path, style: str = "neo", background: str = "#E4E7FF") -> None:
    files = sorted((f for f in source.iterdir() if f.suffix in {".img", ".png", ".webp", ".jpg"}), key=lambda f: f.name.lower())
    with tempfile.TemporaryDirectory() as folder:
        pictures = {f.stem: Image.open(f).convert("RGBA") for f in files}
        for name, picture in pictures.items():
            Path(folder, f"{name}.argb").write_bytes(argb(picture.resize((128, 128), Image.Resampling.LANCZOS)))
            Path(folder, f"{name}.full").write_bytes(argb(picture.resize((192, 192), Image.Resampling.LANCZOS)))
        subprocess.run(
            ["./gradlew", ":app:testDebugUnitTest", "--tests", "*IconSheetTest*", "--rerun", "-q"],
            cwd=ROOT / "android", env=os.environ | {"FLORB_ICON_SHEET": folder, "FLORB_ICON_STYLE": style}, check=True, stdout=subprocess.DEVNULL,
        )
        rows = -(-len(pictures) // COLUMNS)
        sheet = Image.new("RGBA", (COLUMNS * (2 * CELL + 16), rows * (CELL + 12)), background)
        refused = []
        circle = Image.new("L", (768, 768))
        ImageDraw.Draw(circle).ellipse((0, 0, 767, 767), 255)
        circle = circle.resize((192, 192), Image.Resampling.LANCZOS)
        for index, (name, picture) in enumerate(pictures.items()):
            x, y = index % COLUMNS * (2 * CELL + 16) + 6, index // COLUMNS * (CELL + 12) + 6
            drawn, framed = Path(folder, f"{name}.drawn"), Path(folder, f"{name}.framed")
            if not drawn.exists():
                refused.append(name)
            file = drawn if drawn.exists() else framed
            after = from_argb(file.read_bytes(), 192) if file.exists() else kept(picture)
            if style not in ("neo", "neo-pop"):
                after.putalpha(ImageChops.multiply(after.getchannel("A"), circle))
            for image, left in ((picture, x), (after, x + CELL)):
                sheet.alpha_composite(image.resize((CELL - 4, CELL - 4), Image.Resampling.LANCZOS), (left, y))
        sheet.convert("RGB").save(target)
        print(f"{len(pictures) - len(refused)} of {len(pictures)} drawn: {target}\nKeep their picture: {', '.join(refused)}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), *sys.argv[3:])
