# -*- coding: utf-8 -*-
"""Nuty: parser podzbioru ABC (drugi blok ```abc w pliku pieśni) → model nut (JSON dla strony i PDF).

Obsługiwany podzbiór: nagłówki X T M L Q K V, nuty A–G/a–g z `,` i `'`, znaki `^ _ =` (też podwójne),
długości (`2`, `3`, `/2`, `/`, `3/2`), pauzy `z`/`x`, kreski `|` `||` `|]` `[|` `|:` `:|`, łuki/ligatury `-`,
akordy w cudzysłowie `"C"` (notacja polska jak w bazie), linie `[V:X]` / `V:X`, linie `w:`.
Kilka kolejnych linii `w:` pod tą samą linią nut = kolejne zwrotki. Każda linia nut głosu z tekstem
= jedna linia tekstu zwrotki (→ `lines`). Wysokości zapisuje się tak, jak brzmią (także w kluczu
`treble-8`). Komentarze `%`; `%%opracowanie przykładowe` → `sample: true`.

Kształt modelu — patrz `parse_abc`. Same czyste funkcje, bez zależności."""
import re
from fractions import Fraction
from math import gcd

LETTERS = "CDEFGAB"                      # krok diatoniczny 0..6 (B w ABC = polskie H)
PCS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
SHARPS = "FCGDAEB"                       # kolejność krzyżyków; bemole — odwrotnie
ACC_SIGN = {1: "#", -1: "b", 0: "n", 2: "##", -2: "bb"}

# tonacje durowe (zapis ABC) → liczba znaków; moll = dur o 3 kwinty niżej
_MAJ = {"C": 0, "G": 1, "D": 2, "A": 3, "E": 4, "B": 5, "F#": 6, "C#": 7,
        "F": -1, "Bb": -2, "Eb": -3, "Ab": -4, "Db": -5, "Gb": -6, "Cb": -7}
_MODES = {"": 0, "maj": 0, "major": 0, "ion": 0, "ionian": 0, "m": -3, "min": -3, "minor": -3,
          "aeo": -3, "aeolian": -3, "dor": -2, "dorian": -2, "phr": -4, "phrygian": -4,
          "lyd": 1, "lydian": 1, "mix": -1, "mixolydian": -1, "loc": -5, "locrian": -5}
# nazwa polska: WIELKA = dur, mała = moll (jak w bazie: B = Bb, H = B, Fis, Es…)
_PL = {"C": "C", "C#": "Cis", "Cb": "Ces", "D": "D", "D#": "Dis", "Db": "Des", "E": "E", "Eb": "Es",
       "F": "F", "F#": "Fis", "G": "G", "G#": "Gis", "Gb": "Ges", "A": "A", "A#": "Ais", "Ab": "As",
       "B": "H", "Bb": "B", "E#": "Eis", "B#": "His", "Fb": "Fes"}


class ABCError(ValueError):
    """Błąd składni ABC (z numerem linii bloku)."""


def parse_key(k):
    """`K:` → {"name": polska nazwa, "fifths": liczba znaków (+ krzyżyki, − bemole)}."""
    k = k.strip().split("%")[0].strip()
    k = re.split(r"\s+(?=\w+=)", k)[0].strip()          # pomiń clef=… itp.
    if not k or k.lower() == "none":
        return {"name": "C", "fifths": 0}
    m = re.match(r"^([A-Ga-g])([#b]?)\s*([A-Za-z]*)$", k)
    if not m:
        raise ABCError("nieznana tonacja K:%s" % k)
    root = m.group(1).upper() + m.group(2)
    mode = m.group(3).lower()
    if mode not in _MODES:
        raise ABCError("nieznany tryb tonacji K:%s" % k)
    off = _MODES[mode]
    fifths = _fifths_of(root) + off
    if not -7 <= fifths <= 7:
        raise ABCError("tonacja poza zakresem K:%s" % k)
    name = _PL.get(root, root)
    if off == -3:
        name = name.lower()
    return {"name": name, "fifths": fifths}


def _fifths_of(root):
    if root in _MAJ:
        return _MAJ[root]
    base = _MAJ[root[0]]
    return base + (7 if root.endswith("#") else -7)


def key_alters(fifths):
    """Litera (C..B) → przesunięcie w półtonach wynikające ze znaków przy kluczu."""
    alt = {L: 0 for L in LETTERS}
    if fifths > 0:
        for L in SHARPS[:fifths]: alt[L] = 1
    elif fifths < 0:
        for L in SHARPS[::-1][:-fifths]: alt[L] = -1
    return alt


def _frac(s, default=Fraction(1)):
    s = s.strip()
    if not s:
        return default
    if "/" in s:
        a, b = s.split("/", 1)
        return Fraction(int(a), int(b))
    return Fraction(int(s))


def _parse_len(s):
    """Długość nuty ABC (`2`, `3/2`, `/2`, `/`, `//`) → Fraction (w jednostkach L)."""
    if not s:
        return Fraction(1)
    m = re.fullmatch(r"(\d*)(/*)(\d*)", s)
    if not m:
        raise ABCError("zła długość %r" % s)
    num = int(m.group(1)) if m.group(1) else 1
    slashes = len(m.group(2))
    if not slashes:
        return Fraction(num)
    den = int(m.group(3)) if m.group(3) else 2 ** slashes
    return Fraction(num, den)


def _attrs(s):
    """`name="Sopran" clef=treble` → dict."""
    return {k: (v1 if v1 else v2) for k, v1, v2 in re.findall(r'(\w+)=(?:"([^"]*)"|(\S+))', s)}


# token linii nut: akord "…", nuta, pauza, kreska, ligatura, spacja, inline pole [X:…]
_TOK = re.compile(r'''
    (?P<chord>"[^"]*")
  | (?P<field>\[[A-Za-z]:[^\]]*\])
  | (?P<bar>:*\|[\]|:]*\d*|\[\||::)
  | (?P<note>(?P<acc>\^\^|\^|__|_|=)?(?P<let>[A-Ga-g])(?P<oct>[,']*)(?P<len>\d*/*\d*))
  | (?P<rest>[zx](?P<rlen>\d*/*\d*))
  | (?P<tie>-)
  | (?P<skip>[\s()~.>]+|\\$)
''', re.X)


def _tokens(line, lineno):
    pos = 0
    while pos < len(line):
        m = _TOK.match(line, pos)
        if not m:
            raise ABCError("linia %d: nieznany znak %r" % (lineno, line[pos:pos + 8]))
        pos = m.end()
        if m.lastgroup != "skip":
            yield m


def _lyric_syllables(text):
    """Linia `w:` → lista elementów: str (sylaba), "" (nuta bez nowej sylaby: `_`, `*`),
    "|" (przejście do następnego taktu)."""
    out = []
    buf = ""
    i = 0
    prev_sep = True                       # na początku / po spacji lub „-"
    def flush():
        nonlocal buf
        if buf != "":
            out.append(buf.replace("~", " "))
            buf = ""
    while i < len(text):
        c = text[i]
        if c == "\\" and i + 1 < len(text):
            buf += text[i + 1]; i += 2; prev_sep = False; continue
        if c.isspace():
            flush(); prev_sep = True
        elif c == "-":
            if buf == "" and prev_sep and out and out[-1] != "|":
                out.append("")            # „--" / „ -" = nuta bez sylaby
            flush(); prev_sep = True
        elif c in "_*":
            flush(); out.append(""); prev_sep = False
        elif c == "|":
            flush(); out.append("|"); prev_sep = True
        else:
            buf += c; prev_sep = False
        i += 1
    flush()
    return out


def parse_abc(text, tempo=None):
    """Blok ABC → model nut (zob. CONTRACT §2):
    {meter, unit, tempo, beat, key{name,fifths}, verses, bars[{chord}], lines[[b0,b1]], voices[...], sample}.
    `tempo` (z `- **Tempo:**` w .md) ma pierwszeństwo przed liczbą z `Q:`."""
    meter = (4, 4)
    L = None
    q_unit = None
    q_bpm = None
    key = {"name": "C", "fifths": 0}
    sample = False
    voices = {}                     # id → dane głosu
    order = []
    cur = None
    in_body = False

    def voice(vid, attrs=None):
        if vid not in voices:
            voices[vid] = {"id": vid, "name": vid, "clef": "treble", "lines": []}
            order.append(vid)
        v = voices[vid]
        if attrs:
            if "name" in attrs or "nm" in attrs:
                v["name"] = attrs.get("name", attrs.get("nm"))
            if "clef" in attrs:
                v["clef"] = attrs["clef"]
        return v

    for lineno, raw in enumerate(text.split("\n"), 1):
        line = raw.rstrip()
        if line.lstrip().startswith("%%"):
            if re.match(r"^\s*%%\s*opracowanie\s+przykładowe\b", line):
                sample = True
            continue
        if "%" in line:
            line = re.sub(r"(?<!\\)%.*$", "", line).rstrip()
        if not line.strip():
            continue
        fm = re.match(r"^([A-Za-z]):\s*(.*)$", line)
        if fm and not line.startswith("["):
            f, val = fm.group(1), fm.group(2).strip()
            if f == "w":
                if cur is None or not cur["lines"]:
                    raise ABCError("linia %d: w: bez linii nut" % lineno)
                cur["lines"][-1]["w"].append(_lyric_syllables(val))
            elif f == "M":
                if val in ("C", "C|"):
                    meter = (4, 4) if val == "C" else (2, 2)
                else:
                    mm = re.fullmatch(r"(\d+)\s*/\s*(\d+)", val)
                    if not mm:
                        raise ABCError("linia %d: złe metrum M:%s" % (lineno, val))
                    meter = (int(mm.group(1)), int(mm.group(2)))
            elif f == "L":
                L = _frac(val)
            elif f == "Q":
                mq = re.fullmatch(r'(?:"[^"]*"\s*)?(?:(\d+/\d+)\s*=\s*)?(\d+)(?:\s*"[^"]*")?', val)
                if not mq:
                    raise ABCError("linia %d: złe tempo Q:%s" % (lineno, val))
                q_unit = _frac(mq.group(1)) if mq.group(1) else None
                q_bpm = int(mq.group(2))
            elif f == "K":
                key = parse_key(val)
                in_body = True
            elif f == "V":
                parts = val.split(None, 1)
                cur = voice(parts[0], _attrs(parts[1] if len(parts) > 1 else ""))
            elif f in "XTCOARSNZHBDGIPU":
                pass                       # nagłówki informacyjne
            else:
                raise ABCError("linia %d: nieobsługiwane pole %s:" % (lineno, f))
            continue
        if not in_body:
            raise ABCError("linia %d: nuty przed K:" % lineno)
        mv = re.match(r"^\s*\[V:\s*(\S+?)\s*\]\s*(.*)$", line)
        if mv:
            cur = voice(mv.group(1))
            line = mv.group(2)
        if cur is None:
            cur = voice("1")
        cur["lines"].append({"src": line, "lineno": lineno, "w": []})

    if L is None:                          # domyślna jednostka wg ABC: 1/16 dla metrum < 3/4
        L = Fraction(1, 16) if Fraction(*meter) < Fraction(3, 4) else Fraction(1, 8)
    if not order:
        raise ABCError("brak nut")

    # 1) tokeny → zdarzenia w ułamkach L; wspólny mianownik dla całej pieśni
    raw_voices = []
    dens = [1]
    for vid in order:
        v = voices[vid]
        evs = []
        for li, ln in enumerate(v["lines"]):
            for m in _tokens(ln["src"], ln["lineno"]):
                g = m.lastgroup
                if g == "note":
                    d = _parse_len(m.group("len")); dens.append(d.denominator)
                    evs.append(("note", m, d, li))
                elif g == "rest":
                    d = _parse_len(m.group("rlen")); dens.append(d.denominator)
                    evs.append(("rest", m, d, li))
                elif g == "chord":
                    evs.append(("chord", m.group("chord")[1:-1].strip(), None, li))
                elif g == "bar":
                    evs.append(("bar", m.group("bar"), None, li))
                elif g == "tie":
                    evs.append(("tie", None, None, li))
                elif g == "field":
                    fk = m.group("field")[1]
                    if fk == "K":
                        raise ABCError("linia %d: zmiana tonacji w środku nieobsługiwana" % ln["lineno"])
        raw_voices.append((v, evs))
    lcm = 1
    for d in dens:
        lcm = lcm * d // gcd(lcm, d)
    # jednostka modelu: 1/unit nuty całej
    unit_frac = L / lcm
    if unit_frac.numerator != 1:
        raise ABCError("jednostka L:%s nieobsługiwana" % L)
    unit = unit_frac.denominator
    bar_len = Fraction(meter[0], meter[1]) * unit       # długość taktu w jednostkach
    alters = key_alters(key["fifths"])

    # 2) głosy → nuty
    out_voices = []
    nbars = 0
    bar_chords = {}                    # takt → akord z adnotacji na początku taktu
    chord_voice = None
    line_bars = {}                     # id głosu → [[pierwszy, ostatni] takt każdej linii]
    for v, evs in raw_voices:
        notes = []
        t = Fraction(0)
        bar = 0
        bar_start = Fraction(0)
        bar_acc = {}                   # (litera, oktawa) → przesunięcie obowiązujące w takcie
        pending_chord = None
        chords_here = {}
        lines_b = {}
        for kind, payload, dur, li in evs:
            if kind == "bar":
                if t > bar_start:
                    bar += 1; bar_start = t
                bar_acc = {}
                continue
            if kind == "chord":
                pending_chord = payload
                continue
            if kind == "tie":
                if not notes or notes[-1].get("rest"):
                    raise ABCError("ligatura bez nuty (głos %s)" % v["id"])
                notes[-1]["tie"] = True
                continue
            d = dur * lcm
            if d.denominator != 1:
                raise ABCError("niecałkowita długość (głos %s)" % v["id"])
            d = int(d)
            if pending_chord is not None:
                if t == bar_start:
                    chords_here[bar] = pending_chord
                else:                  # akord w środku taktu obowiązuje od następnego
                    chords_here[("mid", bar)] = pending_chord
                pending_chord = None
            if kind == "rest":
                n = {"t": int(t), "dur": d, "rest": True, "bar": bar}
            else:
                m = payload
                let = m.group("let")
                step = LETTERS.index(let.upper())
                octv = 4 if let.isupper() else 5
                octv += m.group("oct").count("'") - m.group("oct").count(",")
                dd = octv * 7 + step
                acc = m.group("acc")
                prev = notes[-1] if notes else None
                in_force = bar_acc.get((let.upper(), octv), alters[let.upper()])
                if acc:
                    alt = {"^": 1, "^^": 2, "_": -1, "__": -2, "=": 0}[acc]
                elif prev and prev.get("tie") and not prev.get("rest") and prev["d"] == dd:
                    alt = prev["midi"] - (12 * (octv + 1) + PCS[let.upper()])   # łuk przez kreskę
                    in_force = alt
                else:
                    alt = in_force
                draw = ACC_SIGN[alt] if alt != in_force else None
                bar_acc[(let.upper(), octv)] = alt
                midi = 12 * (octv + 1) + PCS[let.upper()] + alt
                n = {"t": int(t), "dur": d, "d": dd, "midi": midi, "acc": draw, "bar": bar, "tie": False}
            n["_line"] = li
            lines_b.setdefault(li, [bar, bar])
            lines_b[li][1] = bar
            notes.append(n)
            t += d
        if t > bar_start:
            bar += 1
        nbars = max(nbars, bar)
        out_voices.append({"v": v, "notes": notes})
        line_bars[v["id"]] = [lines_b[i] for i in sorted(lines_b)]
        if chord_voice is None and chords_here:
            chord_voice = v["id"]
            bar_chords = chords_here

    # 3) tekst: głos z liniami w: (pierwszy taki)
    lyr_voice = next((ov for ov in out_voices if any(ln["w"] for ln in ov["v"]["lines"])), None)
    verses = 0
    if lyr_voice:
        verses = max(len(ln["w"]) for ln in lyr_voice["v"]["lines"])
        for n in lyr_voice["notes"]:
            if not n.get("rest"):
                n["lyr"] = [""] * verses
        for li, ln in enumerate(lyr_voice["v"]["lines"]):
            lnotes = [n for n in lyr_voice["notes"] if n["_line"] == li]
            for vi, syls in enumerate(ln["w"]):
                _align(lnotes, syls, vi, ln["lineno"])

    # 4) akordy taktów: adnotacja z początku taktu, inaczej obowiązujący wcześniej (null przed pierwszym)
    bars = []
    last = None
    for b in range(nbars):
        if b in bar_chords:
            last = bar_chords[b]
        bars.append({"chord": last})
        if ("mid", b) in bar_chords:
            last = bar_chords[("mid", b)]

    # linie tekstu: z głosu z tekstem (albo pierwszego)
    ref = lyr_voice or out_voices[0]
    lines = line_bars[ref["v"]["id"]]

    beat_frac = q_unit if q_unit else (
        Fraction(3, 8) if meter[1] == 8 and meter[0] % 3 == 0 and meter[0] > 3 else Fraction(1, 4))
    beat = beat_frac * unit
    if beat.denominator != 1:
        raise ABCError("jednostka tempa %s nie mieści się w siatce 1/%d" % (beat_frac, unit))

    vout = []
    for ov in out_voices:
        ns = []
        for n in ov["notes"]:
            n = dict(n); n.pop("_line", None); ns.append(n)
        vout.append({"id": ov["v"]["id"], "name": ov["v"]["name"], "clef": ov["v"]["clef"], "notes": ns})

    return {
        "meter": [meter[0], meter[1]], "unit": unit,
        "tempo": int(tempo) if tempo else (q_bpm or 60), "beat": int(beat),
        "key": key, "verses": verses,
        "bars": bars, "lines": lines, "voices": vout,
        "sample": sample,
    }


def _align(lnotes, syls, vi, lineno):
    """Sylaby jednej linii w: → n["lyr"][vi] kolejnych nut (pomija pauzy i nuty dalej związane łukiem)."""
    singable = []
    prev = None
    for n in lnotes:
        if n.get("rest"):
            prev = n; continue
        if prev is not None and prev.get("tie") and not prev.get("rest") and prev["d"] == n["d"]:
            prev = n; continue           # kontynuacja łuku — bez sylaby
        singable.append(n); prev = n
    i = 0
    for s in syls:
        if s == "|":
            if i < len(singable):
                b = singable[i]["bar"]
                while i < len(singable) and singable[i]["bar"] == b:
                    i += 1
            continue
        if i >= len(singable):
            raise ABCError("linia %d: więcej sylab niż nut" % lineno)
        singable[i]["lyr"][vi] = s
        i += 1


def bar_units(model):
    """Długość taktu w jednostkach modelu."""
    return model["meter"][0] * model["unit"] // model["meter"][1]


def verse_line_syllables(model, verse, line):
    """Sylaby (niepuste) zwrotki `verse` (0..) w linii tekstu `line` — z głosu z tekstem."""
    if not model or verse >= model.get("verses", 0) or line >= len(model["lines"]):
        return None
    b0, b1 = model["lines"][line]
    for v in model["voices"]:
        if any("lyr" in n for n in v["notes"]):
            return [n["lyr"][verse] for n in v["notes"]
                    if "lyr" in n and b0 <= n["bar"] <= b1 and n["lyr"][verse]]
    return None
