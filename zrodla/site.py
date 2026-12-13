# -*- coding: utf-8 -*-
"""Generator statycznej strony śpiewnika (GitHub Pages).

Buduje samodzielny katalog `docs/` z bazy `Baza_piesni/*.md`:
- index.html (lista + wyszukiwarka + widok pieśni, dane wbudowane inline),
- style.css, app.js (kopiowane z web/), fonts/ (Cousine/Playfair/Instrument),
- pdf/ (kopie wygenerowanych śpiewników do pobrania).
Linki są względne — działa pod dowolną ścieżką (np. zdanowicz.dev/spiewnik/)."""
import os, re, sys, json, glob, html, shutil
from common import ROOT, FONTS, fold, fmt_key, chord_run, is_section_label, BUILD_VERSION, load_chords, verse_chords
from akordy import auto_music
from books import BOOKS, DEFAULT_BOOK, get_book, load_book, site_dir, rel_url, has_songs

WEB  = os.path.join(ROOT, "web")
DOCS = os.path.join(ROOT, "docs")

# Adres serwera sesji (apps-platform na Mini). Pusty = przycisk „Razem” ukryty; nadpisuje zmienna SESJA_URL.
SESJA_URL = os.environ.get("SESJA_URL", "https://spiewnik-api.zdanowicz.dev")

SITE_FONTS = ["PlayfairDisplay-Bold.ttf", "InstrumentSans-Regular.ttf",
              "InstrumentSans-SemiBold.ttf", "Cousine-Regular.ttf", "Cousine-Bold.ttf"]

def render_body_html(body, gen=()):
    """Linie pieśni → <div class="ln">; chwyty (końcowy ciąg tokenów) w <span class="ch">,
    linie samych chwytów / „Capo" oznaczone .chordline (ukrywane w trybie bez chwytów).
    `gen` = indeksy linii chwytów dopisanych nad kolejnymi zwrotkami (common.verse_chords) —
    ich chwyty dostają klasę „ch gen" (jaśniejsze), reszta struktury bez zmian."""
    out = []
    for li, raw in enumerate(body.split("\n")):
        chcls = "ch gen" if li in gen else "ch"
        if raw.strip() == "":
            out.append('<div class="ln blank"></div>'); continue
        capo = bool(re.match(r"(?i)^\s*capo\b", raw))
        toks = [t for t in re.split(r"(\s+)", raw) if t != ""]
        ns = [i for i, t in enumerate(toks) if t.strip()]
        run = chord_run(toks, ns)
        # linia samych chwytów lub legenda (zwrotka:/ref.:) → .chordline (ukrywana bez chwytów)
        chordonly = capo or (len(ns) > 0 and all((i in run) or is_section_label(toks[i]) for i in ns))
        parts = []
        for i, t in enumerate(toks):
            esc = html.escape(t)
            parts.append('<span class="%s">' % chcls + esc + '</span>' if (i in run and not capo) else esc)
        out.append('<div class="ln%s">%s</div>' % (" chordline" if chordonly else "", "".join(parts)))
    return "".join(out)

def build_songs(book):
    loaded, missing = load_book(book)
    for t in missing: print("[POMINIĘTO — brak w bazie]", t)
    songs = [s for s in loaded if not s["stub"]]
    songs.sort(key=lambda s: fold(s["title"]))
    data = []
    for i, s in enumerate(songs, 1):
        lines, gen = verse_chords(s["body"], s["music"])   # chwyty nad zwrotkami bez chwytów
        d = {
            "nr": i,
            "title": s["title"],
            "section": s["section"],
            "keyfmt": fmt_key(s["key"]),
            "q": fold(s["title"]),
            "html": render_body_html("\n".join(lines), gen),
        }
        if s["tempo"]:                                      # tempo z metadanych (odtwarzacz także bez nut)
            d["tempo"] = s["tempo"]
        if s["music"]:                                      # nuty (model z bloku ```abc)
            d["music"] = s["music"]
        else:                                               # bez nut: model z chwytów (akordy + bas, „auto”)
            m = auto_music(lines, s["key"], s["tempo"])
            if m:
                d["music"] = m
        data.append(d)
    return data

def copy_assets(book):
    site = site_dir(book)
    os.makedirs(os.path.join(site, "fonts"), exist_ok=True)
    os.makedirs(os.path.join(site, "pdf"), exist_ok=True)
    for f in ("style.css", "nuty.js", "app.js", "sesja.css", "sesja.js"):
        shutil.copy2(os.path.join(WEB, f), os.path.join(site, f))
    for f in SITE_FONTS:
        shutil.copy2(os.path.join(FONTS, f), os.path.join(site, "fonts", f))
    pdfs = sorted(p for p in glob.glob(os.path.join(book["pdf_dir"], "*.pdf"))
                  if not os.path.basename(p).startswith("_"))   # pomiń pliki robocze (_podglad…)
    if book.get("pdf", True) is False: pdfs = []                 # kolekcja bez PDF-ów
    for p in pdfs:
        shutil.copy2(p, os.path.join(site, "pdf", os.path.basename(p)))
    return [os.path.basename(p) for p in pdfs]

def downloads_html(pdf_names):
    if not pdf_names: return ""
    items = "".join(
        '<a href="pdf/%s" download>%s</a>' % (html.escape(n.replace('"', "%22")),
                                              html.escape(n[:-4] if n.lower().endswith(".pdf") else n))
        for n in pdf_names)
    return '<section class="downloads"><div class="wrap"><h2>Do pobrania (PDF)</h2>%s</div></section>' % items

def booknav_html(current):
    """Linki w stopce do pozostałych śpiewników (względne URL-e między kolekcjami)."""
    cur = BOOKS[current]
    links = ['<a href="%s">%s</a>' % (rel_url(cur["slug"], b["slug"]), html.escape(b["nav_label"]))
             for name, b in BOOKS.items() if name != current and has_songs(b)]
    return '<nav class="booknav"><span>Inne śpiewniki:</span> %s</nav>' % " ".join(links)

PAGE = """<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<meta name="description" content="Śpiewnik z chwytami — wyszukaj pieśń lub wybierz po numerze.">
<title>__TITLE__</title>
<meta name="sesja-url" content="__SESJA_URL__">
<link rel="stylesheet" href="style.css">
<link rel="stylesheet" href="sesja.css">
</head>
<body>
<header class="top"><div class="wrap">
  <div class="toprow"><h1>__TITLE__</h1><button id="openChords" class="navbtn">♪ Akordy</button></div>
  <div class="searchbar"><input id="q" type="search" inputmode="search" enterkeyhint="search"
       placeholder="Szukaj tytułu lub wpisz numer…" autocomplete="off" autocapitalize="none"></div>
  <div class="filters" id="filters"></div>
</div></header>
<main class="wrap"><div id="list" class="list"></div></main>
__DOWNLOADS__
<footer class="sitever"><div class="wrap">__BOOKNAV__<span class="ver">__VERSION__</span></div></footer>
<div id="songview" class="songview" hidden>
  <div class="songbar">
    <button id="back" class="iconbtn" aria-label="Wróć do listy">‹ Lista</button>
    <div class="songtools">
      <button id="toggleNotation" class="iconbtn" aria-pressed="false" title="Notacja polska / amerykańska">H↔B</button>
      <button id="toggleChords" class="iconbtn" aria-pressed="true">♪ chwyty</button>
      <span class="trgroup" id="trgroup">
        <button id="trDown" class="iconbtn" aria-label="Transponuj o pół tonu w dół" title="Pół tonu w dół">−½</button>
        <button id="trVal" class="iconbtn trval" title="Transpozycja (kliknij, by wrócić do oryginału)">0</button>
        <button id="trUp" class="iconbtn" aria-label="Transponuj o pół tonu w górę" title="Pół tonu w górę">+½</button>
      </span>
      <button id="fontMinus" class="iconbtn" aria-label="Mniejszy tekst">A−</button>
      <button id="fontPlus" class="iconbtn" aria-label="Większy tekst">A+</button>
    </div>
  </div>
  <article id="song" class="song"></article>
</div>
<div id="chordsview" class="songview" hidden>
  <div class="songbar">
    <button id="chordsBack" class="iconbtn" aria-label="Wróć do listy">‹ Lista</button>
    <div class="songtools">
      <button id="toggleNotationCd" class="iconbtn" aria-pressed="false" title="Notacja polska / amerykańska">H↔B</button>
    </div>
  </div>
  <article id="chordsbody" class="chordsbody"></article>
</div>
<script>window.SONGS=__DATA__;window.CHORDS=__CHORDS__;window.CHORD_SHAPES=__SHAPES__;</script>
<script src="nuty.js"></script>
<script src="app.js"></script>
<script src="sesja.js"></script>
</body>
</html>
"""

def build_site(name, book):
    site = site_dir(book)
    os.makedirs(site, exist_ok=True)
    songs = build_songs(book)
    pdf_names = copy_assets(book)
    ver = ("wersja " + html.escape(BUILD_VERSION)) if BUILD_VERSION else ""
    cdata = load_chords()
    page = (PAGE
            .replace("__TITLE__", html.escape(book["site_title"]))
            .replace("__BOOKNAV__", booknav_html(name))
            .replace("__DOWNLOADS__", downloads_html(pdf_names))
            .replace("__VERSION__", ver)
            .replace("__SESJA_URL__", html.escape(SESJA_URL))
            .replace("__CHORDS__", json.dumps(cdata.get("voicings", {}), ensure_ascii=False, separators=(",", ":")))
            .replace("__SHAPES__", json.dumps(cdata.get("chords", {}), ensure_ascii=False, separators=(",", ":")))
            .replace("__DATA__", json.dumps(songs, ensure_ascii=False, separators=(",", ":"))))
    with open(os.path.join(site, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
    # .nojekyll — żeby GitHub Pages nie przetwarzał katalogu przez Jekyll
    open(os.path.join(site, ".nojekyll"), "w").close()
    print("OK: %s | kolekcja: %s | pieśni: %d | PDF do pobrania: %d" % (site, name, len(songs), len(pdf_names)))

def main():
    # --collection NAZWA → tylko ta kolekcja; bez flagi → wszystkie zdefiniowane w books.py
    if "--collection" in sys.argv:
        i = sys.argv.index("--collection")
        name = sys.argv[i+1] if i+1 < len(sys.argv) else DEFAULT_BOOK
        build_site(name, get_book(name))
    else:
        for name, book in BOOKS.items():
            if not has_songs(book):        # np. świeżo dodana, jeszcze pusta kolekcja
                print("POMINIĘTO: kolekcja %s jest pusta" % name); continue
            build_site(name, book)

if __name__ == "__main__":
    main()
