# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow>=12"]
# ///
"""A contact sheet of the icons that the phone draws by itself (IconAnalysis.kt, IconStyle.kt): each picture, then its icon.

Run: uv run scripts/icon-sheet.py <folder of pictures> <sheet.png>
It needs JAVA_HOME and ANDROID_HOME (CLAUDE.md). A picture that the analysis refuses shows small on a white tile, like on the phone.
"""

import os
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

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


def main(source: Path, target: Path) -> None:
    files = sorted((f for f in source.iterdir() if f.suffix in {".img", ".png", ".webp", ".jpg"}), key=lambda f: f.name.lower())
    with tempfile.TemporaryDirectory() as folder:
        pictures = {f.stem: Image.open(f).convert("RGBA") for f in files}
        for name, picture in pictures.items():
            Path(folder, f"{name}.argb").write_bytes(argb(picture.resize((128, 128), Image.Resampling.LANCZOS)))
        subprocess.run(
            ["./gradlew", ":app:testDebugUnitTest", "--tests", "*IconSheetTest*", "--rerun", "-q"],
            cwd=ROOT / "android", env=os.environ | {"FLORB_ICON_SHEET": folder}, check=True, stdout=subprocess.DEVNULL,
        )
        rows = -(-len(pictures) // COLUMNS)
        sheet = Image.new("RGBA", (COLUMNS * (2 * CELL + 16), rows * (CELL + 12)), "#E4E7FF")
        drawn = 0
        for index, (name, picture) in enumerate(pictures.items()):
            x, y = index % COLUMNS * (2 * CELL + 16) + 6, index // COLUMNS * (CELL + 12) + 6
            icon = Path(folder, f"{name}.neo")
            drawn += icon.exists()
            after = from_argb(icon.read_bytes(), 192) if icon.exists() else kept(picture)
            for image, left in ((picture, x), (after, x + CELL)):
                sheet.alpha_composite(image.resize((CELL - 4, CELL - 4), Image.Resampling.LANCZOS), (left, y))
        sheet.convert("RGB").save(target)
        print(f"{drawn} of {len(pictures)} drawn, the others keep their picture: {target}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
