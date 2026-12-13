# -*- coding: utf-8 -*-
"""Nuty z chwytów (zrodla/akordy.py): parser polskiej notacji, czas (sylaba = ćwierćnuta, pełne takty),
mapa textLines zgodna z LINES w app.js, eksport na stronę i wykluczenie z PDF nut."""
import os
import common
import akordy
from akordy import parse_chord, auto_music, pieces

NIE_MA = os.path.join(common.DB, "koledy", "nie-ma-nie-ma-ciebie-kayah-i-bregovic.md")


def _pcs(name):
    return sorted(p for p, _ in akordy._tone_pcs(parse_chord(name)))


def _bass_pc(name):
    return akordy.bass_note(parse_chord(name))[0] % 12


# --- parser chwytów ---
def test_polska_notacja_dur_moll_h_b():
    assert _pcs("e") == [4, 7, 11]                 # e-moll
    assert _pcs("h") == [2, 6, 11]                 # h-moll = Bm
    assert _pcs("H") == [3, 6, 11]                 # H = B-dur
    assert _pcs("B") == [2, 5, 10]                 # B = B♭-dur
    assert _pcs("fis") == [1, 6, 9]
    assert _pcs("Fis") == [1, 6, 10]
    assert _pcs("Es") == [3, 7, 10]
    assert _pcs("As") == [0, 3, 8]
    assert _pcs("Am") == _pcs("a")                 # zapis międzynarodowy też działa


def test_sufiksy():
    assert _pcs("G7") == [2, 5, 7, 11]
    assert _pcs("e7") == [2, 4, 7, 11]
    assert _pcs("Gmaj7") == [2, 6, 7, 11]
    assert _pcs("Dsus4") == [2, 7, 9]
    assert _pcs("Esus2") == [4, 6, 11]
    assert _pcs("Disdim") == [3, 6, 9]
    assert _pcs("G(7)") == _pcs("G7")             # nawiasy jak w bazie
    assert len(parse_chord("fis11")["tones"]) <= 4    # zwarte położenie: najwyżej 4 dźwięki


def test_przewroty_bas_po_ukosniku():
    assert _bass_pc("e/H") == 11
    assert _bass_pc("Fis/Ais") == 10
    assert _bass_pc("Cis/Eis") == 5
    assert _bass_pc("G/Fis") == 6
    assert _bass_pc("D") == 2                      # bez przewrotu: pryma
    for name in ("e/H", "C", "Fis/Ais", "h", "B", "Es"):
        m = akordy.bass_note(parse_chord(name))[0]
        assert 40 <= m <= 51                       # E2 … Es3


def test_nc_i_nieznane():
    assert parse_chord("N.C.")["rest"] is True
    assert akordy.chord_tokens("|") == [] and akordy.chord_tokens("/x2") == []
    assert [c["name"] for c in akordy.chord_tokens("h-A-h")] == ["h", "A", "h"]
    c = parse_chord("Gq")                          # nieznany sufiks → sama pryma
    assert c["unknown"] and c["tones"] == [(0, 0)]


def test_zwarte_polozenie_prowadzone_najblizej():
    v1 = akordy.voice_chord(parse_chord("C"), None)
    v2 = akordy.voice_chord(parse_chord("F"), v1)
    for v in (v1, v2):
        ms = [m for m, _ in v]
        assert 60 <= ms[0] and ms[-1] <= 79 and ms[-1] - ms[0] < 12
    assert sum(abs(a - b) for (a, _), (b, _) in zip(v1, v2)) <= 4     # C → F: C-E-G → C-F-A


# --- czas ---
def test_pieces_pelne_dlugosci_w_takcie():
    assert pieces(0, 8) == [(0, 8)]
    assert pieces(2, 6) == [(2, 6)]
    assert pieces(4, 8) == [(4, 4), (8, 4)]        # przez kreskę taktową → ligatura
    assert pieces(3, 5) == [(3, 1), (4, 4)]
    for t in range(8):
        for d in range(1, 17):
            ps = pieces(t, d)
            assert sum(x for _, x in ps) == d
            assert all(x in (1, 2, 3, 4, 6, 8) and (a % 8) + x <= 8 for a, x in ps)


def test_sylaba_cwiercnuta_linia_od_taktu_pelne_takty():
    lines = ["C        G", "Ala ma kota", "", "a", "Kot ma Alę i psa"]
    m = auto_music(lines, "C")
    ak, bas = m["voices"]
    assert (ak["name"], ak["clef"], bas["name"], bas["clef"]) == ("Akordy", "treble", "Bas", "bass")
    assert m["auto"] and m["verses"] == 1 and m["meter"] == [4, 4] and m["unit"] == 8 and m["tempo"] == 90
    sung = [n for n in ak["notes"] if n.get("lyr")]
    assert [n["lyr"][0] for n in sung[:5]] == ["A", "la", "ma", "ko", "ta"]
    assert [n["t"] for n in sung[:5]] == [0, 2, 4, 6, 8]            # ćwierćnuta na sylabę
    assert sung[0]["chord"] == "C" and sung[4]["chord"] == "G"     # G nad „ta” (kolumna 9)
    assert m["lines"] == [[0, 1], [2, 3]]                          # 2. linia od nowego taktu
    end = max(n["t"] + n["dur"] for n in ak["notes"])
    assert end == len(m["bars"]) * 8                               # pełne takty
    assert ak["notes"][-1].get("rest")                             # koniec dopełnia pauza
    assert [b["chord"] for b in m["bars"]] == ["C", "G", "a", "a"]


def test_chwyty_na_koncu_linii_rowno_po_sylabach():
    m = auto_music(["Ala ma ko-ta i psa   G C D"], "G")
    labs = [(n["lyr"][0], n.get("chord")) for n in m["voices"][0]["notes"] if n.get("lyr")]
    assert labs[0] == ("A", "G") and labs[2] == ("ma", "C") and labs[4] == ("ta", "D")


def test_nc_pauza_i_dwa_chwyty_na_sylabie():
    m = auto_music(["G N.C.      D", "Hej,   Bóg się"], "G")
    ns = m["voices"][0]["notes"]
    assert ns[0]["chord"] == "G" and ns[0]["dur"] == 1 and ns[0]["lyr"] == ["Hej"]
    assert ns[1]["rest"] and ns[1]["chord"] == "N.C." and ns[1]["dur"] == 1
    assert ns[2]["rest"] and ns[2]["lyr"] == ["Bóg"]                # tekst pod pauzą (bez akordu)
    assert ns[3]["chord"] == "D"
    assert [n.get("rest", False) for n in m["voices"][1]["notes"][:2]] == [False, True]


def test_bez_chwytow_albo_tylko_legenda_brak_nut():
    assert auto_music(["Ala ma kota", "i psa"], "C") is None
    assert auto_music(["zwrotka: E H A  |  ref.: E H cis A", "", "1. Ty, światłość dnia"], "E") is None


# --- mapa textLines (jak LINES w app.js) ---
def _app_lines(lines):
    """Odtworzenie buildLines() z app.js na liniach HTML strony: grupy między pustymi, bez .chordline."""
    groups, cur = [], None
    for raw in lines:
        if raw.strip() == "":
            cur = None; continue
        if akordy._chordonly(raw):
            continue
        if cur is None:
            cur = []; groups.append(cur)
        cur.append(raw)
    return groups


def test_nie_ma_ciebie_textlines_po_kolei_przez_zwrotki():
    s = common.parse_md(NIE_MA)
    lines, _ = common.verse_chords(s["body"], None)
    m = auto_music(lines, s["key"], s["tempo"])
    assert m["key"] == {"name": "h", "fifths": 2}
    T, G = m["textLines"], _app_lines(lines)
    assert len(T) == len(m["lines"])
    assert T == sorted(T)                                          # kolejność druku
    assert G[T[0][0]][T[0][1]].strip() == "Zima na ramiona moje spadła"
    texts = [G[v][j].strip() for v, j in T]
    assert "[Zwrotka 1]" not in texts                              # etykiety nie są liniami nut
    assert texts.count("Nie ma, nie ma      ciebie") == 4
    assert texts.count("[Przygrywka]") == 3                        # przygrywka przypięta do etykiety
    assert len({v for v, _ in T}) == len(G)                        # każda grupa ma nuty
    # każda linia nut zaczyna się od taktu, następna zaraz po poprzedniej
    for (a0, a1), (b0, _) in zip(m["lines"], m["lines"][1:]):
        assert b0 == a1 + 1
    # zwrotka 3: N.C. na początku → pauzy z tekstem do D
    i = texts.index("Śnieg zasypał dzisiaj wszystkie drogi")
    b0 = m["lines"][i][0]
    first = next(n for n in m["voices"][0]["notes"] if n["bar"] == b0)
    assert first.get("rest") and first["chord"] == "N.C." and first["lyr"] == ["Śnieg"]
    # bas z przewrotu: e/H → H
    eh = next(n for n in m["voices"][0]["notes"] if n.get("chord") == "e/H")
    bas = next(n for n in m["voices"][1]["notes"] if n["t"] == eh["t"])
    assert bas["midi"] % 12 == 11


def test_strona_eksportuje_auto_a_abc_zostaje():
    import importlib.util                        # „site" koliduje z modułem stdlib — ładujemy po ścieżce
    spec = importlib.util.spec_from_file_location("site_spiewnik", os.path.join(common.SRC, "site.py"))
    site_mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(site_mod)
    from books import get_book
    data = site_mod.build_songs(get_book("koledy"))
    by = {d["title"]: d for d in data}
    assert by["Nie ma, nie ma ciebie (Kayah i Bregović)"]["music"]["auto"] is True
    assert not by["Cicha noc"]["music"].get("auto")


def test_pdf_nuty_nie_bierze_modeli_auto(tmp_path, monkeypatch):
    import pdf_nuty
    s = common.parse_md(NIE_MA)
    lines, _ = common.verse_chords(s["body"], None)
    s["music"] = auto_music(lines, s["key"], s["tempo"])
    monkeypatch.setattr(pdf_nuty, "load_book", lambda book: ([s], []))
    drawn = []
    monkeypatch.setattr(pdf_nuty, "page_for_song", lambda *a: drawn.append(a))
    assert pdf_nuty.build("koledy", out=str(tmp_path / "n.pdf")) is None
    assert drawn == []
