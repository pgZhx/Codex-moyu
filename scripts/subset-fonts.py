"""Rebuild the optional compact Noto Serif SC family. No Python at runtime.

Usage: python scripts/subset-fonts.py path/to/NotoSerifSC-VF.ttf
Development dependency: fonttools 4.69.1. Use an OFL-licensed Noto Serif SC source.
"""
from pathlib import Path
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]


def characters():
    # GB 2312 level one covers common site names. Include every character in
    # the actual UI as well. Other user text falls through to system fonts.
    chars = {chr(code) for start, end in [
        (32, 126), (0xA0, 0xFF), (0x2000, 0x206F), (0x3000, 0x303F),
        (0xFF01, 0xFF5E), (0x2190, 0x2199)
    ] for code in range(start, end + 1)}
    for high in range(0xB0, 0xD8):
        for low in range(0xA1, 0xFF):
            chars.update(bytes([high, low]).decode("gb2312", errors="ignore"))
    for directory in ["scripts", "bin", "src"]:
        for path in (ROOT / directory).iterdir():
            if path.suffix in {".xaml", ".cs", ".swift", ".html", ".mjs"}:
                chars.update(path.read_text(encoding="utf-8"))
    return {ord(c) for c in chars}


def build(source):
    font = TTFont(source, recalcTimestamp=False)
    if font["name"].getDebugName(1) != "Noto Serif SC" or "Open Font License" not in (font["name"].getDebugName(13) or ""):
        raise ValueError("Expected a Noto Serif SC variable font licensed under the OFL")
    options = subset.Options()
    options.name_IDs = ["*"]
    options.name_languages = [0x0409]
    options.hinting = True
    options.layout_features = ["kern", "liga", "locl", "ccmp", "mark", "mkmk"]
    compact = subset.Subsetter(options=options)
    compact.populate(unicodes=characters())
    compact.subset(font)
    for weight, style in [(500, "Regular"), (600, "Bold")]:
        result = instantiateVariableFont(font, {"wght": weight}, inplace=False)
        result.recalcTimestamp = False
        result["OS/2"].usWeightClass = weight
        result["OS/2"].fsSelection = (result["OS/2"].fsSelection & ~0x60) | (0x20 if style == "Bold" else 0x40)
        result["head"].macStyle = 1 if style == "Bold" else 0
        family = "Moyu Serif"
        postscript = "MoyuSerif-" + style
        name = result["name"]
        name.names = [record for record in name.names if record.nameID in {0, 5, 7, 8, 9, 11, 12, 13, 14}]
        for key, text in {
            1: family, 2: style, 3: postscript + "-" + name.getDebugName(5),
            4: family + " " + style, 6: postscript, 16: family, 17: style,
        }.items():
            name.setName(text, key, 3, 1, 0x0409)
        result.save(ROOT / "fonts" / (postscript + ".ttf"))
        print(postscript, len(result.getBestCmap()), "characters")


if __name__ == "__main__":
    build(sys.argv[1])
