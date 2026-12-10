# -*- coding: utf-8 -*-
"""Wyszukiwarka chwytów gitarowych (strój EADGBE) — narzędzie DEWELOPERSKIE do `chords.json`.

Przeszukuje gryf (progi 0–12, okno 4 progów, max 4 palce z barré) i zwraca grywalne
wojsingi, których dźwięki DOKŁADNIE realizują akord (wymagane interwały obecne, brak obcych;
kwinta bywa opcjonalna), z prymą w basie. Wybiera najlepsze w różnych rejonach gryfu.

  python3 chord_finder.py c7 G7b9 Asmaj7      # podgląd propozycji
  python3 chord_finder.py --fill              # uzupełnij chords.json: brakujące akordy z bazy
                                              # + alternatywne pozycje (zachowuje ręczne kształty jako 1.)
Tylko biblioteka standardowa. Wynik to PROPOZYCJE — warto sprawdzić gitarą."""
import os, re, sys, json, glob, itertools
from common import SRC, DB, chord_run, is_chord, parse_md, _parse_chord, _MARK, _REP, is_section_label

TUNING = [4, 9, 2, 7, 11, 4]                     # E A D G B e (klasy wysokości, C=0)
PC = {"C":0,"Cis":1,"Des":1,"D":2,"Dis":3,"Es":3,"E":4,"Fes":4,"Eis":5,"F":5,"Fis":6,"Ges":6,
      "G":7,"Gis":8,"As":8,"A":9,"Ais":10,"B":10,"H":11,"Ces":11,"His":0}

# sufiks → (wymagane interwały, opcjonalne interwały); interwały względem prymy (półtony)
QUAL = {
    "":      ({0,4,7}, set()),       "m":     ({0,3,7}, set()),
    "7":     ({0,4,10}, {7}),        "m7":    ({0,3,10}, {7}),
    "maj7":  ({0,4,11}, {7}),        "7+":    ({0,4,11}, {7}),     "mmaj7": ({0,3,11}, {7}),
    "6":     ({0,4,9}, {7}),         "m6":    ({0,3,9}, {7}),
    "9":     ({0,4,10,2}, {7}),      "m9":    ({0,3,10,2}, {7}),
    "add9":  ({0,4,2}, {7}),         "madd9": ({0,3,2}, {7}),
    "7b9":   ({0,4,10,1}, {7}),      "7#9":   ({0,4,10,3}, {7}),
    "7+5":   ({0,4,8,10}, set()),    "7#5":   ({0,4,8,10}, set()),  "aug":  ({0,4,8}, set()),
    "dim":   ({0,3,6}, {9}),         "dim7":  ({0,3,6,9}, set()),
    "m7b5":  ({0,3,6,10}, set()),    "m11":   ({0,3,10,5}, {7,2}),
    "sus4":  ({0,5,7}, set()),       "sus":   ({0,5,7}, set()),     "4":    ({0,5,7}, set()),
    "sus2":  ({0,2,7}, set()),       "2":     ({0,2,7}, set()),     "5":    ({0,7}, set()),
    "7sus4": ({0,5,10}, {7}),
}

def note_pc(n):
    """Nazwa dźwięku (bas po „/", wielkość liter bez znaczenia: fis = Fis) → klasa wysokości."""
    p = _parse_chord(n[:1].upper() + n[1:])
    return PC.get(p[0]) if p and p[2] == "" else None

def chord_spec(name):
    """Polski/międzynarodowy zapis → (klasa prymy, wymagane, opcjonalne, klasa basu) albo None.
    Akord z basem („C/E", „f6/D") wymaga tego dźwięku w basie (przewrót / obcy bas)."""
    bass = None
    if "/" in name.strip("/"):
        name, b = name.strip("/").split("/", 1)
        bass = note_pc(b)
        if bass is None: return None
    p = _parse_chord(name)
    if not p: return None
    root, minor, suf = p
    if minor:                                     # polskie małe litery: c7 = Cm7, c6 = Cm6, fis11 = F#m11
        suf = {"": "m", "7": "m7", "6": "m6", "9": "m9", "11": "m11", "7b5": "m7b5",
               "maj7": "mmaj7", "add9": "madd9"}.get(suf, "m" + suf)
    if suf not in QUAL: return None
    req, opt = QUAL[suf]
    root = PC[root]
    if bass is None: bass = root
    else: req = req | {(bass - root) % 12}
    return root, req, opt, bass

def _fingers(frets):
    """Liczba palców (z barré na najniższym progu) albo None, gdy barré niemożliwe."""
    fr = [(i, f) for i, f in enumerate(frets) if isinstance(f, int) and f > 0]
    if not fr: return 0
    lo = min(f for _, f in fr)
    at_lo = [i for i, f in fr if f == lo]
    rest = len(fr) - len(at_lo)
    if len(at_lo) == 1: return len(fr)
    a, b = min(at_lo), max(at_lo)                 # barré od struny a do b: pośrodku nic niższego/tłumionego
    if all(isinstance(frets[i], int) and frets[i] >= lo for i in range(a, b + 1)):
        return 1 + rest
    return len(fr)

def candidates(name, maxfret=12):
    spec = chord_spec(name)
    if not spec: return []
    root, req, opt, bpc = spec
    allowed = req | opt
    out = []
    for lo in range(0, maxfret - 2):              # okno progów [lo, lo+3] (+ puste struny)
        opts = ["x", 0] + list(range(max(lo, 1), lo + 4))
        per = [[f for f in opts if f == "x" or (TUNING[i] + f - root) % 12 in allowed] for i in range(6)]
        for frets in itertools.product(*per):
            snd = [i for i, f in enumerate(frets) if f != "x"]
            if len(snd) < 4: continue
            bass = snd[0]
            # tłumienia: dowolnie od basu, w środku najwyżej jedno
            inner = [i for i in range(bass, 6) if frets[i] == "x"]
            if len(inner) > 1: continue
            pcs = [(TUNING[i] + frets[i]) % 12 for i in snd]
            ints = {(p - root) % 12 for p in pcs}
            if (TUNING[bass] + frets[bass]) % 12 != bpc: continue
            if not req <= ints or not ints <= allowed: continue
            fr = [f for f in frets if isinstance(f, int) and f > 0]
            if fr and max(fr) - min(fr) > 3: continue
            if fr and max(fr) > 5 and 0 in frets: continue            # puste struny tylko w niskich pozycjach
            if fr and min(fr) != max(lo, 1) and lo > 0: continue      # każda pozycja liczona raz
            n = _fingers(frets)
            if n is None or n > 4: continue
            out.append(list(frets))
    return out

def score(frets):
    """Niżej = lepiej: nisko na gryfie, puste struny, dużo strun, mały rozstaw, mało palców."""
    fr = [f for f in frets if isinstance(f, int) and f > 0]
    pos = min(fr) if fr else 0
    span = (max(fr) - min(fr)) if fr else 0
    muted = sum(1 for f in frets if f == "x")
    inner = any(frets[i] == "x" for i in range(next(i for i, f in enumerate(frets) if f != "x"), 6))
    stretch = 1.5 if (0 in frets and fr and max(fr) > 4) else 0      # pusta struna przy dalekim chwycie
    return pos * 0.6 + span * 0.8 + muted * 0.7 + inner * 2.0 + _fingers(frets) * 0.5 + stretch

def position(frets):
    fr = [f for f in frets if isinstance(f, int) and f > 0]
    return min(fr) if fr else 0

def best_voicings(name, n=4, keep=()):
    """Do n wojsingów w RÓŻNYCH rejonach gryfu (odstęp ≥2 progi); `keep` = ręczne kształty na początek."""
    chosen = [list(k) for k in keep]
    for c in sorted(candidates(name), key=score):
        if len(chosen) >= n: break
        if c in chosen: continue
        if all(abs(position(c) - position(k)) >= 2 for k in chosen):
            chosen.append(c)
    return chosen

def used_chords():
    """Bazowe nazwy chwytów użyte w całej bazie (klucz hovera: bez nawiasów, basu, sekwencji)."""
    used = set()
    for p in glob.glob(os.path.join(DB, "**", "*.md"), recursive=True):
        if os.path.basename(p).startswith("_"): continue
        body = parse_md(p)["body"]
        for line in body.split("\n"):
            toks = [t for t in re.split(r"(\s+)", line) if t != ""]
            ns = [i for i, t in enumerate(toks) if t.strip()]
            for i in chord_run(toks, ns):
                t = toks[i].strip()
                if _MARK.fullmatch(t) or _REP.fullmatch(t) or is_section_label(t): continue
                for part in re.sub(r"[()\[\]]", "", t).split("-"):
                    part = part.strip("/.,;")
                    base = part.split("/")[0]
                    if base and is_chord(base): used.add(base)
                    if "/" in part and is_chord(part): used.add(part)          # przewrót / bas
    return used

MAJ = ["C","Cis","D","Es","E","F","Fis","G","As","A","B","H"]       # kanoniczna pisownia 12 prym
MIN = ["c","cis","d","dis","e","f","fis","g","gis","a","b","h"]

def all_roots(name):
    """Ten sam typ akordu na 12 prymach (do transpozycji na stronie): c7 → c7, cis7, d7…;
    z basem przesuwa też bas (C/E → Cis/F, D/Fis…). Pisownia = ta sama co w web/app.js."""
    base, _, b = name.strip("/").partition("/")
    p = _parse_chord(base)
    if not p: return []
    root, minor, suf = p
    out = []
    for i in range(12):
        nm = (MIN if minor else MAJ)[(PC[root] + i) % 12] + suf
        if b:
            bp = note_pc(b)
            if bp is None: return []
            nm += "/" + (MIN if b[0].islower() else MAJ)[(bp + i) % 12]
        out.append(nm)
    return out

def fill(n=4):
    path = os.path.join(SRC, "chords.json")
    data = json.load(open(path, encoding="utf-8"))
    shapes = data["chords"]
    base = set(shapes) | used_chords()
    names = set(base)
    for nm in base: names.update(all_roots(nm))
    def order(s):
        p = _parse_chord(s.split("/")[0])
        return (PC.get(p[0], 99) if p else 99, "/" in s, s)
    names = sorted(names, key=order)
    out, nofind = {}, []
    for nm in names:
        cur = shapes.get(nm)
        keep = [] if cur is None else (cur if isinstance(cur[0], list) else [cur])
        vs = best_voicings(nm, n=(3 if "/" in nm else n), keep=keep[:1])   # ręczny kształt zostaje pierwszy
        if not vs: nofind.append(nm); continue
        out[nm] = vs
    data["chords"] = out
    txt = json.dumps(data, ensure_ascii=False, indent=2)
    txt = re.sub(r"\[\s*((?:\"x\"|\d+)(?:,\s*(?:\"x\"|\d+)){5})\s*\]",            # frets w jednej linii
                 lambda m: "[" + re.sub(r"\s+", " ", m.group(1)) + "]", txt)
    open(path, "w", encoding="utf-8").write(txt + "\n")
    print("chords.json: %d akordów, %d wojsingów" % (len(out), sum(len(v) for v in out.values())))
    if nofind: print("BRAK propozycji dla:", ", ".join(nofind))

def fmt(f): return " ".join(str(x) for x in f)

if __name__ == "__main__":
    if "--fill" in sys.argv: fill()
    else:
        for nm in sys.argv[1:]:
            print(nm + ":", " | ".join(fmt(v) for v in best_voicings(nm)) or "—")
