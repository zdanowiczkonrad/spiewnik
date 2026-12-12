# -*- coding: utf-8 -*-
"""Strona deweloperska zakładki Nuty (NIE trafia do docs/).

Składa kolekcję kolęd jak site.py, ale do katalogu roboczego (domyślnie tests/web/out/) i dokłada
fixturę modelu nut „Cicha noc” (kontrakt §2, z prototypu engine.js) oraz chwyty dopisane nad zwrotkami
2–3 (klasa `ch gen`). Dodatkowo „Lulajże Jezuniu” dostaje model z jednym głosem (test odporności).
Skrypt devtools.js steruje widokiem z parametrów URL (song, tab, tr, nz, voice, chords, fs, seek, play).

    python3 tests/web/dev_site.py [katalog]
"""
import os, sys, json, html, shutil, types

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "zrodla"))

try:                                    # fpdf2 niepotrzebne do strony — zaślepka, gdy go brak
    import fpdf  # noqa: F401
except ImportError:
    m = types.ModuleType("fpdf"); m.FPDF = type("FPDF", (), {})
    e = types.ModuleType("fpdf.enums"); e.XPos = e.YPos = type("E", (), {"LMARGIN": 0, "NEXT": 0, "RIGHT": 0, "TOP": 0})
    sys.modules["fpdf"] = m; sys.modules["fpdf.enums"] = e

import importlib.util  # noqa: E402
spec = importlib.util.spec_from_file_location("spiewnik_site", os.path.join(ROOT, "zrodla", "site.py"))
S = importlib.util.module_from_spec(spec); spec.loader.exec_module(S)


def chord_line(cs):
    line = ""
    for pos, name in cs:
        at = max(pos, len(line) + 1 if line else 0)
        line += " " * (at - len(line)) + "\0" + name + "\1"
    return line


def text_html(verses):
    out = []
    for vi, vs in enumerate(verses):
        if vi: out.append('<div class="ln blank"></div>')
        for L in vs:
            cl = html.escape(chord_line(L["c"])).replace("\0", '<span class="ch%s">' % (" gen" if L["g"] else "")).replace("\1", "</span>")
            out.append('<div class="ln chordline">%s</div>' % cl)
            out.append('<div class="ln">%s</div>' % html.escape(L["x"]))
    return "".join(out)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "out")
    book = S.get_book("koledy")
    songs = S.build_songs(book)
    music = json.load(open(os.path.join(HERE, "cicha-noc-music.json"), encoding="utf-8"))
    text = json.load(open(os.path.join(HERE, "cicha-noc-tekst.json"), encoding="utf-8"))
    for s in songs:
        if s["title"] == "Cicha noc":
            s["music"] = music
            s["html"] = text_html(text)
        if s["title"] == "Lulajże Jezuniu":
            one = dict(music); one["voices"] = music["voices"][:1]; one["sample"] = False
            s["music"] = one
    os.makedirs(os.path.join(out, "fonts"), exist_ok=True)
    for f in ("style.css", "nuty.js", "app.js"):
        shutil.copy2(os.path.join(S.WEB, f), os.path.join(out, f))
    shutil.copy2(os.path.join(HERE, "devtools.js"), os.path.join(out, "devtools.js"))
    for f in S.SITE_FONTS:
        shutil.copy2(os.path.join(S.FONTS, f), os.path.join(out, "fonts", f))
    cdata = S.load_chords()
    page = (S.PAGE.replace("__TITLE__", "Kolędy (dev)").replace("__BOOKNAV__", "").replace("__DOWNLOADS__", "")
            .replace("__VERSION__", "dev")
            .replace("__CHORDS__", json.dumps(cdata.get("voicings", {}), ensure_ascii=False))
            .replace("__SHAPES__", json.dumps(cdata.get("chords", {}), ensure_ascii=False))
            .replace("__DATA__", json.dumps(songs, ensure_ascii=False))
            .replace('<script src="app.js"></script>', '<script src="app.js"></script>\n<script src="devtools.js"></script>'))
    with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
    print("OK:", out)


if __name__ == "__main__":
    main()
