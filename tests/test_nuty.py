# -*- coding: utf-8 -*-
"""Parser ABC (zrodla/nuty.py) → model nut oraz parse_md z drugim blokiem ```abc."""
import os, re, json
import pytest
import common
from nuty import parse_abc, parse_key, ABCError, verse_line_syllables

HDR = "X:1\nM:6/8\nL:1/8\nK:C\n"


def notes(m, v=0):
    return m["voices"][v]["notes"]


def test_dlugosci_i_czas():
    m = parse_abc(HDR + "G3 A G2 | E6 |]")
    assert [(n["t"], n["dur"], n["bar"]) for n in notes(m)] == [(0, 3, 0), (3, 1, 0), (4, 2, 0), (6, 6, 1)]
    assert m["unit"] == 8 and m["meter"] == [6, 8]
    assert len(m["bars"]) == 2


def test_ulamki_przechodza_na_mniejsza_jednostke():
    # /2 przy L:1/8 → jednostka 1/16, wszystko przeliczone
    m = parse_abc("X:1\nM:2/4\nL:1/8\nK:C\nC/2 D/2 E F3/2 G/ | c4 |]")
    assert m["unit"] == 16
    assert [n["dur"] for n in notes(m)] == [1, 1, 2, 3, 1, 8]
    assert [n["t"] for n in notes(m)] == [0, 1, 2, 4, 7, 8]
    assert [n["bar"] for n in notes(m)] == [0, 0, 0, 0, 0, 1]
    assert m["beat"] == 4                     # ćwierćnuta = 4 szesnastki


def test_oktawy_i_indeks_diatoniczny():
    m = parse_abc(HDR + "C, C c c' B, |]")
    ns = notes(m)
    assert [n["d"] for n in ns] == [21, 28, 35, 42, 27]
    assert [n["midi"] for n in ns] == [48, 60, 72, 84, 59]
    assert ns[1]["d"] == 28 and parse_abc(HDR + "G |]")["voices"][0]["notes"][0]["d"] == 32


def test_znaki_z_tonacja_i_w_takcie():
    # G-dur: F = Fis bez znaku; =F rysuje kasownik i obowiązuje do końca taktu; po kresce wraca Fis
    m = parse_abc("X:1\nM:4/4\nL:1/4\nK:G\nF =F F ^F | F _B B c |]")
    ns = notes(m)
    assert m["key"] == {"name": "G", "fifths": 1}
    assert [n["midi"] for n in ns] == [66, 65, 65, 66, 66, 70, 70, 72]
    assert [n["acc"] for n in ns] == [None, "n", None, "#", None, "b", None, None]


def test_znaki_przy_kluczu_bemolowe_i_moll():
    assert parse_key("F") == {"name": "F", "fifths": -1}
    assert parse_key("Bb") == {"name": "B", "fifths": -2}      # polskie B = Bb
    assert parse_key("B") == {"name": "H", "fifths": 5}
    assert parse_key("Dm") == {"name": "d", "fifths": -1}
    assert parse_key("F#m") == {"name": "fis", "fifths": 3}
    assert parse_key("Eb major") == {"name": "Es", "fifths": -3}
    m = parse_abc("X:1\nM:3/4\nL:1/4\nK:Dm\nB A =B |]")
    assert [n["midi"] for n in notes(m)] == [70, 69, 71]
    assert [n["acc"] for n in notes(m)] == [None, None, "n"]


def test_pauzy():
    m = parse_abc(HDR + "z3 G3 | z6 |]")
    ns = notes(m)
    assert ns[0] == {"t": 0, "dur": 3, "rest": True, "bar": 0}
    assert ns[2] == {"t": 6, "dur": 6, "rest": True, "bar": 1}


def test_ligatury_i_tekst_pomija_kontynuacje():
    m = parse_abc(HDR + "G3- G3 | A6 |]\nw: Ach ty")
    ns = notes(m)
    assert ns[0]["tie"] is True and ns[1]["tie"] is False
    assert [n["lyr"] for n in ns] == [["Ach"], [""], ["ty"]]


def test_ligatura_przez_kreske_niesie_znak():
    m = parse_abc("X:1\nM:3/4\nL:1/4\nK:C\nA B ^c- | c d e |]")
    ns = notes(m)
    assert ns[2]["midi"] == 73 and ns[3]["midi"] == 73 and ns[3]["acc"] is None


def test_wiele_zwrotek_i_przedluzenia():
    abc = HDR + "G3 A G2 | E6 |\nw: Ci-cha noc,_\nw: Ci-cha noc,_\nw: A-b *\n"
    m = parse_abc(abc)
    assert m["verses"] == 3
    assert [n["lyr"] for n in notes(m)] == [["Ci", "Ci", "A"], ["cha", "cha", "b"], ["noc,", "noc,", ""], ["", "", ""]]


def test_mapowanie_linii_na_takty():
    abc = HDR + "G6 | A6 |\nw: a b\nc6 | d6 | e6 |\nw: c d e\nf6 |]\nw: f\n"
    m = parse_abc(abc)
    assert m["lines"] == [[0, 1], [2, 4], [5, 5]]
    assert verse_line_syllables(m, 0, 1) == ["c", "d", "e"]


def test_akordy_na_takt_przechodza_dalej():
    m = parse_abc(HDR + '"C"G6 | G6 | "d"A3 "G7"B3 | c6 |]')
    assert [b["chord"] for b in m["bars"]] == ["C", "C", "d", "G7"]
    m = parse_abc(HDR + 'G6 | "H7"B6 |]')
    assert [b["chord"] for b in m["bars"]] == [None, "H7"]


def test_glosy_klucze_i_tekst_tylko_w_glosie_z_w():
    abc = ('X:1\n%%opracowanie przykładowe\nM:6/8\nL:1/8\nQ:3/8=50\nK:C\n'
           'V:S name="Sopran" clef=treble\nV:B name="Bas" clef=bass\n'
           '[V:S] "C"G6 | E6 |]\nw: noc_\n[V:B] C,6 | C,6 |]\n')
    m = parse_abc(abc)
    assert [(v["id"], v["name"], v["clef"]) for v in m["voices"]] == [("S", "Sopran", "treble"), ("B", "Bas", "bass")]
    assert all("lyr" in n for n in m["voices"][0]["notes"])
    assert all("lyr" not in n for n in m["voices"][1]["notes"])
    assert m["sample"] is True and m["tempo"] == 50 and m["beat"] == 3
    assert parse_abc(abc, tempo=66)["tempo"] == 66        # Tempo z .md ma pierwszeństwo


def test_kreski_taktowe_rozne():
    m = parse_abc("X:1\nM:2/4\nL:1/4\nK:C\n|: C D :| E F || G A |]")
    assert [n["bar"] for n in notes(m)] == [0, 0, 1, 1, 2, 2]


def test_bledy_skladni():
    with pytest.raises(ABCError):
        parse_abc(HDR + "G3 H3 |]")
    with pytest.raises(ABCError):
        parse_abc(HDR + "G6 |]\nw: a b c")


def test_cicha_noc_zgodna_z_prototypem():
    s = common.parse_md(os.path.join(common.DB, "koledy", "cicha-noc.md"))
    m = s["music"]
    assert s["tempo"] == 50 and m["tempo"] == 50 and m["sample"] is True
    assert [v["id"] for v in m["voices"]] == ["S", "A", "T", "B"]
    assert m["lines"] == [[0, 3], [4, 7], [8, 11], [12, 15], [16, 19], [20, 22]]
    assert [b["chord"] for b in m["bars"]] == "C C C C d G7 G7 C F F C C F F C C d G7 C C C G7 C".split()
    S = m["voices"][0]["notes"]
    assert len(S) == 47 and sum(1 for n in S if n["lyr"][0]) == 39
    assert [n["lyr"][1] for n in S if n["lyr"][1]][:7] == ["Ci", "cha", "noc,", "świę", "ta", "noc,", "Pa"]
    json.dumps(m)                                  # serializowalny do window.SONGS


def test_parse_md_wstecznie_zgodne(tmp_path):
    # pierwszy blok bez zmian; drugi blok abc i Tempo opcjonalne
    p = tmp_path / "x.md"
    p.write_text("# X\n\n- **Tonacja:** C\n\n```\n C\nLa la\n```\n", encoding="utf-8")
    s = common.parse_md(str(p))
    assert s["body"] == " C\nLa la" and s["abc"] == "" and s["music"] is None and s["tempo"] is None
    p.write_text("# X\n\n- **Tonacja:** C\n- **Tempo:** 72\n\n```\n C\nLa la\n```\n\n```abc\n" + HDR + "C6 |]\n```\n",
                 encoding="utf-8")
    s2 = common.parse_md(str(p))
    assert s2["body"] == s["body"] and s2["key"] == "C" and s2["section"] == s["section"]
    assert s2["tempo"] == 72 and s2["music"]["tempo"] == 72 and s2["abc"].startswith("X:1")


def test_parse_md_zly_abc_podaje_plik(tmp_path):
    p = tmp_path / "zly.md"
    p.write_text("# X\n\n```\nLa\n```\n\n```abc\nX:1\nK:C\nC Q\n```\n", encoding="utf-8")
    with pytest.raises(ValueError, match="zly.md"):
        common.parse_md(str(p))


def test_pdf_nuty_strona_na_piesn_i_pomija_bez_nut(tmp_path):
    import pdf_nuty
    out = pdf_nuty.build("koledy", out=str(tmp_path / "n.pdf"))
    data = open(out, "rb").read()
    assert data.startswith(b"%PDF")
    from books import get_book, load_book
    with_music = [s for s in load_book(get_book("koledy"))[0] if s["music"]]
    assert int(re.search(rb"/Count (\d+)", data).group(1)) >= len(with_music)   # pieśń od nowej strony, duże nuty: często 2 strony
    assert pdf_nuty.build("polskie", out=str(tmp_path / "p.pdf")) is None     # brak nut → brak PDF
    assert not (tmp_path / "p.pdf").exists()


def test_uklad_partytury_cicha_noc():
    import pdf_nuty
    m = common.parse_md(os.path.join(common.DB, "koledy", "cicha-noc.md"))["music"]
    items, h = pdf_nuty.score(m, 56, 0, 682, 5.5, 5, 18, 12)
    kinds = [e[0] for e in items]
    assert kinds.count("head") == 47 * 3 + 23                    # wszystkie nuty S/A/T + bas
    assert kinds.count("glyph") == 5 * 2                         # klucz G i F w każdym z 5 systemów
    assert [e[6] for e in items if e[0] == "text" and e[4] == "semi" and e[6] not in ("S A", "T B")][:3] == ["C", "d", "G7"]
    assert sum(1 for e in items if e[0] == "lyric") == 39        # sylaby 1. zwrotki
    assert 0 < h < 1000


def test_pdf_nuty_stopka_z_domena_koled(tmp_path, monkeypatch):
    import pdf_nuty
    sites = []
    orig = pdf_nuty.page_for_song
    monkeypatch.setattr(pdf_nuty, "page_for_song", lambda pdf, s, nr, title, site: (sites.append(site), orig(pdf, s, nr, title, site)))
    pdf_nuty.build("koledy", out=str(tmp_path / "n.pdf"))
    assert sites and set(sites) == {"koledy.zdanowicz.dev"}


# ---- wszystkie kolędy z nutami: model się czyta, takty pełne, cztery głosy w zasięgach ----
_KOLEDY = os.path.join(os.path.dirname(__file__), "..", "Baza_piesni", "koledy")
_Z_NUTAMI = sorted(f for f in os.listdir(_KOLEDY)
                   if f.endswith(".md") and not f.startswith("_")
                   and "```abc" in open(os.path.join(_KOLEDY, f), encoding="utf-8").read())
_ZAKRES = {"S": (55, 84), "A": (55, 74), "T": (48, 67), "B": (40, 62)}   # MIDI: G3–C6, G3–D5, C3–G4, E2–D4


def test_kolędy_z_nutami_sa():
    assert len(_Z_NUTAMI) >= 14


@pytest.mark.parametrize("plik", _Z_NUTAMI)
def test_kolęda_nuty_spojne(plik):
    from nuty import bar_units
    s = common.parse_md(os.path.join(_KOLEDY, plik))
    m = s["music"]
    assert m and m["verses"] >= 1 and m["tempo"]
    assert [v["id"] for v in m["voices"]] == ["S", "A", "T", "B"]
    bu, nb = bar_units(m), len(m["bars"])
    for v in m["voices"]:
        per_bar = [0] * nb
        for n in v["notes"]:
            per_bar[n["bar"]] += n["dur"]
        assert per_bar == [bu] * nb, (plik, v["id"], per_bar)
        lo, hi = _ZAKRES[v["id"]]
        for n in v["notes"]:
            if not n.get("rest"):
                assert lo <= n["midi"] <= hi, (plik, v["id"], n)
    # każda zwrotka ma sylaby w każdej linii nut
    for z in range(m["verses"]):
        for li in range(len(m["lines"])):
            assert verse_line_syllables(m, z, li), (plik, z, li)
