# -*- coding: utf-8 -*-
"""Chwyty dopisywane nad kolejnymi zwrotkami (common.verse_chords) i ich HTML na stronie (site.py)."""
import os, re
import common
from common import sylaby, verse_chords

CICHA = os.path.join(common.DB, "koledy", "cicha-noc.md")


def _syl(t):
    return [t[a:b] for a, b in sylaby(t)]


def _chords(line):
    return [(m.start(), m.group()) for m in re.finditer(r"\S+", line)]


def test_sylabizacja_polska():
    assert _syl("Cicha noc, święta noc,") == ["Ci", "cha", "noc", "świę", "ta", "noc"]
    assert _syl("Pastuszkowie od swych trzód") == ["Pas", "tusz", "ko", "wie", "od", "swych", "trzód"]
    assert _syl("Nad Dzieciątka snem") == ["Nad", "Dzie", "ciąt", "ka", "snem"]
    assert len(sylaby("ludziom")) == 2            # „i" przed samogłoską nie tworzy sylaby
    assert len(sylaby("nauka")) == 3
    assert sylaby("w z") == []                     # wyrazy bez samogłosek
    assert _syl("1. Ave")[0] == "A"                # numer zwrotki to nie sylaba


def test_cicha_noc_z_modelu_nut_jak_w_projekcie():
    s = common.parse_md(CICHA)
    lines, gen = verse_chords(s["body"], s["music"])
    assert len(gen) == 12                          # 2 zwrotki × 6 linii
    by_text = {lines[i + 1]: _chords(lines[i]) for i in gen}
    # oczekiwane pozycje jak w projekcie (text.json)
    assert by_text["2. Cicha noc, święta noc,"] == [(3, "C")]
    assert by_text["Pastuszkowie od swych trzód"] == [(0, "d"), (13, "G7"), (22, "C")]
    assert by_text["Biegną wielce zadziwieni"] == [(0, "F"), (14, "C")]
    assert by_text["Za anielskim głosem pieni,"] == [(0, "F"), (13, "C")]
    assert by_text["Gdzie się spełnił cud,"] == [(0, "d"), (10, "G7"), (18, "C")]
    assert by_text["Gdzie się spełnił cud."] == [(10, "G7"), (18, "C")]
    assert by_text["Narodzony Boży Syn,"] == [(0, "d"), (10, "G7"), (15, "C")]
    assert by_text["Odkupienie win,"] == [(0, "d"), (4, "G7"), (11, "C")]
    # zwrotka 1 bez zmian
    assert lines[:12] == s["body"].split("\n")[:12]


def test_bez_nut_sylabizacja_daje_to_samo():
    s = common.parse_md(CICHA)
    assert verse_chords(s["body"], None) == verse_chords(s["body"], s["music"])


def test_piesn_bez_nut_sylabizacja():
    body = (" G       D\n1. Idzie noc i dzień,\n\n2. Płynie rzeka znów,\n\n3. Wiatr na łące gra,")
    lines, gen = verse_chords(body)
    assert [lines[i + 1] for i in sorted(gen)] == ["2. Płynie rzeka znów,", "3. Wiatr na łące gra,"]
    # G przed pierwszą sylabą (nad numerem) zostaje przed nią; D nad „noc" (sylaba 2) → „rze"
    assert _chords(lines[min(gen)]) == [(1, "G"), (10, "D")]
    # „Wiatr" = jedna sylaba („i" przed samogłoską), więc sylaba 2 = „łą"
    assert _chords(lines[max(gen)]) == [(1, "G"), (12, "D")]


def test_nie_dopisuje_gdy_zwrotki_maja_chwyty_albo_inna_dlugosc():
    with_ch = " C\n1. La la\n\n D\n2. Li li"
    assert verse_chords(with_ch)[1] == set()
    uneven = " C\n1. La la\n\n2. Li li\nlo lo"
    assert verse_chords(uneven)[1] == set()
    no_ch = "1. La la\n\n2. Li li"
    assert verse_chords(no_ch)[1] == set()


def test_refren_pomijany():
    body = (" C        G\nRef. Śpiewaj głośno\n\n 1. Raz dwa trzy\n\n 2. Cztery pięć")
    assert verse_chords(body)[1] == set()       # zwrotka 1 bez chwytów, refren nie jest zwrotką 1
    body = (" C   G\n1. Raz dwa\n\nRef. Hej hej\n\n2. Trzy czte")
    lines, gen = verse_chords(body)
    assert [lines[i + 1] for i in gen] == ["2. Trzy czte"]


def test_html_dopisanych_chwytow_ma_klase_gen():
    import importlib.util                     # „site" koliduje z modułem stdlib — ładujemy po ścieżce
    spec = importlib.util.spec_from_file_location("site_spiewnik", os.path.join(common.SRC, "site.py"))
    site = importlib.util.module_from_spec(spec); spec.loader.exec_module(site)
    s = common.parse_md(CICHA)
    lines, gen = verse_chords(s["body"], s["music"])
    html = site.render_body_html("\n".join(lines), gen)
    assert html.count('<span class="ch gen">') == 26          # 12 linii, 26 chwytów
    assert '<div class="ln chordline">   <span class="ch gen">C</span></div>' in html
    # zwrotka 1: zwykłe chwyty, ta sama struktura co wcześniej
    assert site.render_body_html(s["body"]).count('<span class="ch">') == html.count('<span class="ch">')
    assert site.render_body_html(s["body"]) == site.render_body_html(s["body"], set())


def test_zwrotka_o_innym_metrum_zostaje_bez_chwytow():
    # wolny tekst: zwrotka 2 ma linie o wiele dłuższe niż zwrotka 1 → bez chwytów; zwrotka 3 (±1 sylaba) dostaje
    body = (" C          G\n1. Panie, przyjdź do nas,\n a         F\nzostań z nami dziś.\n\n"
            "2. Ty, który przez wszystkie wieki prowadzisz swój lud,\nkażdego dnia, w każdej godzinie, bądź przy nas.\n\n"
            "3. Duchu, zstąp na nas,\nzostań z nami dziś.")
    lines, gen = verse_chords(body)
    assert [lines[i + 1] for i in sorted(gen)] == ["3. Duchu, zstąp na nas,", "zostań z nami dziś."]
    # jedna sylaba różnicy w linii to jeszcze to samo metrum
    lines, gen = verse_chords(" C   G\n1. Raz dwa trzy\n\n2. Raz dwa trzy sto")
    assert [lines[i + 1] for i in gen] == ["2. Raz dwa trzy sto"]
    lines, gen = verse_chords(" C   G\n1. Raz dwa trzy\n\n2. Raz dwa trzy sto pięć")
    assert gen == set()


def test_piesn_religijna_wolny_tekst_bez_dopisanych_chwytow():
    path = os.path.join(common.DB, "religijne", "dzieki-ci-panie-za-cialo-twe-i-krew.md")
    s = common.parse_md(path)
    assert verse_chords(s["body"], s["music"])[1] == set()


def test_skrocony_refren_w_kolejnych_zwrotkach():
    """Zwrotka 2 krótsza o refren skrócony „…" — chwyty nad jej liniami, skrót bez chwytów."""
    body = ("   C       G\n1. Ala ma kota,\nC       G\nOla ma psa.\nF        C\nChwała na wysokości,\nG     C\nPokój ziemi.\n\n"
            "2. Ela ma rybkę,\nUla ma kurę.\nChwała na wysokości...")
    lines, gen = common.verse_chords(body)
    assert len(gen) == 2
    out = "\n".join(lines)
    assert "Chwała na wysokości..." in out
    i = lines.index("Chwała na wysokości...")
    assert lines[i - 1].strip() == "Ula ma kurę." and not common.is_chord_line(lines[i - 1])
