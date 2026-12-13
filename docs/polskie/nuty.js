/* Śpiewnik — nuty: układ i rysowanie (SVG, vanilla JS). Dane: model `music` z site.py (kontrakt §2).
   Układ przeniesiony z prototypu engine.js: rozstaw nut wg rytmu (POS), klucze wektorowo (GLY), znaki przy
   kluczu, transpozycja diatoniczna, linie dodane, chorągiewki, kropki, tekst pod nutami, akordy nad taktami.
   Tylko rysuje — odtwarzanie, zakładki i przewijanie są w app.js. Wystawia window.Nuty. */
(function () {
  "use strict";
  var STEP = [0, 2, 4, 5, 7, 9, 11];                    // C D E F G A H → półtony
  var SHARPS = [3, 0, 4, 1, 5, 2, 6], FLATS = [6, 2, 5, 1, 4, 0, 3];   // kolejność krzyżyków / bemoli (litery)
  var SIGD = { "#": [38, 35, 39, 36, 33, 37, 34], "b": [34, 37, 33, 36, 32, 35, 31] };   // znaki przy kluczu G
  var MAJ = ["Ces", "Ges", "Des", "As", "Es", "B", "F", "C", "G", "D", "A", "E", "H", "Fis", "Cis"];
  var MIN = ["as", "es", "b", "f", "c", "g", "d", "a", "e", "h", "fis", "cis", "gis", "dis", "ais"];
  var CLEF = { treble: "G", "treble-8": "G8", bass: "F" };
  var REF = { G: 30, G8: 23, F: 18 }, SHIFT = { G: 0, G8: 7, F: 14 };   // d dolnej linii; przesunięcie znaków
  var GLY = {
    G: { vb: "0 -2 3 8", ds: "M1.75 5.25 C1.75 5.85 0.85 5.85 0.85 5.3 M1.75 5.25 L1.3 -0.9 C1.2 -1.9 2.35 -1.9 2.05 -0.6 C1.85 0.4 0.35 1.3 0.35 2.75 C0.35 3.95 1.6 4.35 2.25 3.85 C2.95 3.3 2.55 2.2 1.6 2.3 C1.0 2.4 0.9 3.2 1.5 3.35", sw: 0.24, df: "M0.62 5.3 a0.3 0.3 0 1 0 0.6 0 a0.3 0.3 0 1 0 -0.6 0" },
    F: { vb: "0 -0.5 3.4 5", ds: "M0.5 1.0 C0.45 0.15 1.5 -0.15 2.0 0.35 C2.65 1.0 2.3 2.6 0.35 3.9", sw: 0.28, df: "M0.28 1.0 a0.33 0.33 0 1 0 0.66 0 a0.33 0.33 0 1 0 -0.66 0 M2.78 0.5 a0.17 0.17 0 1 0 0.34 0 a0.17 0.17 0 1 0 -0.34 0 M2.78 1.5 a0.17 0.17 0 1 0 0.34 0 a0.17 0.17 0 1 0 -0.34 0" },
    "#": { vb: "0 -1.5 1.1 3", ds: "M0.38 -1.25 L0.38 1.4 M0.72 -1.4 L0.72 1.25", sw: 0.1, dk: "M0.12 -0.3 L0.98 -0.55 M0.12 0.55 L0.98 0.3", sw2: 0.24 },
    "b": { vb: "0 -2 1 3", ds: "M0.22 -1.9 L0.22 0.6", sw: 0.1, dk: "M0.22 0.6 C0.95 0.15 0.95 -0.65 0.22 -0.3", sw2: 0.17 },
    "n": { vb: "0 -1.5 0.9 3", ds: "M0.2 -1.4 L0.2 0.62 M0.7 -0.62 L0.7 1.4", sw: 0.1, dk: "M0.2 -0.22 L0.7 -0.42 M0.2 0.62 L0.7 0.42", sw2: 0.24 },
    "x": { vb: "0 -0.5 1 1", ds: "M0.1 -0.4 L0.9 0.4 M0.1 0.4 L0.9 -0.4", sw: 0.22 }
  };

  function px(n) { return Math.round(n * 10) / 10; }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function normTr(n) { n = ((n % 12) + 12) % 12; return n > 6 ? n - 12 : n; }
  function letterOf(f) { return ((4 * f) % 7 + 7) % 7; } // litera toniki durowej dla liczby kwint

  // tonacja po transpozycji: {fifths, ds (przesunięcie diatoniczne), name (polska nazwa)}
  function keyInfo(key, tr) {
    var f0 = (key && key.fifths) || 0, minor = !!(key && /^[a-h]/.test(key.name || "")), f = f0, ds = 0;
    tr = normTr(tr || 0);
    if (tr) {
      f = ((f0 + 7 * tr) % 12 + 12) % 12; if (f > 6) f -= 12;       // jak engine.js: −5 … +6 znaków
      ds = ((letterOf(f) - letterOf(f0)) % 7 + 7) % 7;
      var want = tr * 7 / 12;
      while (ds - want > 3.5) ds -= 7;
      while (want - ds > 3.5) ds += 7;
    }
    return { fifths: f, ds: ds, tr: tr, minor: minor, name: (minor ? MIN : MAJ)[f + 7] || (key && key.name) || "" };
  }
  function keyAlt(f, letter) {
    if (f > 0 && SHARPS.slice(0, f).indexOf(letter) >= 0) return 1;
    if (f < 0 && FLATS.slice(0, -f).indexOf(letter) >= 0) return -1;
    return 0;
  }
  var ACC = { "-2": "bb", "-1": "b", "0": "n", "1": "#", "2": "x" };

  // kopia głosu po transpozycji (d, midi, znaki przygodne liczone na nowo w obrębie taktu)
  function voiceNotes(v, k) {
    var eff = {}, bar = -1, prev = null;
    return (v.notes || []).map(function (n) {
      var o = { t: n.t, dur: n.dur, bar: n.bar, rest: !!n.rest, tie: !!n.tie, lyr: n.lyr, chord: n.chord };
      if (n.rest) { prev = null; return o; }
      if (n.bar !== bar) { eff = {}; bar = n.bar; }
      var head = function (h, tied) {                    // jedna główka: transpozycja i znak w obrębie taktu
        var x = { d: h.d + k.ds, midi: h.midi + k.tr, acc: h.acc || null };
        if (k.tr) {
          var L = ((x.d % 7) + 7) % 7, alt = x.midi - (12 * (Math.floor(x.d / 7) + 1) + STEP[L]);
          var cur = eff[x.d] != null ? eff[x.d] : keyAlt(k.fifths, L);
          x.acc = (alt === cur || tied) ? null : (ACC[alt] || null);
          eff[x.d] = alt;
        }
        return x;
      };
      var m = head(n, prev && prev.tie && prev.d === n.d + k.ds);
      o.d = m.d; o.midi = m.midi; o.acc = m.acc;
      if (n.more && n.more.length) o.more = n.more.map(function (h) { return head(h, prev && prev.tie); });   // akord (model z chwytów)
      prev = o;
      return o;
    });
  }

  // rozstaw nut w takcie wg rytmu (engine.js POS): waga 2,2 + 0,3·długość (w ósemkach) do następnego wejścia
  function spacing(music) {
    var nb = (music.bars || []).length, start = {}, end = {}, on = {}, u8 = 8 / (music.unit || 8);
    music.voices.forEach(function (v) {
      (v.notes || []).forEach(function (n) {
        if (n.bar + 1 > nb) nb = n.bar + 1;
        if (start[n.bar] == null || n.t < start[n.bar]) start[n.bar] = n.t;
        if (end[n.bar] == null || n.t + n.dur > end[n.bar]) end[n.bar] = n.t + n.dur;
        (on[n.bar] = on[n.bar] || {})[n.t] = 1;
      });
    });
    var pos = [];
    for (var b = 0; b < nb; b++) {
      var ts = Object.keys(on[b] || {}).map(Number).sort(function (a, c) { return a - c; }), tot = 0, acc = 0, m = {};
      ts.forEach(function (t, i) { tot += 2.2 + 0.3 * ((i + 1 < ts.length ? ts[i + 1] : end[b]) - t) * u8; });
      ts.forEach(function (t, i) { m[t] = tot ? acc / tot : 0; acc += 2.2 + 0.3 * ((i + 1 < ts.length ? ts[i + 1] : end[b]) - t) * u8; });
      pos.push(m);
    }
    var vend = 0;
    Object.keys(end).forEach(function (b) { if (end[b] > vend) vend = end[b]; });
    return { nb: nb, pos: pos, start: start, end: vend };
  }

  // ---- prymitywy SVG (współrzędne względem górnej linii pięciolinii) ----
  function glyph(k, l, t, w, h) {
    var g = GLY[k], s = '<svg x="' + px(l) + '" y="' + px(t) + '" width="' + px(w) + '" height="' + px(h) + '" viewBox="' + g.vb + '" overflow="visible">'
      + '<path d="' + g.ds + '" fill="none" stroke="currentColor" stroke-width="' + g.sw + '" stroke-linecap="round"/>';
    if (g.dk) s += '<path d="' + g.dk + '" fill="none" stroke="currentColor" stroke-width="' + g.sw2 + '"/>';
    if (g.df) s += '<path d="' + g.df + '" fill="currentColor"/>';
    return s + "</svg>";
  }
  function rect(x, y, w, h) { return '<rect x="' + px(x) + '" y="' + px(y) + '" width="' + px(w) + '" height="' + px(h) + '"/>'; }
  function noteVal(dur, unit) {                         // → {base (w ćwierćnutach), dot}
    var q = dur * 4 / unit, base = 4;
    while (base > 0.125 && base > q + 1e-6) base /= 2;
    return { base: base, dot: Math.abs(q - base * 1.5) < 1e-6 };
  }
  function accGlyph(a, x, cy, s) {
    if (a === "#") return glyph("#", x, cy - s * 1.5, s * 1.1, s * 3);
    if (a === "b") return glyph("b", x, cy - s * 2, s, s * 3);
    if (a === "bb") return glyph("b", x - s * 0.8, cy - s * 2, s, s * 3) + glyph("b", x, cy - s * 2, s, s * 3);
    if (a === "n") return glyph("n", x + s * 0.1, cy - s * 1.5, s * 0.9, s * 3);
    if (a === "x") return glyph("x", x + s * 0.1, cy - s * 0.5, s, s);
    return "";
  }
  // nuta (engine.js drawNote) → {svg, top, bot}
  // stem: liczba = trzonek dłuższy o tyle px (akord), -1 = sama główka (pozostałe dźwięki akordu)
  function drawNote(n, x, s, ref, up, unit, stem) {
    var off = n.d - ref, cy = 4 * s - off * s / 2, out = "", k, top = cy - s * 0.6, bot = cy + s * 0.6;
    var ext = stem > 0 ? stem : 0, sl = s * 3.4 + ext;
    var v = noteVal(n.dur, unit), lw = Math.max(1, s * 0.13);
    for (k = -2; k >= off; k -= 2) out += rect(x - s * 1.05, 4 * s - k * s / 2 - lw / 2, s * 2.1, lw);
    for (k = 10; k <= off; k += 2) out += rect(x - s * 1.05, 4 * s - k * s / 2 - lw / 2, s * 2.1, lw);
    if (up == null) up = off < 4;
    var hollow = v.base >= 2, whole = v.base >= 4;
    out += '<ellipse cx="' + px(x) + '" cy="' + px(cy) + '" rx="' + px(s * (whole ? 0.78 : 0.64)) + '" ry="' + px(s * 0.47) + '"'
      + ' transform="rotate(' + (whole ? -10 : -22) + ' ' + px(x) + ' ' + px(cy) + ')"'
      + (hollow ? ' fill="none" stroke="currentColor" stroke-width="' + px(Math.max(1.2, s * 0.2)) + '"' : "") + "/>";
    var sw = Math.max(1.1, s * 0.16), flags = v.base <= 0.5 ? Math.round(Math.log(1 / v.base) / Math.LN2) : 0;
    if (!whole && stem !== -1) {
      if (up) { out += rect(x + s * 0.53, cy - sl, sw, sl); top = Math.min(top, cy - sl); }
      else { out += rect(x - s * 0.66, cy, sw, sl); bot = Math.max(bot, cy + sl); }
      for (var f = 0; f < flags; f++) {
        var sx = up ? x + s * 0.53 + sw : x - s * 0.66 + sw, d = up ? 1 : -1, y0 = up ? cy - sl + f * s * 0.75 : cy + sl - f * s * 0.75;
        out += '<path d="M' + px(sx) + " " + px(y0)
          + " C" + px(sx + s * 0.15) + " " + px(y0 + d * s * 0.9) + " " + px(sx + s * 1.1) + " " + px(y0 + d * s * 1.1) + " " + px(sx + s * 0.75) + " " + px(y0 + d * s * 2.4)
          + " C" + px(sx + s * 0.9) + " " + px(y0 + d * s * 1.45) + " " + px(sx + s * 0.3) + " " + px(y0 + d * s * 1.15) + " " + px(sx) + " " + px(y0 + d * s * 1.0) + 'Z"/>';
      }
    }
    if (v.dot) {
      var dy = Math.abs(off) % 2 === 0 ? -s / 2 : 0;
      out += '<circle cx="' + px(x + s * 1.14) + '" cy="' + px(cy + dy) + '" r="' + px(s * 0.19) + '"/>';
    }
    if (n.acc) out += accGlyph(n.acc, x - s * 2.0, cy, s);
    return { svg: out, top: Math.min(top, 4 * s - Math.max(off, 8) * s / 2), bot: Math.max(bot, 4 * s - Math.min(off, 0) * s / 2), cy: cy, up: up };
  }
  function drawRest(n, x, s, unit, shift) {
    var v = noteVal(n.dur, unit), y = shift || 0, out = "";
    if (v.base >= 4) out = rect(x - s * 0.6, s + y, s * 1.2, s * 0.5);
    else if (v.base >= 2) out = rect(x - s * 0.6, 1.5 * s + y, s * 1.2, s * 0.5);
    else if (v.base >= 1) out = '<path d="M' + px(x - s * 0.3) + " " + px(0.6 * s + y) + " l" + px(s * 0.65) + " " + px(s * 0.9) + " l" + px(-s * 0.55) + " " + px(s * 0.75)
      + " l" + px(s * 0.6) + " " + px(s * 0.85) + " c" + px(-s * 0.7) + " " + px(-s * 0.3) + " " + px(-s * 0.8) + " " + px(s * 0.4) + " " + px(-s * 0.2) + " " + px(s * 0.8)
      + '" fill="none" stroke="currentColor" stroke-width="' + px(Math.max(1.3, s * 0.22)) + '" stroke-linejoin="round"/>';
    else {
      var nf = Math.round(Math.log(1 / v.base) / Math.LN2);
      for (var i = 0; i < nf; i++) {
        var yy = 1.5 * s + y + i * s;
        out += '<circle cx="' + px(x - s * 0.25 - i * s * 0.2) + '" cy="' + px(yy) + '" r="' + px(s * 0.24) + '"/>'
          + '<path d="M' + px(x - s * 0.25 - i * s * 0.2) + " " + px(yy + s * 0.1) + " Q" + px(x + s * 0.2 - i * s * 0.2) + " " + px(yy + s * 0.25) + " " + px(x + s * 0.4 - i * s * 0.2) + " " + px(yy - s * 0.3)
          + '" fill="none" stroke="currentColor" stroke-width="' + px(Math.max(1, s * 0.14)) + '"/>';
      }
      out += rect(x + s * 0.32 - (nf - 1) * s * 0.2, 1.2 * s + y, Math.max(1, s * 0.14), s * (1.6 + nf * 0.7));
    }
    if (v.dot) out += '<circle cx="' + px(x + s * 0.9) + '" cy="' + px(1.5 * s + y) + '" r="' + px(s * 0.19) + '"/>';
    return out;
  }

  // akord na jednym trzonku (model z chwytów: n.more = pozostałe dźwięki); sekundy przesunięte w bok,
  // znaki przygodne schodkami. → {svg, top, bot, cy, cys, up}
  function drawChord(n, x, s, ref, up, unit) {
    var hs = [n].concat(n.more).slice().sort(function (a, b) { return a.d - b.d; });
    var lo = hs[0].d - ref, hi = hs[hs.length - 1].d - ref;
    if (up == null) up = (lo + hi) / 2 < 4;
    var span = (hi - lo) * s / 2, out = "", top = 1e9, bot = -1e9, cys = [], shifted = [], col = 0;
    hs.forEach(function (h, i) {
      var sh = i > 0 && hs[i].d - hs[i - 1].d === 1 && !shifted[i - 1];
      shifted[i] = sh;
      var hx = sh ? (up ? x + s * 1.2 : x - s * 1.2) : x;
      var stemHead = up ? i === 0 : i === hs.length - 1;
      var r = drawNote({ d: h.d, dur: n.dur, acc: null }, hx, s, ref, up, unit, stemHead ? span : -1);
      out += r.svg; top = Math.min(top, r.top); bot = Math.max(bot, r.bot); cys.push(r.cy);
    });
    for (var i = hs.length - 1; i >= 0; i--) {             // znaki od góry, co drugi dalej w lewo
      if (!hs[i].acc) continue;
      var cy = 4 * s - (hs[i].d - ref) * s / 2;
      out += accGlyph(hs[i].acc, x - s * (2.0 + 1.1 * (col % 2)), cy, s);
      col++;
    }
    return { svg: out, top: top, bot: bot, cy: cys[up ? 0 : cys.length - 1], cys: cys, up: up };
  }

  // pięciolinie dla wybranego głosu: [{clef, parts:[{notes, up}], lyr}]
  function staves(music, k, voice) {
    var vs = music.voices, conv = vs.map(function (v) { return voiceNotes(v, k); });
    var lyrIdx = 0;
    vs.forEach(function (v, i) { if (!lyrIdx && (v.notes || []).some(function (n) { return n.lyr; })) lyrIdx = i; });
    var lyr = conv[lyrIdx];
    if (voice === "*" && vs.length > 1) {
      var n = vs.length, top = [0, 1], bot = n === 2 ? [] : vs.slice(2, 4).map(function (v, i) { return i + 2; });
      if (n === 2 && CLEF[vs[1].clef] === "F") { top = [0]; bot = [1]; }
      var mk = function (ix, clef) {
        return { clef: clef, parts: ix.map(function (i, j) { return { notes: conv[i], up: ix.length > 1 ? j === 0 : null }; }) };
      };
      var st = [mk(top, CLEF[vs[top[0]].clef] === "F" ? "F" : "G")];
      if (bot.length) st.push(mk(bot, "F"));
      st[0].lyr = lyr;
      return st;
    }
    var i = 0;
    vs.forEach(function (v, j) { if (v.id === voice) i = j; });
    return [{ clef: CLEF[vs[i].clef] || "G", parts: [{ notes: conv[i] }], lyr: lyr }];
  }

  // o: {music, voice ('S'… lub '*'), tr, verse (0..), s, width, chords (bool), chordName(fn), hl (t albo null)}
  // → HTML: jeden <svg> na system (div.sys data-sb/data-be)
  function render(o) {
    var music = o.music, unit = music.unit || 8, k = keyInfo(music.key, o.tr || 0), nAcc = Math.abs(k.fifths);
    var accT = k.fifths > 0 ? "#" : "b", sp = spacing(music), NB = sp.nb;
    var st = staves(music, k, o.voice), s = o.voice === "*" && st.length > 1 ? o.s * 0.8 : o.s;
    var fs = Math.max(12, s * 1.55), W = o.width, x0 = 2, verse = o.verse || 0;
    var meter = music.meter || [4, 4];
    var hw = function (first) { return s * 3.4 + nAcc * s * 0.95 + (first ? s * 2.4 : 0) + s * 0.4; };
    // takty w systemie: jak engine.js niezależnie od znaków przy kluczu (transpozycja nie przestawia układu)
    var bps = Math.max(1, Math.min(8, Math.floor((W - x0 - s * 3.8) / (13 * s))));
    // mniej taktów, gdy sylaby którejkolwiek zwrotki nie mieszczą się w takcie (tekst wychodziłby za prawą krawędź);
    // szacunek szerokości: ~0.5 em na znak + odstęp, maksimum po zwrotkach, więc układ nie skacze między zwrotkami
    var need = [];
    (music.voices || []).forEach(function (v) { (v.notes || []).forEach(function (n) {
      (n.lyr || []).forEach(function (t, z) {
        if (!t) return;
        var r = need[n.bar] || (need[n.bar] = []);
        r[z] = (r[z] || 0) + t.length * fs * 0.5 + fs * 0.3;
      });
    }); });
    var maxNeed = 0;
    need.forEach(function (r) { (r || []).forEach(function (w) { if (w > maxNeed) maxNeed = w; }); });
    while (bps > 1 && maxNeed > (W - x0 - hw(true) - 2) / bps * 0.97) bps--;
    var html = "", systems = [], chordAt = function (b) { var c = (music.bars[b] || {}).chord; return c || null; };
    var chordNotes = null;                               // model z chwytów: nazwy akordów przy nutach (n.chord)
    music.voices.forEach(function (v) { if (!chordNotes && (v.notes || []).some(function (n) { return n.chord; }))
      chordNotes = v.notes.filter(function (n) { return n.chord; }); });
    for (var sb = 0; sb < NB; sb += bps) {
      var be = Math.min(NB, sb + bps), first = sb === 0, h0 = hw(first);
      var bw = (W - x0 - h0 - 2) / bps;
      var bx = function (b) { return x0 + h0 + (b - sb) * bw; };
      var nx = function (n) { var p = sp.pos[n.bar] || {}; return bx(n.bar) + bw * 0.14 + (p[n.t] || 0) * bw * 0.8; };
      var sw = h0 + bw * (be - sb);
      // 1) każda pięciolinia osobno (y względem górnej linii), z zasięgiem w górę/dół
      var blocks = st.map(function (stf) {
        var out = "", top = -s * 0.5, bot = 4 * s + s * 0.5, ref = REF[stf.clef], lw = Math.max(1, s * 0.12);
        for (var l = 0; l < 5; l++) out += rect(x0, l * s - lw / 2, sw, lw);
        out += stf.clef === "F" ? glyph("F", x0 + s * 0.15, -s * 0.5, s * 3.4, s * 5) : glyph("G", x0 + s * 0.1, -s * 2, s * 3, s * 8);
        if (stf.clef === "G8") out += '<text class="c8" x="' + px(x0 + s * 1.3) + '" y="' + px(s * 7.1) + '" font-size="' + px(s * 1.05) + '" text-anchor="middle">8</text>';
        for (var a = 0; a < nAcc; a++) {
          var ay = 4 * s - (SIGD[accT][a] - SHIFT[stf.clef] - ref) * s / 2;
          out += accT === "#" ? glyph("#", x0 + s * 3.3 + a * s * 0.95, ay - s * 1.5, s * 1.1, s * 3) : glyph("b", x0 + s * 3.3 + a * s * 0.95, ay - s * 2, s, s * 3);
        }
        if (first) {
          var tx = x0 + s * 3.5 + nAcc * s * 0.95 + s * 0.8;
          out += '<text class="ts" x="' + px(tx) + '" y="' + px(s * 1.85) + '" font-size="' + px(s * 2.4) + '" text-anchor="middle">' + meter[0] + "</text>"
            + '<text class="ts" x="' + px(tx) + '" y="' + px(s * 3.85) + '" font-size="' + px(s * 2.4) + '" text-anchor="middle">' + meter[1] + "</text>";
        }
        stf.parts.forEach(function (p, pi) {
          var ns = p.notes;
          ns.forEach(function (n, i) {
            if (n.bar < sb || n.bar >= be) return;
            var x = nx(n), g;
            if (n.rest) {
              g = drawRest(n, x, s, unit, p.up == null ? 0 : (pi === 0 ? -s : s));
              out += '<g class="nt" data-a="' + n.t + '" data-b="' + (n.t + n.dur) + '">' + g + "</g>";
              return;
            }
            var r = n.more && n.more.length ? drawChord(n, x, s, ref, p.up, unit) : drawNote(n, x, s, ref, p.up, unit);
            top = Math.min(top, r.top); bot = Math.max(bot, r.bot);
            g = r.svg;
            if (n.tie) {                                   // łuk do następnej nuty (albo do końca systemu)
              var nn = ns[i + 1], x2 = nn && !nn.rest && nn.bar < be ? nx(nn) - s * 0.7 : x0 + sw - s * 0.3;
              (r.cys || [r.cy]).forEach(function (cy) {
                var yy = r.up ? cy + s * 0.65 : cy - s * 0.65, dd = r.up ? 1 : -1, x1 = x + s * 0.7, mx = (x1 + x2) / 2;
                g += '<path d="M' + px(x1) + " " + px(yy) + " Q" + px(mx) + " " + px(yy + dd * s * 1.1) + " " + px(x2) + " " + px(yy)
                  + " Q" + px(mx) + " " + px(yy + dd * s * 0.75) + " " + px(x1) + " " + px(yy) + 'Z"/>';
              });
            }
            out += '<g class="nt" data-a="' + n.t + '" data-b="' + (n.t + n.dur) + '">' + g + "</g>";
          });
        });
        for (var b2 = sb + 1; b2 <= be; b2++) {
          var last = b2 === NB;
          out += rect(bx(b2) - (last ? 4 : 1), 0, Math.max(1, s * 0.15), 4 * s);
          if (last) out += rect(bx(b2) - 2, 0, Math.max(2.5, s * 0.38), 4 * s);
        }
        // tekst pod nutami: sylaby bieżącej zwrotki
        var ly = [];
        if (stf.lyr) stf.lyr.forEach(function (n) {
          if (n.bar < sb || n.bar >= be || !n.lyr) return;   // pauza z sylabą: tekst bez akordu (N.C.)
          var t = n.lyr[verse] != null ? n.lyr[verse] : (n.lyr[0] || "");
          if (t) ly.push({ x: nx(n), t: t, a: n.t, b: n.t + n.dur });
        });
        // sylaby nie mogą na siebie nachodzić: przy ciasnym rozstawie przesuń kolejną w prawo (szacunek szerokości)
        var right = -1e9;
        ly.forEach(function (l) {
          var hw2 = Math.max(1, l.t.length) * fs * 0.27;
          if (l.x - hw2 < right + fs * 0.35) l.x = right + fs * 0.35 + hw2;
          right = l.x + hw2;
        });
        return { svg: out, top: top, bot: bot, ly: ly, parts: stf.parts.length };
      });
      // 2) złożenie w pionie: akordy, pięciolinie, tekst
      var y = 4, body = "", stTops = [];
      if (o.chords) {
        var cy0 = y + fs * 1.0, chs = "";
        var cht = function (c, x) {
          return '<text class="ch" x="' + px(x) + '" y="' + px(cy0) + '" font-size="' + px(fs) + '" data-pl="' + esc(c) + '">'
            + esc(o.chordName ? o.chordName(c) : c) + "</text>";
        };
        if (chordNotes) {                                  // przy nutach (zmiana akordu także w środku taktu)
          var cr = -1e9, at = [];
          chordNotes.forEach(function (n) { if (n.bar >= sb && n.bar < be) at.push([nx(n) - s * 0.6, n.chord, n]); });
          if (chordAt(sb) && !(at.length && at[0][2].bar === sb && at[0][2].t === (sp.start[sb] || 0))) at.unshift([bx(sb) + bw * 0.08, chordAt(sb)]);
          at.forEach(function (a) {
            var xx = Math.max(a[0], cr + fs * 0.4);
            chs += cht(a[1], xx);
            cr = xx + a[1].length * fs * 0.6;
          });
        } else for (var b = sb; b < be; b++) {
          var c = chordAt(b);
          if (c && (b === sb || c !== chordAt(b - 1))) chs += cht(c, bx(b) + bw * 0.08);
        }
        body += chs;
        y += fs * 1.35;
      }
      blocks.forEach(function (bl, i) {
        var stTop = y + Math.max(i === 0 ? s * 0.9 : s * 2.2, -bl.top + s * 0.3);
        stTops.push(stTop);
        body += '<g transform="translate(0 ' + px(stTop) + ')">' + bl.svg + "</g>";
        y = stTop + bl.bot;
        if (bl.ly.length) {
          var base = y + s * 0.4 + fs * 0.95;
          bl.ly.forEach(function (l) {
            body += '<text class="ly" x="' + px(l.x) + '" y="' + px(base) + '" font-size="' + px(fs) + '" text-anchor="middle" data-a="' + l.a + '" data-b="' + l.b + '">' + esc(l.t) + "</text>";
          });
          y = base + fs * 0.45;
        }
      });
      var last4 = stTops[stTops.length - 1] + 4 * s;
      body += rect(x0, stTops[0], st.length > 1 ? Math.max(1.5, s * 0.2) : Math.max(1, s * 0.15), last4 - stTops[0]);
      var H = Math.ceil(y + s * 0.8);
      // oś czasu systemu dla linii „ruchu” (app.js): wejścia nut [t, x] rosnąco i zakres x taktów
      var pts = [], bars = [];
      for (var b3 = sb; b3 < be; b3++) {
        bars.push([b3, bx(b3), bx(b3 + 1)]);
        var pm = sp.pos[b3] || {};
        Object.keys(pm).map(Number).sort(function (a, c) { return a - c; }).forEach(function (t) {
          pts.push([t, bx(b3) + bw * 0.14 + pm[t] * bw * 0.8]);
        });
      }
      var tEnd = sp.start[be] != null ? sp.start[be] : sp.end;
      if (tEnd != null) pts.push([tEnd, bx(be) - s * 0.6]);
      systems.push({ sb: sb, be: be, top: stTops[0], h: last4 - stTops[0], pts: pts, bars: bars });
      html += '<div class="sys" data-sb="' + sb + '" data-be="' + be + '"><svg class="score" width="' + px(W) + '" height="' + H
        + '" viewBox="0 0 ' + px(W) + " " + H + '" role="img" aria-label="Takty ' + (sb + 1) + "–" + be + '">' + body + "</svg></div>";
    }
    return { html: html, key: k, bps: bps, nb: NB, systems: systems };
  }

  // podświetlenie bieżącej nuty i sylaby (t = pozycja w zwrotce, null = brak)
  function highlight(root, t) {
    root.querySelectorAll(".nt, .ly").forEach(function (el) {
      var on = t != null && +el.getAttribute("data-a") <= t && t < +el.getAttribute("data-b");
      if (el.classList.contains("on") !== on) el.classList.toggle("on", on);
    });
  }

  window.Nuty = { render: render, highlight: highlight, keyInfo: keyInfo, normTr: normTr, spacing: spacing };
})();
