# -*- coding: utf-8 -*-
import os, glob
from urllib.parse import quote
from common import norm, fold, ROOT, DB, SITE_URL, parse_md
from books import BOOKS, load_book   # kolekcje (katalogi w Baza_piesni) z konfiguracją źródeł

# Baza_piesni/*.md jest JEDYNYM źródłem prawdy. Pieśni dodaje się i poprawia WPROST w plikach .md.
# Ten skrypt nie tworzy ani nie nadpisuje treści — tylko odświeża indeks każdej kolekcji (_INDEKS.md)
# na podstawie skanu plików. Po edycji bazy: ten skrypt, a potem pdf_full.py / pdf.py.

def read_title(p):
    for ln in open(p, encoding="utf-8"):
        if ln.startswith("# "): return ln[2:].strip()
    return os.path.basename(p)

def is_stub_file(p):
    return "⚠️" in open(p, encoding="utf-8").read()

def reindex(name, book):
    src, rec = book["src"], book.get("recursive", False)
    pat = os.path.join(src, "**", "*.md") if rec else os.path.join(src, "*.md")
    files = sorted([p for p in glob.glob(pat, recursive=rec) if not os.path.basename(p).startswith("_")],
                   key=lambda p: norm(read_title(p)))
    rows = []; nstub = 0
    for p in files:
        t = read_title(p); st = is_stub_file(p); nstub += st
        link = os.path.relpath(p, src)   # względny link (działa też dla podkatalogów)
        rows.append(f"| {t}{' ⚠️' if st else ''} | [{link}]({link}) |")
    idx = [f"# Kolekcja „{name}” — indeks", "",
           f"Łącznie pieśni: **{len(files)}**  ·  z chwytami: **{len(files)-nstub}**  ·  do uzupełnienia: **{nstub}**.", "",
           "> `Baza_piesni/` to źródło prawdy. Edytuj pliki wprost; potem `python3 zrodla/pdf_full.py` i `python3 zrodla/site.py`.", "",
           "| Pieśń | Plik |", "|---|---|", *rows]
    open(os.path.join(src, "_INDEKS.md"), "w", encoding="utf-8").write("\n".join(idx) + "\n")
    print(f"INDEKS [{name}]: {len(files)} pieśni, stubów: {nstub}")

REPO_URL = "https://github.com/zdanowiczkonrad/spiewnik"

def _rel(p):
    return quote(os.path.relpath(p, ROOT).replace(os.sep, "/"))

def write_register():
    """REJESTR.md w korzeniu repo — jedno miejsce ze wszystkimi linkami: strony, PDF-y, foldery,
    indeksy i pełna lista pieśni każdej kolekcji pogrupowana wg pola „Przeznaczenie"."""
    out = ["# Rejestr śpiewników", "",
           "> Generowany automatycznie przez `python3 zrodla/generuj.py` — nie edytuj ręcznie.", "",
           f"- **Strona:** <{SITE_URL}>",
           f"- **Repozytorium:** <{REPO_URL}>",
           f"- **Baza pieśni (źródło prawdy):** [`Baza_piesni/`]({_rel(DB)})", "",
           "## Kolekcje", "",
           "| Śpiewnik | Pieśni | Strona | Źródło | PDF |", "|---|---|---|---|---|"]
    details = []
    for name, book in BOOKS.items():
        songs, missing = load_book(book)
        web = SITE_URL + (book["slug"] + "/" if book["slug"] else "")
        if "list" in book:
            src = f"[lista: `{os.path.basename(book['list'])}`]({_rel(book['list'])})"
        else:
            src = (f"[`{os.path.relpath(book['src'], ROOT)}/`]({_rel(book['src'])}) · "
                   f"[indeks]({_rel(os.path.join(book['src'], '_INDEKS.md'))})")
        pdfs = sorted(p for p in glob.glob(os.path.join(book["pdf_dir"], "*.pdf"))
                      if not os.path.basename(p).startswith("_")) if book.get("pdf", True) else []
        pdf_links = "<br>".join(
            f"[{os.path.basename(p)[:-4]}]({web}pdf/{quote(os.path.basename(p))})" for p in pdfs) or "—"
        live = f"[{web}]({web})" if songs else "_(pusta — jeszcze nie publikowana)_"
        out.append(f"| **{book['nav_label']}** (`{name}`) | {len(songs)} | {live} | {src} | {pdf_links} |")

        # pełna lista pieśni, pogrupowana wg „Przeznaczenie"
        details += ["", f"## {book['nav_label']} — {len(songs)} pieśni", ""]
        if missing:
            details.append("⚠️ Brak w bazie: " + ", ".join(missing) + "\n")
        if not songs:
            details.append(f"_Brak pieśni — dodaj pliki `.md` do `{os.path.relpath(book.get('src', ''), ROOT)}/`._")
            continue
        groups = {}
        for s_ in songs:
            groups.setdefault(s_["section"] or "bez kategorii", []).append(s_)
        for g in sorted(groups, key=lambda g: (-len(groups[g]), fold(g))):
            details += [f"### {g} ({len(groups[g])})", ""]
            for s_ in sorted(groups[g], key=lambda s_: fold(s_["title"])):
                key = f" · {s_['key']}" if s_["key"] else ""
                stub = " ⚠️" if s_["stub"] else ""
                details.append(f"- [{s_['title']}]({_rel(s_['path'])}){key}{stub}")
            details.append("")
    open(os.path.join(ROOT, "REJESTR.md"), "w", encoding="utf-8").write("\n".join(out + details).rstrip() + "\n")
    print("REJESTR: REJESTR.md")

for name, book in BOOKS.items():
    if "list" in book:                       # składanka po tytułach — nie ma własnych plików, tylko walidacja
        _, missing = load_book(book)
        print(f"LISTA  [{name}]: {len(_)} pieśni" + (f", BRAK: {', '.join(missing)}" if missing else ""))
    else:
        reindex(name, book)

write_register()
