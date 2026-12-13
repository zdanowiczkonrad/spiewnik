# -*- coding: utf-8 -*-
"""Śpiewnik z nutami (SATB): jedna pieśń z blokiem ```abc na stronę A4.

Układ wg projektu „Nuty A4": tytuł, metryczka (tonacja, metrum, tempo, „opracowanie przykładowe"),
partytura zamknięta na dwóch pięcioliniach (S+A w kluczu wiolinowym z tekstem 1. zwrotki pomiędzy,
T+B w basowym), akordy nad taktami, pozostałe zwrotki w dwóch kolumnach, stopka ze stemplem wersji.
Rysowanie nut to port `score()`/`drawNote()` z prototypu (engine.js): klucze i znaki to ścieżki SVG
rysowane krzywymi fpdf2. Współrzędne liczone w „px" projektu (A4 = 794 px), na mm mnoży `K`.
Pieśni bez nut są pomijane. Flaga: --collection NAZWA (domyślnie „koledy")."""
import os, re, sys
from fpdf.drawing import PaintedPath
from fpdf.drawing_primitives import Transform
from fpdf.enums import PathPaintRule
from fpdf.svg import svg_path_converter
from common import (INK, fold, fmt_key, strip_chords, add_fonts, SongbookPDF, BUILD_VERSION, SITE_URL)
from books import get_book, load_book
from nuty import bar_units

K = 210 / 794                       # mm na 1 px projektu (A4 = 794 × 1123 px)
PT = K / 0.3528                     # px → pt (rozmiar fontu)
PAD, PAD_B = 56, 44                 # marginesy strony (px)
NUTY_S = 7.7                        # odstęp linii pięciolinii (px): 1,4× dawnej skali 5.5 (wybór właściciela: 70% z 2×)
PAGE_W, PAGE_H = 794, 1123
C_INK = (17, 17, 17); C_LINE = (51, 51, 51); C_BAR = (34, 34, 34); C_LB = (85, 85, 85); C_META = (68, 68, 68)
C_FOOT = (85, 85, 85); C_RULE = (187, 187, 187)

# --- glify wektorowe (ścieżki SVG z engine.js; viewBox, kontur, kreski, wypełnienie) ---
GLY = {
    "G": {"vb": (0, -2, 3, 8), "ds": "M1.75 5.25 C1.75 5.85 0.85 5.85 0.85 5.3 M1.75 5.25 L1.3 -0.9 C1.2 -1.9 2.35 -1.9 2.05 -0.6 C1.85 0.4 0.35 1.3 0.35 2.75 C0.35 3.95 1.6 4.35 2.25 3.85 C2.95 3.3 2.55 2.2 1.6 2.3 C1.0 2.4 0.9 3.2 1.5 3.35", "sw": 0.24, "dk": "", "sw2": 0, "df": "M0.62 5.3 a0.3 0.3 0 1 0 0.6 0 a0.3 0.3 0 1 0 -0.6 0"},
    "F": {"vb": (0, -0.5, 3.4, 5), "ds": "M0.5 1.0 C0.45 0.15 1.5 -0.15 2.0 0.35 C2.65 1.0 2.3 2.6 0.35 3.9", "sw": 0.28, "dk": "", "sw2": 0, "df": "M0.28 1.0 a0.33 0.33 0 1 0 0.66 0 a0.33 0.33 0 1 0 -0.66 0 M2.78 0.5 a0.17 0.17 0 1 0 0.34 0 a0.17 0.17 0 1 0 -0.34 0 M2.78 1.5 a0.17 0.17 0 1 0 0.34 0 a0.17 0.17 0 1 0 -0.34 0"},
    "#": {"vb": (0, -1.5, 1.1, 3), "ds": "M0.38 -1.25 L0.38 1.4 M0.72 -1.4 L0.72 1.25", "sw": 0.1, "dk": "M0.12 -0.3 L0.98 -0.55 M0.12 0.55 L0.98 0.3", "sw2": 0.24, "df": ""},
    "b": {"vb": (0, -2, 1, 3), "ds": "M0.22 -1.9 L0.22 0.6", "sw": 0.1, "dk": "M0.22 0.6 C0.95 0.15 0.95 -0.65 0.22 -0.3", "sw2": 0.17, "df": ""},
    # dopisane (brak w prototypie): kasownik, pauzy ćwierć- i ósemkowa
    "n": {"vb": (0, -1.5, 1, 3), "ds": "M0.22 -1.45 L0.22 0.62 M0.78 -0.62 L0.78 1.45", "sw": 0.13, "dk": "M0.22 -0.32 L0.78 -0.55 M0.22 0.55 L0.78 0.32", "sw2": 0.28, "df": ""},
    "r4": {"vb": (0, -1.5, 1.2, 3), "ds": "M0.3 -1.45 L0.85 -0.75 L0.35 -0.1 L0.9 0.6 C0.45 0.4 0.2 0.75 0.6 1.35", "sw": 0.2, "dk": "", "sw2": 0, "df": ""},
    "r8": {"vb": (0, -1.5, 1.2, 3), "ds": "M0.35 -0.55 C0.6 -0.35 0.85 -0.45 1.0 -0.8 L0.5 1.0", "sw": 0.12, "dk": "", "sw2": 0, "df": "M0.1 -0.6 a0.27 0.27 0 1 0 0.54 0 a0.27 0.27 0 1 0 -0.54 0"},
}
CLEF = {"treble": "G", "treble-8": "G8", "bass": "F"}
REF = {"G": 30, "G8": 23, "F": 18}          # indeks diatoniczny dolnej linii pięciolinii
SHIFT = {"G": 0, "G8": 7, "F": 14}
SIGD = {"#": [38, 35, 39, 36, 33, 37, 34], "b": [34, 37, 33, 36, 32, 35, 31]}


# ===================== układ partytury (w px projektu) =====================
def note_shape(dur, unit):
    """Długość w jednostkach → (wartość bazowa w jednostkach, kropka?)."""
    for dot, f in ((False, 1), (True, 1.5)):
        base = dur / f
        if base == int(base) and base > 0:
            r = unit / base
            if r >= 1 and r == int(r) and (int(r) & (int(r) - 1)) == 0:
                return int(base), dot
    return dur, False


def bar_positions(model, bl):
    """Rozstaw nut w takcie (jak POS w engine.js): wspólne wejścia wszystkich głosów, waga 2.2 + 0.3·ósemki."""
    pos = {}
    e8 = 8 / model["unit"]
    for b in range(len(model["bars"])):
        on = sorted({n["t"] - b * bl for v in model["voices"] for n in v["notes"] if n["bar"] == b})
        gaps = [(nx_ - t) for t, nx_ in zip(on, on[1:] + [bl])]
        tot = sum(2.2 + 0.3 * g * e8 for g in gaps) or 1
        acc = 0; mm = {}
        for t, g in zip(on, gaps):
            mm[t] = acc / tot; acc += 2.2 + 0.3 * g * e8
        pos[b] = mm
    return pos


def staves_of(model):
    """Partytura zamknięta: 4 głosy → S+A (wiolinowy, tekst) i T+B (basowy); inaczej głos = pięciolinia."""
    vs = model["voices"]
    lyr = lambda v: any("lyr" in n for n in v["notes"])
    if len(vs) == 4:
        top = CLEF.get(vs[0]["clef"], "G"); bot = CLEF.get(vs[3]["clef"], "F")
        if top == "G8": top = "G"
        return [{"clef": top, "label": vs[0]["id"] + " " + vs[1]["id"],
                 "parts": [(vs[0], True), (vs[1], False)], "lyr": next((v for v in vs[:2] if lyr(v)), None)},
                {"clef": bot, "label": vs[2]["id"] + " " + vs[3]["id"],
                 "parts": [(vs[2], True), (vs[3], False)], "lyr": next((v for v in vs[2:] if lyr(v)), None)}]
    return [{"clef": CLEF.get(v["clef"], "G"), "label": v["id"] if len(vs) > 1 else "",
             "parts": [(v, None)], "lyr": v if lyr(v) else None} for v in vs]


def staff_extent(st, sb, be, s, unit):
    """Zasięg pionowy treści pięciolinii (laski, linie dodane) względem jej górnej linii: (góra, dół)."""
    ref = REF[st["clef"]]; lo, hi = 0.0, 4 * s
    for v, up in st["parts"]:
        for n in v["notes"]:
            if n["bar"] < sb or n["bar"] >= be or n.get("rest"): continue
            off = n["d"] - ref; cy = 4 * s - off * s / 2
            u = up if up is not None else off < 4
            stem = note_shape(n["dur"], unit)[0] < unit
            lo = min(lo, cy - (s * 3.4 if u and stem else s * 0.6))
            hi = max(hi, cy + (s * 3.4 if (not u) and stem else s * 0.6))
    return lo, hi


def score(model, x0, y0, w, s, bps, gap, fs, verse=0, systems=None):
    """Port score() z engine.js. Zwraca (elementy, wysokość). Elementy: krotki rysowane przez `render`."""
    it = []
    y = y0
    bl = bar_units(model); unit = model["unit"]
    NB = len(model["bars"])
    POS = bar_positions(model, bl)
    fifths = model["key"]["fifths"]
    ka, nAcc = ("#" if fifths > 0 else "b"), abs(fifths)
    staves = staves_of(model)
    meter = model["meter"]
    chords = [b["chord"] for b in model["bars"]]
    q = unit / 4                                   # ćwierćnuta w jednostkach
    for sb in (systems if systems is not None else range(0, NB, bps)):   # systems: początki systemów do narysowania
        be = min(NB, sb + bps); first = sb == 0
        hw = s * 3.4 + nAcc * s * 0.95 + (s * 2.4 if first else 0) + s * 0.4
        bw = (w - hw) / bps                        # pełne systemy kończą się równo (prototyp: bw stałe)
        sw = hw + bw * (be - sb)
        bx = lambda b: x0 + hw + (b - sb) * bw
        nx = lambda n: bx(n["bar"]) + bw * 0.14 + POS[n["bar"]].get(n["t"] - n["bar"] * bl, 0) * bw * 0.8
        ext = [staff_extent(st, sb, be, s, unit) for st in staves]
        if any(chords):
            for b in range(sb, be):
                if chords[b] and (b == sb or chords[b] != chords[b - 1]):
                    it.append(("text", bx(b) + bw * 0.08, y, fs, "semi", C_INK, chords[b], "L"))
            y += max(fs * 1.6, fs * 1.15 - ext[0][0] + 2)      # akordy nad najwyższą laską
        st_tops = []
        for si, st in enumerate(staves):
            if si:                                             # odstęp: laski w górę następnej pięciolinii
                y = max(y, prev_bottom - ext[si][0] + s * 0.8)
            st_tops.append(y)
            for k in range(5):
                it.append(("rect", x0, y + k * s - 0.5, sw, 1, C_LINE))
            ref, shift = REF[st["clef"]], SHIFT[st["clef"]]
            if st["clef"] == "F": it.append(("glyph", "F", x0 + s * 0.15, y - s * 0.5, s))
            else: it.append(("glyph", "G", x0 + s * 0.1, y - s * 2, s))
            if st["clef"] == "G8":
                it.append(("text", x0 + s * 1.3, y + s * 6.1, s * 1.05, "sans", C_INK, "8", "C"))
            for a in range(nAcc):
                ay = y + 4 * s - (SIGD[ka][a] - shift - ref) * s / 2
                if ka == "#": it.append(("glyph", "#", x0 + s * 3.3 + a * s * 0.95, ay - s * 1.5, s))
                else: it.append(("glyph", "b", x0 + s * 3.3 + a * s * 0.95, ay - s * 2, s))
            if first:
                tx = x0 + s * 3.5 + nAcc * s * 0.95
                it.append(("text", tx + s * 0.8, y - s * 0.05, s * 2.4, "play", C_INK, str(meter[0]), "TS"))
                it.append(("text", tx + s * 0.8, y + s * 1.95, s * 2.4, "play", C_INK, str(meter[1]), "TS"))
                if st["label"]:
                    it.append(("text", x0 - s * 3.4, y + s * 1.2, fs * 0.85, "semi", C_LB, st["label"], "L"))
            for v, up in st["parts"]:
                ns = v["notes"]
                for i, n in enumerate(ns):
                    if n["bar"] < sb or n["bar"] >= be: continue
                    if n.get("rest"):
                        draw_rest(it, n, (bx(n["bar"]) + bw / 2) if n["dur"] >= bl else nx(n), y, s, unit, up, len(st["parts"]) > 1, bl)
                        continue
                    draw_note(it, n, nx(n), y, s, ref, up, unit)
                    if n.get("tie") and i + 1 < len(ns) and not ns[i + 1].get("rest"):
                        m2 = ns[i + 1]
                        x2 = nx(m2) if m2["bar"] < be else x0 + sw + s
                        draw_tie(it, nx(n), x2, y + 4 * s - (n["d"] - ref) * s / 2, s, n["d"] - ref, up)
            for b2 in range(sb + 1, be + 1):
                last = b2 == NB
                it.append(("rect", bx(b2) - (4 if last else 1), y, 1.2, 4 * s, C_BAR))
                if last: it.append(("rect", bx(b2) - 2, y, 3, 4 * s, C_BAR))
            below = ext[si][1] - 4 * s                         # laski/linie dodane pod pięciolinią
            y += 4 * s
            ld = s * 3.4 if len(st["parts"]) > 1 else s * 1.1
            if st["lyr"] is not None:
                ld = max(ld, below + 3)                        # tekst pod najniższą laską
                for n in st["lyr"]["notes"]:
                    if n["bar"] < sb or n["bar"] >= be or n.get("rest"): continue
                    t = n["lyr"][verse] if verse < len(n["lyr"]) else ""
                    if t: it.append(("lyric", nx(n), y + ld, fs, t))
                y += ld + fs * 1.1
                prev_bottom = y
            else:
                prev_bottom = y + below
            if si < len(staves) - 1:
                y += s * 1.8 if st["lyr"] is not None else s * 2.2
            else:
                y = prev_bottom
        if len(staves) > 1:
            it.append(("rect", x0, st_tops[0], 1.5, st_tops[-1] + 4 * s - st_tops[0], C_BAR))
        else:
            it.append(("rect", x0, st_tops[0], 1.2, 4 * s, C_BAR))
        y += gap
    return it, y - y0


def draw_note(it, n, x, top, s, ref, up, unit):
    """Port drawNote(): linie dodane, główka (pełna/pusta), laska, chorągiewki, kropka, znak chromatyczny."""
    off = n["d"] - ref
    cy = top + 4 * s - off * s / 2
    k = -2
    while k >= off:
        it.append(("rect", x - s * 1.05, top + 4 * s - k * s / 2 - 0.5, s * 2.1, 1, C_LINE)); k -= 2
    k = 10
    while k <= off:
        it.append(("rect", x - s * 1.05, top + 4 * s - k * s / 2 - 0.5, s * 2.1, 1, C_LINE)); k += 2
    if up is None: up = off < 4
    base, dot = note_shape(n["dur"], unit)
    q = unit / 4
    it.append(("head", x, cy, s * 1.32, s, base < 2 * q))
    if base < 4 * q:                                       # cała nuta bez laski
        if up: it.append(("rect", x + s * 0.53, cy - s * 3.4, 1.3, s * 3.4, C_INK))
        else: it.append(("rect", x - s * 0.66, cy, 1.3, s * 3.4, C_INK))
    nfl = 0; v = base
    while v < q: nfl += 1; v *= 2
    for f in range(nfl):
        if up: it.append(("flag", x + s * 0.53 + 0.65, cy - s * 3.4 + f * s * 0.8, s, True))
        else: it.append(("flag", x - s * 0.66 + 0.65, cy + s * 3.4 - f * s * 0.8, s, False))
    if dot:
        dy = -s / 2 if abs(off) % 2 == 0 else 0
        it.append(("dot", x + s * 1.14, cy + dy, s * 0.19))
    if n.get("acc"):
        g = {"#": "#", "b": "b", "n": "n", "##": "#", "bb": "b"}[n["acc"]]
        it.append(("glyph", g, x - s * 2.1, cy - (s * 2 if g == "b" else s * 1.5), s))


def draw_rest(it, n, x, top, s, unit, up, shared, bl):
    base, dot = note_shape(n["dur"], unit)
    q = unit / 4
    dy = (-s if up else s) if shared and up is not None else 0
    mid = top + 2 * s + dy
    if n["dur"] >= bl or base >= 4 * q:              # pauza całotaktowa (na środku taktu) / cała nuta
        it.append(("rect", x - s * 0.6, top + s + dy, s * 1.2, s * 0.5, C_INK))
        dot = False
    elif base >= 2 * q:
        it.append(("rect", x - s * 0.6, top + s * 1.5 + dy, s * 1.2, s * 0.5, C_INK))
    elif base >= q:
        it.append(("glyph", "r4", x - s * 0.6, mid - s * 1.5, s))
    else:
        it.append(("glyph", "r8", x - s * 0.6, mid - s * 1.5, s))
        if base < q / 2: it.append(("glyph", "r8", x - s * 1.0, mid - s * 0.5, s))
    if dot: it.append(("dot", x + s * 1.0, mid - s / 2, s * 0.19))


def draw_tie(it, x1, x2, cy, s, off, up):
    """Łuk ligatury po stronie przeciwnej do laski."""
    below = up if up is not None else off < 4
    sgn = 1 if below else -1
    it.append(("tie", x1 + s * 0.5, x2 - s * 0.5, cy + sgn * s * 0.75, sgn * s * 0.9))


# ===================== rysowanie (px → mm) =====================
class Painter:
    def __init__(self, pdf, ox=0.0, oy=0.0):
        self.pdf = pdf; self.ox = ox; self.oy = oy

    def X(self, px): return self.ox + px * K
    def Y(self, px): return self.oy + px * K

    def rect(self, l, t, w, h, col):
        self.pdf.set_fill_color(*col)
        self.pdf.rect(self.X(l), self.Y(t), w * K, h * K, style="F")

    def head(self, cx, cy, w, h, filled):
        pdf = self.pdf
        with pdf.rotation(22, self.X(cx), self.Y(cy)):
            if filled:
                pdf.set_fill_color(*C_INK)
                pdf.ellipse(self.X(cx - w / 2), self.Y(cy - h / 2), w * K, h * K, style="F")
            else:
                lw = 1.6
                pdf.set_draw_color(*C_INK); pdf.set_line_width(lw * K)
                pdf.ellipse(self.X(cx - w / 2 + lw / 2), self.Y(cy - h / 2 + lw / 2), (w - lw) * K, (h - lw) * K, style="D")

    def dot(self, cx, cy, r):
        self.pdf.set_fill_color(*C_INK)
        self.pdf.ellipse(self.X(cx - r), self.Y(cy - r), 2 * r * K, 2 * r * K, style="F")

    def flag(self, x, y, s, up):
        """Chorągiewka ósemki: wypełniony sierp od końca laski (prototyp: łuk w CSS)."""
        d = 1 if up else -1
        p = PaintedPath()
        p.style.fill_color = "#111111"; p.style.stroke_color = None; p.style.paint_rule = PathPaintRule.FILL_NONZERO
        X, Y = self.X, self.Y
        p.move_to(X(x), Y(y))
        p.curve_to(X(x + s * 0.15), Y(y + d * s * 0.9), X(x + s * 1.05), Y(y + d * s * 1.0), X(x + s * 0.75), Y(y + d * s * 2.3))
        p.curve_to(X(x + s * 0.85), Y(y + d * s * 1.4), X(x + s * 0.2), Y(y + d * s * 1.25), X(x), Y(y + d * s * 1.15))
        p.close()
        self.pdf.draw_path(p)

    def tie(self, x1, x2, y, bend):
        p = PaintedPath()
        p.style.fill_color = "#111111"; p.style.stroke_color = None; p.style.paint_rule = PathPaintRule.FILL_NONZERO
        X, Y = self.X, self.Y
        dx = (x2 - x1) * 0.25
        p.move_to(X(x1), Y(y))
        p.curve_to(X(x1 + dx), Y(y + bend), X(x2 - dx), Y(y + bend), X(x2), Y(y))
        p.curve_to(X(x2 - dx), Y(y + bend * 0.7), X(x1 + dx), Y(y + bend * 0.7), X(x1), Y(y))
        p.close()
        self.pdf.draw_path(p)

    def glyph(self, key, l, t, s):
        """Ścieżka SVG glifu w pudełku (l, t) przy skali s px na jednostkę viewBox."""
        g = GLY[key]
        mx, my = g["vb"][0], g["vb"][1]
        tf = Transform.translation(-mx, -my) @ Transform.scaling(s * K) @ Transform.translation(self.X(l), self.Y(t))
        for d, sw, fill, cap in ((g["ds"], g["sw"], False, "round"), (g["dk"], g["sw2"], False, "butt"), (g["df"], 0, True, None)):
            if not d: continue
            p = PaintedPath()
            svg_path_converter(p, d)
            p.transform = tf
            if fill:
                p.style.fill_color = "#111111"; p.style.stroke_color = None; p.style.paint_rule = PathPaintRule.FILL_NONZERO
            else:
                p.style.fill_color = None; p.style.stroke_color = "#111111"; p.style.stroke_width = sw
                p.style.stroke_cap_style = cap; p.style.paint_rule = PathPaintRule.STROKE
            self.pdf.draw_path(p)

    def text(self, x, t, size, font, col, txt, align):
        """Tekst z górnym brzegiem t (jak pudełko w CSS); align L/C/TS (cyfra metrum, środek x)."""
        pdf = self.pdf
        style = "B" if font == "play" else ""
        pdf.set_font(font, style, size * PT); pdf.set_text_color(*col)
        w = pdf.get_string_width(txt)
        base = t + size * (0.87 if align == "TS" else 0.95)
        xx = self.X(x) - (w / 2 if align in ("C", "TS") else 0)
        pdf.text(xx, self.Y(base), txt)

    def lyric(self, x, t, size, txt):
        """Sylaba wyśrodkowana pod nutą; gdy nachodzi na poprzednią w tym wierszu — przesunięta w prawo."""
        pdf = self.pdf
        pdf.set_font("sans", "", size * PT)
        w = pdf.get_string_width(txt) / K
        left = x - w / 2
        prev = self._lyr_end.get(round(t, 1))
        if prev is not None and left < prev + size * 0.35:
            left = prev + size * 0.35
        self._lyr_end[round(t, 1)] = left + w
        self.text(left + w / 2, t, size, "sans", C_INK, txt, "C")

    def render(self, items):
        self._lyr_end = {}
        for e in items:
            getattr(self, e[0])(*e[1:])


# ===================== strona =====================
def stanzas_after_first(body):
    """Pozostałe zwrotki (bez chwytów) — bloki rozdzielone pustą linią, z pominięciem pierwszego."""
    blocks = []; cur = []
    for l in body.split("\n"):
        if l.strip() == "":
            if cur: blocks.append(cur); cur = []
        else: cur.append(l)
    if cur: blocks.append(cur)
    out = []
    for b in blocks[1:]:
        lines = strip_chords("\n".join(b))
        if lines: out.append([l.strip() for l in lines])
    return out


def tempo_mark(pdf, P, x, base_y, beat, unit, size):
    """Rysuje symbol nuty (wartość uderzenia) — fonty nie mają „♩". Zwraca szerokość w px."""
    b, dot = note_shape(beat, unit)
    s = size * 0.36
    cx = x + s * 0.7; cy = base_y - s * 0.55
    P.head(cx, cy, s * 1.32, s, b < unit / 2)
    P.rect(cx + s * 0.53, cy - s * 3.0, 1.0, s * 3.0, C_INK)
    v = b
    i = 0
    while v < unit / 4:
        P.flag(cx + s * 0.53 + 0.5, cy - s * 3.0 + i * s * 0.8, s, True); v *= 2; i += 1
    wpx = s * 1.6 + (s * 1.0 if i else 0)
    if dot:
        P.dot(cx + s * 1.3 + (s * 0.6 if i else 0), cy, s * 0.2); wpx += s * 0.6
    return wpx


def page_for_song(pdf, s, nr, book_title, site):
    m = s["music"]
    pdf.add_page()
    P = Painter(pdf)
    W = PAGE_W - 2 * PAD
    # --- nagłówek ---
    y = PAD
    pdf.set_font("sans", "", 12 * PT); pdf.set_text_color(*C_LB); pdf.set_char_spacing(0.08 * 12 * K)
    kicker = ((s["section"] or "pieśń").capitalize() + " · nr %d" % nr).upper()
    pdf.text(P.X(PAD), P.Y(y + 11.5), kicker); pdf.set_char_spacing(0)
    pdf.set_font("play", "B", 34 * PT); pdf.set_text_color(*C_INK)
    title_base = y + 14.4 + 4 + 31
    pdf.text(P.X(PAD), P.Y(title_base), s["title"])
    head_bottom = y + 14.4 + 4 + 37.4
    # prawa kolumna: tonacja · metrum · tempo  /  głosy · opracowanie przykładowe
    names = [v["name"].lower() for v in m["voices"]]
    line2 = ("Na %d głosy: " % len(names) if len(names) in (2, 3, 4) else "Głosy: ") + ", ".join(names)
    if m.get("sample"): line2 += " · opracowanie przykładowe"
    pdf.set_font("sans", "", 12 * PT); pdf.set_text_color(*C_META)
    right = PAD + W
    b2 = head_bottom - 4.5; b1 = b2 - 18
    w2 = pdf.get_string_width(line2)
    pdf.text(P.X(right) - w2, P.Y(b2), line2)
    pre = "Tonacja %s · metrum %d/%d · " % (fmt_key(m["key"]["name"]), m["meter"][0], m["meter"][1])
    post = " = %d" % m["tempo"]
    wpre, wpost = pdf.get_string_width(pre), pdf.get_string_width(post)
    b, dot = note_shape(m["beat"], m["unit"])
    sym_px = 12 * 0.36 * (1.6 + (0.6 if dot else 0) + (1.0 if b < m["unit"] / 4 else 0)) + 2
    x_start = P.X(right) - wpost - sym_px * K - wpre
    pdf.text(x_start, P.Y(b1), pre)
    tempo_mark(pdf, P, (x_start + wpre) / K + 1, b1, m["beat"], m["unit"], 12)
    pdf.set_font("sans", "", 12 * PT); pdf.set_text_color(*C_META)
    pdf.text(x_start + wpre + sym_px * K, P.Y(b1), post)
    rule_y = head_bottom + 10
    P.rect(PAD, rule_y, W, 1.5, C_INK)
    # --- stopka (pozycja stała) ---
    foot_rule = PAGE_H - PAD_B - 26
    bottom = foot_rule - 12

    def footer():
        P.rect(PAD, foot_rule, W, 1, C_RULE)
        pdf.set_font("sans", "", 12 * PT); pdf.set_text_color(*C_FOOT)
        fy = foot_rule + 1 + 8 + 11.5
        pdf.text(P.X(PAD), P.Y(fy), "%s · %s" % (book_title, site))
        rt = ("wersja %s · " % BUILD_VERSION if BUILD_VERSION else "") + "s. %d" % pdf.page_no()
        pdf.text(P.X(right) - pdf.get_string_width(rt), P.Y(fy), rt)
        pdf.set_text_color(*INK)

    def next_page():
        """Stopka, nowa strona i krótki nagłówek kontynuacji; zwraca y początku treści."""
        footer()
        pdf.add_page()
        pdf.set_font("sans", "", 12 * PT); pdf.set_text_color(*C_LB); pdf.set_char_spacing(0.08 * 12 * K)
        pdf.text(P.X(PAD), P.Y(PAD + 11.5), ("%s · nr %d · cd." % (s["title"], nr)).upper())
        pdf.set_char_spacing(0)
        P.rect(PAD, PAD + 22, W, 1.5, C_INK)
        return PAD + 22 + 1.5 + 22

    # --- partytura: nuty w skali NUTY_S, systemy przechodzą na kolejne strony ---
    sc, vfs = NUTY_S, 15
    gap, fs = 14 * NUTY_S / 11, 20 * NUTY_S / 11   # odstęp systemów i tekst/chwyty skalowane z nutami
    bps = bars_per_system(pdf, m, W, sc, fs)
    y = rule_y + 1.5 + 12
    for sb in range(0, len(m["bars"]), bps):
        _, h = score(m, PAD, 0, W, sc, bps, gap, fs, systems=[sb])
        if y + h - gap > bottom: y = next_page()
        items, h = score(m, PAD, y, W, sc, bps, gap, fs, systems=[sb])
        P.render(items); y += h
    # --- pozostałe zwrotki pod partyturą albo na następnej stronie ---
    verses = stanzas_after_first(s["body"])
    if verses:
        vy = y - gap + 16
        if vy + verses_height(pdf, verses, vfs, W) > bottom: vy = next_page()
        draw_verses(pdf, P, verses, vfs, vy, W)
    footer()


def bars_per_system(pdf, m, W, s, fs):
    """Ile taktów w systemie (4 → 1), żeby sylaby 1. zwrotki zmieściły się w każdym takcie bez wypychania
    tekstu poza margines: suma szerokości sylab (+ odstęp) ≤ szerokość taktu."""
    nacc = abs(m["key"]["fifths"])
    pdf.set_font("sans", "", fs * PT)
    need = [0.0] * len(m["bars"])
    for v in m["voices"]:
        for n in v["notes"]:
            t = (n.get("lyr") or [""])[0]
            if t: need[n["bar"]] += pdf.get_string_width(t) / K + fs * 0.45
    for bps in (4, 3, 2):
        bw = (W - (s * 3.4 + nacc * s * 0.95 + s * 2.4 + s * 0.4)) / bps
        if max(need) <= bw * 0.9: return bps
    return 1


def _col_split(verses):
    n = len(verses); h = (n + 1) // 2
    return verses[:h], verses[h:]


def _wrap(pdf, line, width_mm):
    """Zawija linię zwrotki do szerokości kolumny (wcięcie kontynuacji)."""
    if pdf.get_string_width(line) <= width_mm: return [line]
    out = []; cur = ""
    for w in line.split(" "):
        t = (cur + " " + w).strip()
        if cur and pdf.get_string_width(t) > width_mm:
            out.append(cur); cur = "   " + w
        else: cur = t if not cur.startswith("   ") else cur + " " + w
    if cur: out.append(cur)
    return out


def verses_height(pdf, verses, fs, W):
    if not verses: return 0
    colw = (W - 32) / 2
    pdf.set_font("sans", "", fs * PT)
    lh = fs * 1.55
    hs = []
    for col in _col_split(verses):
        n = 0
        for i, v in enumerate(col):
            if i: n += 1
            n += sum(len(_wrap(pdf, l, colw * K)) for l in v)
        hs.append(n * lh)
    return max(hs)


def draw_verses(pdf, P, verses, fs, y0, W):
    colw = (W - 32) / 2
    pdf.set_font("sans", "", fs * PT); pdf.set_text_color(*C_INK)
    lh = fs * 1.55
    for ci, col in enumerate(_col_split(verses)):
        x = PAD + ci * (colw + 32); y = y0
        for i, v in enumerate(col):
            if i: y += lh
            for l in v:
                for part in _wrap(pdf, l, colw * K):
                    pdf.text(P.X(x), P.Y(y + lh / 2 + fs * 0.35), part); y += lh


class PDF(SongbookPDF):
    chrome = False                       # nagłówek/stopka rysowane na stronie (wg projektu)


def build(book_name="koledy", out=None):
    book = get_book(book_name)
    songs, _ = load_book(book)
    content = sorted([x for x in songs if not x["stub"]], key=lambda x: fold(x["title"]))
    # tylko prawdziwe nuty z bloku ```abc — model z chwytów („auto”, strona) nie trafia do PDF
    numbered = [(i, x) for i, x in enumerate(content, 1) if x.get("music") and not x["music"].get("auto")]
    if not numbered:
        print("POMINIĘTO: kolekcja %s nie ma pieśni z nutami (blok ```abc)" % book_name)
        return None
    title = book["base_chords"].replace(" – chwyty", " – nuty (SATB)")
    out = out or os.path.join(book["pdf_dir"], title + ".pdf")
    site = book.get("site_url") or (SITE_URL.split("://", 1)[-1].rstrip("/") + ("/" + book["slug"] if book["slug"] else ""))
    pdf = PDF(format="A4"); pdf.set_margins(PAD * K, PAD * K, PAD * K); pdf.set_auto_page_break(False)
    add_fonts(pdf)
    pdf.set_title(title)
    for nr, sng in numbered:
        page_for_song(pdf, sng, nr, title, site)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    pdf.output(out)
    print("OK:", out, "| stron:", pdf.page_no(), "| pieśni z nutami:", len(numbered))
    return out


if __name__ == "__main__":
    name = sys.argv[sys.argv.index("--collection") + 1] if "--collection" in sys.argv else "koledy"
    build(name)
