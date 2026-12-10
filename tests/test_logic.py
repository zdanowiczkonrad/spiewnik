# -*- coding: utf-8 -*-
"""Testy czystej logiki ze wspólnego modułu: rozpoznawanie/usuwanie chwytów,
formatowanie tonacji, slug, parsowanie pliku pieśni."""
import pytest
import common


@pytest.mark.parametrize("tok", [
    "G", "D", "e", "h", "A7", "Cmaj7", "D/F#", "gis", "fis", "Dsus2", "Bm7",
    "Asus4", "H7", "|", "/x2", "(", "[/]",
    # warianty zapisu naprawione po zgłoszeniu (nawiasy wewnętrzne, łączenie „-", wiodący „/")
    "G(7)", "(h)", "(fis)", "G/h", "h-A-h", "/D-Dsus4", "N.C.",
])
def test_is_chord_positive(tok):
    assert common.is_chord(tok)


@pytest.mark.parametrize("tok", [
    "Chcemy", "wielbić", "Pan", "Jezu", "twarzy", "Panie", "życie", "Tobie",
    "miłość", "świat",
])
def test_is_chord_negative(tok):
    assert not common.is_chord(tok)


def test_strip_chords_removes_chord_lines_and_capo():
    body = "\n".join([
        "Capo 1",
        " G        D",
        "Pan kocha mnie   A7",
        " e   A   D",
        "i prowadzi mnie",
    ])
    assert common.strip_chords(body) == ["Pan kocha mnie", "i prowadzi mnie"]


def test_strip_chords_keeps_lyrics_without_chords():
    body = "Idzie mój Pan, idzie mój Pan"
    assert common.strip_chords(body) == ["Idzie mój Pan, idzie mój Pan"]


def _run(line):
    import re
    toks = [t for t in re.split(r"(\s+)", line) if t != ""]
    ns = [i for i, t in enumerate(toks) if t.strip()]
    return {toks[i] for i in common.chord_run(toks, ns)}


def test_chord_run_trailing():
    # tylko końcowy ciąg akordów, słowa tekstu nietknięte
    assert _run("Panie, któż jak Ty, od wieków   e C G(7)") == {"e", "C", "G(7)"}


def test_chord_run_legenda():
    # linia-legenda: wszystkie akordy kolorowane, etykiety sekcji zostają tekstem
    got = _run("zwrotka: E H A  |  ref.: E H cis A  |  bridge: H E A")
    assert got == {"E", "H", "A", "cis", "|"}
    assert "zwrotka:" not in got and "ref.:" not in got


def test_chord_run_nie_lapie_lirycznego_dwukropka():
    # słowo z dwukropkiem (NIE nazwa sekcji) nie robi z wersu legendy
    assert _run("Powiedziałeś:   F") == {"F"}


@pytest.mark.parametrize("tok,exp", [("zwrotka:", True), ("ref.:", True), ("bridge:", True),
                                     ("Powiedziałeś:", False), ("Pan", False)])
def test_is_section_label(tok, exp):
    assert common.is_section_label(tok) is exp


def test_build_version_zwraca_str():
    assert isinstance(common.build_version(), str)


def test_chords_json_poprawny():
    data = common.load_chords()
    assert data["voicings"], "brak wojsingów"
    shapes = [v["frets"] for vs in data["voicings"].values() for v in vs]
    for v in data.get("chords", {}).values():          # akord → lista pozycji (lub stary format: jedna)
        shapes += v if isinstance(v[0], list) else [v]
    for f in shapes:
        assert len(f) == 6, f"nie 6 strun: {f}"
        for x in f:
            assert x == "x" or (isinstance(x, int) and 0 <= x <= 24), f"zła wartość progu {x!r} w {f}"


def test_kazdy_akord_bazy_ma_ksztalt():
    # każdy chwyt użyty w bazie ma diagram w chords.json['chords'] (pokrycie hovera)
    import glob, os, re
    shapes = common.load_chords().get("chords", {})
    brak = set()
    for p in glob.glob(os.path.join(common.DB, "**", "*.md"), recursive=True):   # wszystkie kolekcje
        if os.path.basename(p).startswith("_"): continue
        s = common.parse_md(p)
        for line in s["body"].split("\n"):
            toks = [t for t in re.split(r"(\s+)", line) if t != ""]
            ns = [i for i, t in enumerate(toks) if t.strip()]
            for i in common.chord_run(toks, ns):
                t = toks[i].strip()
                if common._MARK.fullmatch(t) or common._REP.fullmatch(t) or common.is_section_label(t):
                    continue
                base = re.sub(r"[()\[\]]", "", t).split("/")[0].split("-")[0].strip(".,;")
                if base and common.is_chord(base) and base not in shapes:
                    brak.add(base)
    assert not brak, "akordy bez kształtu w chords.json: " + ", ".join(sorted(brak))


def test_wojsingi_brzmia_jak_akord():
    # każda pozycja w chords.json['chords'] daje dokładnie dźwięki akordu, z prymą (lub dźwiękiem po „/”) w basie
    import chord_finder as cf
    for name, vs in common.load_chords()["chords"].items():
        spec = cf.chord_spec(name)
        if not spec: continue
        root, req, opt, bass = spec
        for f in (vs if isinstance(vs[0], list) else [vs]):
            snd = [i for i, x in enumerate(f) if x != "x"]
            ints = {(cf.TUNING[i] + f[i] - root) % 12 for i in snd}
            assert (cf.TUNING[snd[0]] + f[snd[0]]) % 12 == bass or vs.index(f) == 0, f"{name} {f}: zły bas"
            if vs.index(f) > 0:                       # pierwsza = ręczna (np. inwersja); generowane ściśle
                assert req <= ints <= (req | opt), f"{name} {f}: dźwięki {sorted(ints)}"


def test_hmm_to_nie_akord():
    assert not common.is_chord("hmm") and not common.is_chord("Hmm,")
    assert common.is_chord("h") and common.is_chord("hmaj7")


@pytest.mark.parametrize("raw,canon", [
    ("Am", "a"), ("Dm", "d"), ("C#m7", "cis7"), ("C#7", "Cis7"), ("F#", "Fis"),
    ("F#m11", "fis11"), ("G#m7", "gis7"), ("G#m7b5", "gis7b5"), ("Bm7", "h7"),
    ("B7", "B7"), ("Cmaj7", "Cmaj7"), ("Bsus4", "Bsus4"), ("Esus2", "Esus2"),
    ("g", "g"), ("cis7", "cis7"), ("H", "H"),
])
def test_canon_chord(raw, canon):
    assert common.canon_chord(raw) == canon


@pytest.mark.parametrize("pl,us", [
    ("cis7", "C#m7"), ("Cis7", "C#7"), ("h7", "Bm7"), ("B7", "Bb7"),
    ("a", "Am"), ("e", "Em"), ("G", "G"), ("h", "Bm"), ("fis", "F#m"), ("H", "B"),
])
def test_to_american(pl, us):
    assert common.to_american(pl) == us


@pytest.mark.parametrize("tok,canon", [
    ("D/F#", "D/Fis"), ("h-A-h", "h-A-h"), ("(h)", "(h)"), ("G(7)", "G(7)"),
    ("/bis", "/bis"),   # marker powtórzenia — NIE akord, zostaje nietknięty
    ("/x2", "/x2"), ("|", "|"),
])
def test_map_chord_token(tok, canon):
    assert common.map_chord_token(tok, common.canon_chord) == canon


def test_baza_bez_notacji_miedzynarodowej():
    # po unifikacji w chwytach nie powinno być „#" ani międzynarodowego minoru (Am/Dm/Bm…)
    import glob, re, os
    bad = []
    for p in glob.glob(os.path.join(common.DB, "**", "*.md"), recursive=True):   # wszystkie kolekcje
        if os.path.basename(p).startswith("_"): continue
        s = common.parse_md(p)
        for line in s["body"].split("\n"):
            toks = [t for t in re.split(r"(\s+)", line) if t != ""]
            ns = [i for i, t in enumerate(toks) if t.strip()]
            for i in common.chord_run(toks, ns):
                t = toks[i]
                if common.map_chord_token(t, common.canon_chord) != t:
                    bad.append(f"{os.path.basename(p)}: {t}")
    assert not bad, "nieskanoniczne chwyty w bazie:\n" + "\n".join(bad)


@pytest.mark.parametrize("raw,expected", [
    ("G", "G-dur"),
    ("e", "e-moll"),
    ("d / e", "d-moll / e-moll"),
    ("a (capo 1)", "a-moll (capo 1)"),
    ("", ""),
])
def test_fmt_key(raw, expected):
    assert common.fmt_key(raw) == expected


@pytest.mark.parametrize("title,expected", [
    ("Cóż Ci Jezu damy", "coz-ci-jezu-damy"),
    ("Będę śpiewać", "bede-spiewac"),
    ("Idzie mój Pan", "idzie-moj-pan"),
    ("Łódź — Wełna", "lodz-welna"),
])
def test_slug(title, expected):
    assert common.slug(title) == expected


def test_parse_md(tmp_path):
    p = tmp_path / "x.md"
    p.write_text(
        "# Przykład\n\n- **Przeznaczenie:** na komunię\n- **Tonacja:** G\n\n"
        "```\n A   D\nLinia tekstu\n```\n",
        encoding="utf-8",
    )
    s = common.parse_md(str(p))
    assert s["title"] == "Przykład"
    assert s["section"] == "na komunię"
    assert s["key"] == "G"
    assert "Linia tekstu" in s["body"]
    assert s["stub"] is False


def test_parse_md_stub(tmp_path):
    p = tmp_path / "stub.md"
    p.write_text("# Stub\n\n- **Przeznaczenie:** dla dzieci\n\n> ⚠️ Tekst do uzupełnienia.\n", encoding="utf-8")
    s = common.parse_md(str(p))
    assert s["stub"] is True
    assert s["body"] == ""
