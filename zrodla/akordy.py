# -*- coding: utf-8 -*-
"""Nuty z chwytów: automatyczny model `music` dla pieśni bez bloku ```abc (strona, nie PDF).

Cała pieśń = jeden przebieg (`verses: 1`); linie nut = kolejne linie tekstu w kolejności druku
(bez linii chwytów, pustych i etykiet „[Zwrotka 1]”). Chwyty linii: z linii chwytów nad tekstem
(kolumna → sylaba), z chwytów na końcu linii (równo po sylabach) albo z linii dopisanych przez
`common.verse_chords`; linia bez chwytów = trwa poprzedni akord, „N.C.” = pauza. Czas: sylaba =
ćwierćnuta (dwa chwyty na jednej sylabie = dwie ósemki), każda linia zaczyna się od nowego taktu,
ostatni akord linii trwa do końca taktu (koniec pieśni dopełnia pauza). Metrum 4/4, L:1/8.

Głosy: „Akordy” (klucz wiolinowy, akord w zwartym położeniu ok. E4–E5 prowadzony najbliżej
poprzedniego, nuta na każdą sylabę; nuta główna = najniższy dźwięk, reszta w `more`) i „Bas”
(klucz basowy, pryma albo bas z przewrotu po „/”, E2–Es3, jedna nuta na akord z ligaturami).
Model dodatkowo ma `auto: true`, `textLines` ([grupa, linia] jak LINES w app.js) i `chord`
w nutach głosu Akordy (zmiana akordu w środku taktu). PDF nut tego modelu nie bierze."""
import re
from common import chord_run, is_section_label, _PL2US, _MARK, _REP
from nuty import LETTERS, PCS, key_alters, parse_key, _PL

UNIT = 8                    # jednostka: ósemka
BAR = 8                     # takt 4/4 w ósemkach
SYL = 2                     # sylaba = ćwierćnuta
INSTR = 4                   # chwyt w linii samych chwytów (przygrywka) = półnuta
TEMPO = 90
DUR_OK = (8, 6, 4, 3, 2, 1)  # długości do narysowania: cała, półnuta z kropką, …, ósemka
ACC_SIGN = {1: "#", -1: "b", 0: "n", 2: "x", -2: "bb"}

# --- parser chwytu (notacja polska jak w bazie) ---
_ROOT = re.compile(r"^([A-Ha-h])(is|es|s(?!us)|#|b(?![0-9]))?(.*)$")
_SUF = re.compile(r"maj7|maj|m(?=\d|$)|dim7|dim|aug|add9|add|sus2|sus4|sus|b9|#9|b5|#5|\+5|\+|13|11|9|7|6|5|4|2|0")


def _root(tok):
    """„Fis” → (litera 0..6, przesunięcie, moll?, reszta) albo None. Polskie H = B (litera 6), B = B♭."""
    m = _ROOT.match(tok)
    if not m:
        return None
    letter, acc, rest = m.group(1), m.group(2) or "", m.group(3)
    minor = letter.islower()
    U = letter.upper()
    if not minor and re.match(r"^m(?!aj)", rest):        # zapis międzynarodowy „Am”
        minor, rest = True, rest[1:]
    if U == "B" and not acc:
        L, alt = 6, -1                                      # polskie B = B♭
    elif U == "H":
        L, alt = 6, 0
    else:
        L, alt = LETTERS.index(U), 0
    alt += {"is": 1, "#": 1, "es": -1, "s": -1, "b": -1}.get(acc, 0)
    if U == "H" and acc in ("es", "s", "b"):               # „Hes” = B♭
        alt = -1
    return L, alt, minor, rest


def parse_chord(tok):
    """Token chwytu → {"name", "rest"} dla N.C. albo {"name", "tones": [(półtony, kroki)], "root": (L, alt),
    "bass": (L, alt)}; None, gdy to nie chwyt. Nieznany sufiks → sama pryma (`"unknown": True`)."""
    if tok.strip() == "N.C.":
        return {"name": "N.C.", "rest": True}
    t = re.sub(r"[()\[\]]", "", tok.strip()).strip(".,;…")
    if t.startswith("/"):
        t = t[1:]
    if not t:
        return None
    main, _, bass = t.partition("/")
    r = _root(main)
    if not r:
        return None
    L, alt, minor, rest = r
    third, fifth, extra, unknown, no3 = (3 if minor else 4, 2), (7, 4), [], False, False
    pos = 0
    has7 = False
    while pos < len(rest):
        m = _SUF.match(rest, pos)
        if not m:
            unknown = True
            break
        s = m.group(); pos = m.end()
        if s in ("maj7", "maj"):
            extra.append((11, 6)); has7 = True
        elif s == "m":
            third = (3, 2)
        elif s == "dim7":
            third, fifth = (3, 2), (6, 4); extra.append((9, 6)); has7 = True
        elif s == "dim":
            third, fifth = (3, 2), (6, 4)
        elif s == "0":                                       # półzmniejszony
            third, fifth = (3, 2), (6, 4); extra.append((10, 6)); has7 = True
        elif s in ("aug", "+", "#5", "+5"):
            fifth = (8, 4)
        elif s == "b5":
            fifth = (6, 4)
        elif s == "sus2" or (s == "2" and not extra):
            third = (2, 1)
        elif s in ("sus4", "sus", "4"):
            third = (5, 3)
        elif s == "5":
            no3 = True
        elif s == "6":
            extra.append((9, 5))
        elif s == "7":
            if not has7:
                extra.append((10, 6)); has7 = True
        elif s in ("9", "11", "13"):
            if not has7:
                extra.append((10, 6)); has7 = True
            extra.append({"9": (2, 1), "11": (5, 3), "13": (9, 5)}[s])
        elif s in ("add9", "add", "2"):
            extra.append((2, 1))
        elif s == "b9":
            extra.append((1, 1))
        elif s == "#9":
            extra.append((3, 1))
    if unknown:
        tones = [(0, 0)]
    else:
        tones = [(0, 0)] + ([] if no3 else [third]) + [fifth] + extra
        if len(tones) > 4:                                   # zwarte położenie: najwyżej 4 dźwięki, bez kwinty
            tones = [x for x in tones if x != fifth][:4]
    out = {"name": t, "root": (L, alt), "tones": tones, "bass": (L, alt)}
    if unknown:
        out["unknown"] = True
    if bass:
        b = _root(bass)
        if b:
            out["bass"] = (b[0], b[1])
    return out


def chord_tokens(tok):
    """Token z linii chwytów → lista akordów (sekwencja „h-A-h” = kolejne); markery (|, /x2) → []."""
    t = tok.strip()
    if not t or _MARK.fullmatch(t) and t != "N.C." or _REP.fullmatch(t):
        return []
    out = []
    for p in t.split("-"):
        c = parse_chord(p)
        if c:
            out.append(c)
    return out


# --- wysokości ---
def _pc(L, alt):
    return (PCS[LETTERS[L]] + alt) % 12


def _tone_pcs(c):
    """Dźwięki akordu: [(pc, litera)] — litera z kroku diatonicznego (pisownia)."""
    L, alt = c["root"]
    base = PCS[LETTERS[L]] + alt
    return [((base + s) % 12, (L + st) % 7) for s, st in c["tones"]]


def voice_chord(c, prev):
    """Zwarte położenie akordu ok. E4–E5, najbliżej poprzedniego (lista [(midi, litera)] rosnąco)."""
    tones = sorted(set(_tone_pcs(c)))
    best = None
    for r in range(len(tones)):
        rot = tones[r:] + tones[:r]
        for lo in range(60, 72):
            if lo % 12 != rot[0][0]:
                continue
            stack = [(lo, rot[0][1])]
            for pc, L in rot[1:]:
                m = stack[-1][0] + 1
                while m % 12 != pc:
                    m += 1
                stack.append((m, L))
            if stack[-1][0] > 79:
                continue
            ms = [x[0] for x in stack]
            mean = sum(ms) / len(ms)
            if prev:
                pm = [x[0] for x in prev]
                cost = sum(min(abs(a - b) for b in pm) for a in ms) + abs(ms[-1] - pm[-1]) + 0.2 * abs(mean - 69)
            else:
                cost = abs(mean - 68)
            if best is None or cost < best[0]:
                best = (cost, stack)
    return best[1]


def bass_note(c):
    L, alt = c["bass"]
    pc = _pc(L, alt)
    return (40 + (pc - 4) % 12, L)                          # E2 (40) … Es3 (51)


def spell(midi, L):
    """(midi, litera) → (d, przesunięcie) — d = oktawa*7 + krok jak w modelu z ABC."""
    for o in range(midi // 12 - 2, midi // 12 + 1):
        alt = midi - (12 * (o + 1) + PCS[LETTERS[L]])
        if -2 <= alt <= 2:
            return o * 7 + L, alt
    return (midi // 12 - 1) * 7 + L, 0


def pieces(t, dur):
    """Odcinek [t, t+dur) → [(t, d)] w taktach i długościach do narysowania (łączone ligaturą).
    Od 1. ćwierćnuty taktu: cała, półnuta z kropką, półnuta, ćwierćnuta z kropką…; od 2.: półnuta z kropką
    albo ćwierćnuta (bez półnuty przez środek taktu); od 3.: półnuta, ćwierćnuta z kropką…; od 4.: ćwierćnuta."""
    out = []
    while dur > 0:
        o = t % BAR
        room = min(dur, BAR - o)
        opts = {0: (8, 6, 4, 3, 2, 1), 2: (6, 2, 1), 4: (4, 3, 2, 1), 6: (2, 1)}.get(o, (1,))
        d = next(x for x in opts if x <= room)
        out.append((t, d)); t += d; dur -= d
    return out


# --- tekst ---
_LABEL_LINE = re.compile(r"^\s*\[[^\]]*\]\s*$")
_PREFIX = re.compile(r"(?i)^\s*(?:\d+\s*[.)]|(?:ref(?:ren)?|refr|zwrotka|bridge|intro|outro|coda|solo)\.?\s*\d*\s*[.:)]+)")
_REPMARK = re.compile(r"(?i)\(?/?\b(?:bis|x\d+|\d+x)\b\)?")


def _toks(raw):
    toks = [t for t in re.split(r"(\s+)", raw) if t != ""]
    return toks, [i for i, t in enumerate(toks) if t.strip()]


def _chordonly(raw):
    """Jak site.render_body_html: linia samych chwytów / legenda / Capo (klasa .chordline)."""
    if re.match(r"(?i)^\s*capo\b", raw):
        return True
    toks, ns = _toks(raw)
    run = chord_run(toks, ns)
    return len(ns) > 0 and all((i in run) or is_section_label(toks[i]) for i in ns)


def _legend(raw):
    toks, ns = _toks(raw)
    return re.match(r"(?i)^\s*capo\b", raw) or any(is_section_label(toks[i]) for i in ns)


def _cols(raw):
    """Linia chwytów → [(kolumna, akord)] (sekwencje rozłożone na tę samą kolumnę)."""
    out = []
    for m in re.finditer(r"\S+", raw):
        for c in chord_tokens(m.group()):
            out.append((m.start(), c))
    return out


def _text_and_trailing(raw):
    """Linia tekstu → (tekst z wyczyszczonymi chwytami końcowymi, etykietą i markerami — te same kolumny,
    lista chwytów końcowych)."""
    toks, ns = _toks(raw)
    run = chord_run(toks, ns)
    trail = []
    for i in sorted(run):
        trail += chord_tokens(toks[i])
    txt = "".join((" " * len(t)) if i in run else t for i, t in enumerate(toks))
    if _LABEL_LINE.match(txt):
        return "", trail
    blank = lambda m: " " * len(m.group())
    txt = _PREFIX.sub(blank, txt, count=1)
    txt = _REPMARK.sub(blank, txt)
    return txt, trail


def _syllables(txt):
    from common import sylaby
    return [(a, b, txt[a:b]) for a, b in sylaby(txt)]


# --- tonacja ---
_US2PL = {v: k for k, v in _PL.items()}


def key_of(tonacja, first=None):
    """Pole „Tonacja” (np. „h”, „Fis (capo 2)”) → {"name", "fifths"}; inaczej z pierwszego chwytu; inaczej C."""
    cands = []
    if tonacja:
        m = re.match(r"^\s*([A-Ha-h](?:is|es|s)?)(?![a-z])", tonacja)
        if m:
            c = parse_chord(m.group(1))
            if c and not c.get("rest"):
                cands.append(c)
    if first:
        cands.append(first)
    for c in cands:
        L, alt = c["root"]
        name = LETTERS[L] + {1: "#", -1: "b", 0: ""}.get(alt, "")
        minor = c["tones"][1:2] == [(3, 2)]
        try:
            k = parse_key(name + ("m" if minor else ""))
        except ValueError:
            continue
        if abs(k["fifths"]) <= 6:
            return k
    return {"name": "C", "fifths": 0}


# --- budowa modelu ---
def auto_music(lines, tonacja="", tempo=None):
    """Linie ciała pieśni (po `verse_chords`) → model nut z chwytów albo None, gdy nie ma czego rozpisać
    (brak chwytów nad tekstem lub na końcu linii — np. tylko legenda)."""
    # 1) grupy jak LINES w app.js: między pustymi liniami; .chordline nie są liniami tekstu
    rows = []                              # (indeks linii, grupa, j albo None dla linii chwytów)
    g, j, ing = -1, 0, False
    for i, raw in enumerate(lines):
        if raw.strip() == "":
            ing = False; continue
        if not ing:
            g += 1; j = 0; ing = True
        if _chordonly(raw):
            rows.append((i, g, None))
        else:
            rows.append((i, g, j)); j += 1
    # 2) linie muzyczne: [(grupa, j, sloty)], slot = (dur, akord|None, sylaba, etykieta)
    mlines = []
    any_chord = False
    pend = None                            # linia chwytów czekająca na tekst
    cur = None

    def instr(cols, gi, at):
        """Linia samych chwytów (przygrywka) → półnuty; przypisana do linii tekstu grupy."""
        nonlocal cur
        sl = []
        for _, c in cols:
            cur = None if c.get("rest") else c
            sl.append((INSTR, cur, "", c["name"]))
        if sl and at is not None:
            mlines.append((gi, at, sl))

    for k, (i, gi, jj) in enumerate(rows):
        raw = lines[i]
        if jj is None:
            if _legend(raw):
                continue
            cols = _cols(raw)
            if not cols:
                continue
            any_chord = True
            if pend is not None:           # dwie linie chwytów pod rząd: poprzednia to przygrywka
                instr(pend[1], pend[0], _anchor(rows, k - 1, pend[0]))
            pend = (gi, cols)
            continue
        txt, trail = _text_and_trailing(raw)
        syl = _syllables(txt)
        above = pend[1] if pend and pend[0] == gi else []
        if pend and pend[0] != gi:
            instr(pend[1], pend[0], _anchor(rows, k - 1, pend[0]))
        pend = None
        if not syl:                        # etykieta („[Refren]”) — chwyty nad nią = przygrywka
            if above:
                instr(above, gi, jj)
            elif trail:
                instr([(0, c) for c in trail], gi, jj)
            continue
        groups = {}
        if above:
            any_chord = True
            nxt = len(syl)
            for col, c in above:
                idx = next((s for s, (a, b, _) in enumerate(syl) if a <= col < b or a > col), None)
                if idx is None:
                    idx = nxt; nxt += 1    # za końcem tekstu: własna ćwierćnuta
                groups.setdefault(idx, []).append(c)
        elif trail:
            any_chord = True
            n = len(syl)
            for q, c in enumerate(trail):
                groups.setdefault(q * n // len(trail), []).append(c)
        sl = []
        last = max([len(syl) - 1] + list(groups))
        for s in range(last + 1):
            word = syl[s][2] if s < len(syl) else ""
            cs = groups.get(s, [])
            if not cs:
                sl.append((SYL, cur, word, None))
            elif len(cs) == 1:
                cur = None if cs[0].get("rest") else cs[0]
                sl.append((SYL, cur, word, cs[0]["name"]))
            else:                          # kilka chwytów na jednej sylabie: ósemki
                for q, c in enumerate(cs):
                    cur = None if c.get("rest") else c
                    sl.append((1, cur, word if q == 0 else "", c["name"]))
        mlines.append((gi, jj, sl))
    if pend is not None:
        instr(pend[1], pend[0], _anchor(rows, len(rows), pend[0]))
    if not any_chord or not mlines or not any(c for _, _, sl in mlines for _, c, _, _ in sl):
        return None

    # 3) czas: każda linia od nowego taktu; ostatni akord trwa do końca taktu (koniec pieśni: pauza)
    first = next(c for _, _, sl in mlines for _, c, _, _ in sl if c)
    key = key_of(tonacja, first)
    alters = key_alters(key["fifths"])
    events = []                            # (t, dur, akord|None, sylaba, etykieta)
    line_bars, text_lines = [], []
    t = 0
    for li, (gi, jj, sl) in enumerate(mlines):
        t0 = t
        for d, c, w, lab in sl:
            events.append([t, d, c, w, lab]); t += d
        pad = (-t) % BAR
        if pad:
            if li == len(mlines) - 1:
                events.append([t, pad, None, "", None])
            else:
                events[-1][1] += pad
            t += pad
        line_bars.append([t0 // BAR, t // BAR - 1])
        text_lines.append([gi, jj])
    nbars = t // BAR

    # 4) głos Akordy: nuta (akord) na każdą sylabę; Bas: nuta na każdy odcinek tego samego akordu w linii
    def acc_for(state, bar, d, alt, tied):
        if state.get("bar") != bar:
            state.clear(); state["bar"] = bar
        L = d % 7
        force = state.get(d, alters[LETTERS[L]])
        state[d] = alt
        return None if tied or alt == force else ACC_SIGN.get(alt)

    chords_v, bass_v = [], []
    sa, sb = {}, {}
    prev_voicing = None
    vcache = {}
    for t0, dur, c, w, lab in events:
        ps = pieces(t0, dur)
        if c is None:
            for q, (tp, dp) in enumerate(ps):
                n = {"t": tp, "dur": dp, "rest": True, "bar": tp // BAR}
                if q == 0 and w:
                    n["lyr"] = [w]
                if q == 0 and lab:
                    n["chord"] = lab
                chords_v.append(n)
            continue
        if id(c) not in vcache:
            vcache[id(c)] = voice_chord(c, prev_voicing)
        voi = vcache[id(c)]; prev_voicing = voi
        for q, (tp, dp) in enumerate(ps):
            bar = tp // BAR
            heads = []
            for m, L in voi:
                d, alt = spell(m, L)
                heads.append({"d": d, "midi": m, "acc": acc_for(sa, bar, d, alt, q > 0)})
            n = dict(heads[0]); n.update({"t": tp, "dur": dp, "bar": bar, "tie": q < len(ps) - 1})
            n = {"t": n["t"], "dur": n["dur"], "d": n["d"], "midi": n["midi"], "acc": n["acc"], "bar": bar,
                 "tie": n["tie"], "more": heads[1:]}
            if q == 0:
                n["lyr"] = [w]
                if lab:
                    n["chord"] = lab
            chords_v.append(n)
    # bas: odcinki tego samego akordu (bez przerw na sylaby), nowa nuta przy zmianie akordu i na początku linii
    starts = {lb[0] * BAR for lb in line_bars}
    segs = []
    for t0, dur, c, w, lab in events:
        if segs and segs[-1][2] is c and t0 not in starts and lab is None:
            segs[-1][1] += dur
        else:
            segs.append([t0, dur, c])
    for t0, dur, c in segs:
        ps = pieces(t0, dur)
        if c is None:
            bass_v += [{"t": tp, "dur": dp, "rest": True, "bar": tp // BAR} for tp, dp in ps]
            continue
        m, L = bass_note(c)
        for q, (tp, dp) in enumerate(ps):
            d, alt = spell(m, L)
            bass_v.append({"t": tp, "dur": dp, "d": d, "midi": m, "acc": acc_for(sb, tp // BAR, d, alt, q > 0),
                           "bar": tp // BAR, "tie": q < len(ps) - 1})

    # akord taktu: obowiązujący na początku taktu
    bars = []
    curc, ei = None, 0
    for b in range(nbars):
        while ei < len(events) and events[ei][0] <= b * BAR:
            if events[ei][4] is not None or events[ei][2] is not None:
                curc = events[ei][2]["name"] if events[ei][2] else (events[ei][4] or None)
            ei += 1
        bars.append({"chord": curc})
    for n in chords_v + bass_v:            # krócej w JSON strony: bez pustych pól (app.js/nuty.js czytają brak jak null/false)
        for k in ("acc", "tie"):
            if k in n and not n[k]:
                del n[k]
        for h in n.get("more", []):
            if not h["acc"]:
                del h["acc"]
    return {
        "meter": [4, 4], "unit": UNIT, "tempo": int(tempo) if tempo else TEMPO, "beat": 2,
        "key": key, "verses": 1, "bars": bars, "lines": line_bars, "textLines": text_lines,
        "voices": [
            {"id": "AK", "name": "Akordy", "clef": "treble", "notes": chords_v},
            {"id": "B", "name": "Bas", "clef": "bass", "notes": bass_v},
        ],
        "sample": False, "auto": True,
    }


def _anchor(rows, k, gi):
    """Linia tekstu, do której przypisać przygrywkę z grupy gi: ostatnia wcześniejsza w grupie, inaczej
    następna w grupie, inaczej None."""
    for q in range(min(k, len(rows) - 1), -1, -1):
        i, g, j = rows[q]
        if g != gi:
            break
        if j is not None:
            return j
    for q in range(max(0, k), len(rows)):
        i, g, j = rows[q]
        if g != gi:
            break
        if j is not None:
            return j
    return None
