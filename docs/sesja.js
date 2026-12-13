/* Śpiewnik — wspólne granie (vanilla JS, bez bibliotek).
   Korzysta wyłącznie z window.Spiewnik (API odtwarzacza z app.js) i serwera sesji, którego adres
   podaje <meta name="sesja-url">. Pusty adres = przycisk „Razem” ukryty, skrypt nic nie robi.

   Prowadzący tworzy sesję (4-cyfrowy kod, link #s=KOD, kod QR), wybiera utwór, zwrotkę, tonację,
   tempo, gra/pauzuje/zatrzymuje. Uczestnicy dołączają kodem (bez konta) i podążają: synchronizacja
   jest poleceniami {nr, verse, transpose, tempo, state, t, at}, gdzie `at` to czas serwera (ms);
   każdy klient szacuje przesunięcie swojego zegara względem serwera (kilka pomiarów jak w NTP)
   i sam liczy pozycję t. Widok (tekst/chwyty/nuty, głos, A±, dźwięk) każdy wybiera sam. */
(function () {
  "use strict";

  var meta = document.querySelector('meta[name="sesja-url"]');
  var API = meta ? (meta.getAttribute("content") || "").trim().replace(/\/+$/, "") : "";
  if (!API) return;

  var LS_IMIE = "sesjaImie", LS_LICZ = "sesjaOdliczanie", SS_SESJA = "sesja";
  var S = null;                       // window.Spiewnik (ustawiane w init)

  // ---------- drobiazgi ----------
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function btn(cls, txt, fn, label) {
    var b = el("button", cls, txt); b.type = "button";
    if (label) b.setAttribute("aria-label", label);
    if (fn) b.addEventListener("click", fn);
    return b;
  }
  function svgIcon(d) {
    var s = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '" fill="currentColor"/></svg>';
    var span = el("span"); span.innerHTML = s; return span.firstChild;
  }
  var IKONY = {
    prev: "M6 5h2v14H6zM20 5v14L9 12z", next: "M16 5h2v14h-2zM4 5v14l11-7z",
    stop: "M6 6h12v12H6z", play: "M7 4.5v15l12-7.5z", pause: "M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"
  };
  function songs() { return window.SONGS || []; }
  function piesn(nr) { var a = songs(); for (var i = 0; i < a.length; i++) if (a[i].nr === nr) return a[i]; return null; }
  function muzyka(nr) { var p = piesn(nr); return p && p.music ? p.music : null; }
  function zapisz(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function wczytaj(k) { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; }

  // ---------- czas muzyczny ----------
  function taktJedn(m) { return m.meter[0] * m.unit / m.meter[1]; }           // jednostek w takcie
  function zwrotkaJedn(m) { return m.bars.length * taktJedn(m); }
  function msNaJedn(nr, tempo) {                                               // null = brak tempa
    var m = muzyka(nr);
    if (!tempo || !piesn(nr)) return null;
    return 60000 / (tempo * (m && m.beat || 1));         // bez nut: jednostka = sylaba tekstu (app.js)
  }
  function pozycja(nr, t, verse) {   // {zwrotka, takt, takty, zwrotki, ulamek}
    var m = muzyka(nr);
    if (!m) {                                           // bez nut: pozycja w liniach tekstu (tylko otwarta pieśń)
      var q = S.position && S.currentSong() === nr ? S.position(t) : null;
      return q ? { zwrotka: q.verse, takt: q.line, takty: q.lines, zwrotki: q.verses, ulamek: q.frac, wers: true } : null;
    }
    var vl = zwrotkaJedn(m), tv = t, zw = verse || 1;
    if (t >= vl) { zw = Math.floor(t / vl) + 1; tv = t - (zw - 1) * vl; }
    var takt = Math.min(m.bars.length, Math.floor(tv / taktJedn(m)) + 1);
    return { zwrotka: zw, takt: takt, takty: m.bars.length, zwrotki: m.verses || 1, ulamek: Math.min(1, tv / vl) };
  }
  // pisownia jak transpozycja chwytów w app.js (dur: C Cis D Es …, moll: c cis d dis …)
  var PL = ["C", "Cis", "D", "Es", "E", "F", "Fis", "G", "As", "A", "B", "H"];
  var PLM = ["c", "cis", "d", "dis", "e", "f", "fis", "g", "gis", "a", "b", "h"];
  var PC = { C: 0, Cis: 1, Des: 1, D: 2, Dis: 3, Es: 3, E: 4, F: 5, Fis: 6, Ges: 6, G: 7, Gis: 8, As: 8, A: 9, Ais: 10, B: 10, H: 11 };
  function tonacja(nr, tr) {
    var m = muzyka(nr), name = m && m.key && m.key.name, p = piesn(nr);
    if (!name && p && p.keyfmt) {                       // pieśń bez nut: tonacja z metryczki („a-moll”, „D-dur”)
      var km = /([A-Ha-h](?:is|es|s)?)-(dur|moll)/.exec(p.keyfmt);
      if (km) name = km[1];
    }
    if (!name) return (tr > 0 ? "+" : "") + tr;
    var mm = /^([A-Ha-h](?:is|es|s)?)(.*)$/.exec(name);
    if (!mm) return name;
    var root = mm[1], moll = root[0] !== root[0].toUpperCase();
    var k = root[0].toUpperCase() + root.slice(1).toLowerCase();
    if (PC[k] == null) return name;
    var i = ((PC[k] + tr) % 12 + 12) % 12;
    return moll ? PLM[i] : PL[i];
  }

  // ---------- zegar serwera (NTP: najkrótszy pomiar z kilku) ----------
  var zegar = { offset: 0, rtt: null, ok: false };
  function teraz() { return Date.now() + zegar.offset; }
  function pomiar() {
    var w0 = Date.now(), p0 = performance.now();
    return fetch(API + "/api/czas", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) {
      var rtt = performance.now() - p0;
      return { rtt: rtt, offset: j.now - (w0 + rtt / 2) };
    });
  }
  function synchronizuj(n) {
    var wyniki = [];
    function krok(i) {
      if (i >= n) return Promise.resolve();
      return pomiar().then(function (w) { wyniki.push(w); }, function () {})
        .then(function () { return new Promise(function (r) { setTimeout(r, 40); }); })
        .then(function () { return krok(i + 1); });
    }
    return krok(0).then(function () {
      if (!wyniki.length) return false;
      wyniki.sort(function (a, b) { return a.rtt - b.rtt; });
      zegar.offset = wyniki[0].offset; zegar.rtt = wyniki[0].rtt; zegar.ok = true;
      return true;
    });
  }
  function opoznienie() { return zegar.rtt == null ? 0 : Math.max(1, Math.round(zegar.rtt / 2)); }   // 0 = nie zmierzono

  // ---------- HTTP + strumień SSE (fetch, żeby nieść nagłówki z tokenem) ----------
  function post(sciezka, cialo, naglowki) {
    var h = { "Content-Type": "application/json" };
    for (var k in naglowki || {}) h[k] = naglowki[k];
    return fetch(API + sciezka, { method: "POST", headers: h, body: JSON.stringify(cialo || {}) })
      .then(function (r) {
        if (r.status === 204) return {};
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) { var e = new Error(j.error || ("HTTP " + r.status)); e.status = r.status; throw e; }
          return j;
        });
      });
  }
  // strumien(sciezka, nagłówki, onZdarzenie(nazwa, dane), onStatus(bool), onBrak()) → {stop}
  function strumien(sciezka, naglowki, onZd, onStatus, onBrak) {
    var stop = false, ac = null, proba = 0;
    function polacz() {
      if (stop) return;
      ac = new AbortController();
      fetch(API + sciezka, { headers: naglowki, cache: "no-store", signal: ac.signal }).then(function (r) {
        if (r.status === 404 || r.status === 401) { stop = true; onStatus(false); onBrak(r.status); return; }
        if (!r.ok || !r.body) throw new Error("HTTP " + r.status);
        proba = 0; onStatus(true);
        var rd = r.body.getReader(), dec = new TextDecoder(), buf = "";
        function czytaj() {
          return rd.read().then(function (x) {
            if (x.done) throw new Error("koniec strumienia");
            buf += dec.decode(x.value, { stream: true }).replace(/\r\n/g, "\n");
            var i;
            while ((i = buf.indexOf("\n\n")) >= 0) {
              var blok = buf.slice(0, i); buf = buf.slice(i + 2);
              var nazwa = "message", dane = [];
              blok.split("\n").forEach(function (l) {
                if (l.indexOf("event:") === 0) nazwa = l.slice(6).trim();
                else if (l.indexOf("data:") === 0) dane.push(l.slice(5).replace(/^ /, ""));
              });
              if (dane.length) { try { onZd(nazwa, JSON.parse(dane.join("\n"))); } catch (e) { console.error(e); } }
            }
            return czytaj();
          });
        }
        return czytaj();
      }).catch(function () {
        if (stop) return;
        onStatus(false);
        proba++;
        setTimeout(polacz, Math.min(10000, 500 * Math.pow(2, proba)));
      });
    }
    polacz();
    return { stop: function () { stop = true; if (ac) ac.abort(); } };
  }

  // ---------- kod QR (tryb bajtowy, poziom M, wersje 1–6: do 106 bajtów) ----------
  var QR = (function () {
    var WER = [null, [1, 16, 10], [1, 28, 16], [1, 44, 26], [2, 32, 18], [2, 43, 24], [4, 27, 16]]; // [bloki, dane/blok, ec/blok]
    var ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];
    function mul(x, y) { var z = 0; for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 255; }
    function dzielnik(n) {
      var r = []; for (var i = 0; i < n - 1; i++) r.push(0); r.push(1);
      var root = 1;
      for (i = 0; i < n; i++) {
        for (var j = 0; j < n; j++) { r[j] = mul(r[j], root); if (j + 1 < n) r[j] ^= r[j + 1]; }
        root = mul(root, 2);
      }
      return r;
    }
    function reszta(dane, dz) {
      var r = dz.map(function () { return 0; });
      dane.forEach(function (b) {
        var f = b ^ r.shift(); r.push(0);
        for (var i = 0; i < dz.length; i++) r[i] ^= mul(dz[i], f);
      });
      return r;
    }
    function koduj(tekst) {
      var bajty = Array.prototype.slice.call(new TextEncoder().encode(tekst));
      var v = 1;
      while (v <= 6 && WER[v][0] * WER[v][1] - 2 < bajty.length) v++;
      if (v > 6) return null;
      var nb = WER[v][0], nd = WER[v][1], ne = WER[v][2], poj = nb * nd;
      // strumień bitów: tryb 0100, długość (8 bitów), dane, terminator, dopełnienie
      var bity = [];
      function dodaj(x, n) { for (var i = n - 1; i >= 0; i--) bity.push((x >>> i) & 1); }
      dodaj(4, 4); dodaj(bajty.length, 8); bajty.forEach(function (b) { dodaj(b, 8); });
      dodaj(0, Math.min(4, poj * 8 - bity.length));
      while (bity.length % 8) bity.push(0);
      var cw = [];
      for (var i = 0; i < bity.length; i += 8) { var b = 0; for (var j = 0; j < 8; j++) b = (b << 1) | bity[i + j]; cw.push(b); }
      for (var pad = 0xEC; cw.length < poj; pad ^= 0xEC ^ 0x11) cw.push(pad);
      // bloki + korekcja błędów, przeplot
      var dz = dzielnik(ne), bl = [], ec = [];
      for (i = 0; i < nb; i++) { var d = cw.slice(i * nd, (i + 1) * nd); bl.push(d); ec.push(reszta(d, dz)); }
      var wynik = [];
      for (i = 0; i < nd; i++) for (j = 0; j < nb; j++) wynik.push(bl[j][i]);
      for (i = 0; i < ne; i++) for (j = 0; j < nb; j++) wynik.push(ec[j][i]);

      var n = 17 + 4 * v, M = [], F = [];
      for (i = 0; i < n; i++) { M.push(new Array(n).fill(false)); F.push(new Array(n).fill(false)); }
      function ustaw(x, y, c) { M[y][x] = c; F[y][x] = true; }
      for (i = 0; i < n; i++) { ustaw(6, i, i % 2 === 0); ustaw(i, 6, i % 2 === 0); }
      [[3, 3], [n - 4, 3], [3, n - 4]].forEach(function (p) {
        for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
          var x = p[0] + dx, y = p[1] + dy, dist = Math.max(Math.abs(dx), Math.abs(dy));
          if (x >= 0 && x < n && y >= 0 && y < n) ustaw(x, y, dist !== 2 && dist !== 4);
        }
      });
      var al = ALIGN[v];
      al.forEach(function (ay, ia) {
        al.forEach(function (ax, ib) {
          if ((ia === 0 && ib === 0) || (ia === 0 && ib === al.length - 1) || (ia === al.length - 1 && ib === 0)) return;
          for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) ustaw(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        });
      });
      function format(maska) {
        var dane = (0 << 3) | maska, r = dane;                 // poziom M = 00
        for (var k = 0; k < 10; k++) r = (r << 1) ^ ((r >>> 9) * 0x537);
        var bits = ((dane << 10) | r) ^ 0x5412;
        function bit(k) { return ((bits >>> k) & 1) === 1; }
        for (k = 0; k <= 5; k++) ustaw(8, k, bit(k));
        ustaw(8, 7, bit(6)); ustaw(8, 8, bit(7)); ustaw(7, 8, bit(8));
        for (k = 9; k < 15; k++) ustaw(14 - k, 8, bit(k));
        for (k = 0; k < 8; k++) ustaw(n - 1 - k, 8, bit(k));
        for (k = 8; k < 15; k++) ustaw(8, n - 15 + k, bit(k));
        ustaw(8, n - 8, true);
      }
      format(0);
      // rozmieszczenie danych zygzakiem od prawego dolnego rogu
      var k = 0;
      for (var right = n - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (var vert = 0; vert < n; vert++) {
          for (j = 0; j < 2; j++) {
            var x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
            if (!F[y][x] && k < wynik.length * 8) { M[y][x] = ((wynik[k >>> 3] >>> (7 - (k & 7))) & 1) === 1; k++; }
          }
        }
      }
      var MASKI = [
        function (x, y) { return (x + y) % 2 === 0; }, function (x, y) { return y % 2 === 0; },
        function (x) { return x % 3 === 0; }, function (x, y) { return (x + y) % 3 === 0; },
        function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
        function (x, y) { return x * y % 2 + x * y % 3 === 0; },
        function (x, y) { return (x * y % 2 + x * y % 3) % 2 === 0; },
        function (x, y) { return ((x + y) % 2 + x * y % 3) % 2 === 0; }
      ];
      function maskuj(m) {
        for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (!F[y][x] && MASKI[m](x, y)) M[y][x] = !M[y][x];
      }
      function kara() {   // uproszczona: serie, bloki 2×2, równowaga
        var p = 0, x, y, run;
        for (y = 0; y < n; y++) { run = 1; for (x = 1; x < n; x++) { if (M[y][x] === M[y][x - 1]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
        for (x = 0; x < n; x++) { run = 1; for (y = 1; y < n; y++) { if (M[y][x] === M[y - 1][x]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
        var ciemne = 0;
        for (y = 0; y < n; y++) for (x = 0; x < n; x++) {
          if (M[y][x]) ciemne++;
          if (x < n - 1 && y < n - 1 && M[y][x] === M[y][x + 1] && M[y][x] === M[y + 1][x] && M[y][x] === M[y + 1][x + 1]) p += 3;
        }
        return p + Math.floor(Math.abs(ciemne * 20 - n * n * 10) / (n * n)) * 10;
      }
      var best = 0, bestP = Infinity;
      for (var m = 0; m < 8; m++) { maskuj(m); format(m); var p = kara(); if (p < bestP) { bestP = p; best = m; } maskuj(m); }
      maskuj(best); format(best);
      return M;
    }
    function svg(tekst) {
      var M = koduj(tekst);
      if (!M) return null;
      var n = M.length, q = 4, d = "";
      for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (M[y][x]) d += "M" + (x + q) + " " + (y + q) + "h1v1h-1z";
      var s = n + 2 * q;
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + s + " " + s + '" shape-rendering="crispEdges" role="img" aria-label="Kod QR z linkiem do sesji">'
        + '<rect width="' + s + '" height="' + s + '" fill="#fff"/><path d="' + d + '" fill="#111"/></svg>';
    }
    return { koduj: koduj, svg: svg };
  })();
  window.SesjaQR = QR;     // do testów

  // ---------- odliczanie (jeden takt) ----------
  var audio = null, klikGlosnosc = null;
  function wyciszony() {               // własne wyciszenie uczestnika (przycisk dźwięku w odtwarzaczu)
    try { var v = typeof S.view === "function" ? S.view() : null; return !!(v && v.muted); } catch (e) { return false; }
  }
  function dzwiek() {
    try {
      if (!audio) {
        audio = new (window.AudioContext || window.webkitAudioContext)();
        klikGlosnosc = audio.createGain(); klikGlosnosc.connect(audio.destination);
        ustawWyciszenie();
      }
      if (audio.state === "suspended") audio.resume();
    } catch (e) { audio = null; klikGlosnosc = null; }
  }
  // wyciszenie działa też na kliknięcia już zaplanowane (np. wyciszenie w trakcie odliczania)
  function ustawWyciszenie() { if (klikGlosnosc) klikGlosnosc.gain.value = wyciszony() ? 0 : 1; }
  function klik(kiedyLokalnie, mocny) {
    if (!audio || audio.state !== "running" || wyciszony()) return;
    var t = audio.currentTime + Math.max(0, (kiedyLokalnie - Date.now()) / 1000);
    var o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = mocny ? 1500 : 1000;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    o.connect(g); g.connect(klikGlosnosc || audio.destination); o.start(t); o.stop(t + 0.1);
  }
  // uderzenia w takcie i ms na uderzenie dla odliczania
  function odliczanieTaktu(nr, tempo) {
    var m = muzyka(nr), bpm = tempo || (m && m.tempo) || 80;
    var ud = m ? Math.max(1, Math.round(taktJedn(m) / (m.beat || 1))) : 4;
    return { uderzen: ud, msUd: 60000 / bpm };
  }
  var nakladka = null, odlTimery = [];
  function pokazOdliczanie(startSerwera, nr, tempo) {
    schowajOdliczanie();
    var o = odliczanieTaktu(nr, tempo), poczLok = startSerwera - zegar.offset - o.uderzen * o.msUd;
    nakladka = el("div", "sj-odliczanie"); var cyfra = el("div", "sj-odl-cyfra"); nakladka.appendChild(cyfra);
    document.body.appendChild(nakladka);
    for (var i = 0; i < o.uderzen; i++) (function (i) {
      var kiedy = poczLok + i * o.msUd;
      klik(kiedy, i === 0);
      odlTimery.push(setTimeout(function () { cyfra.textContent = String(i + 1); cyfra.classList.remove("puls"); void cyfra.offsetWidth; cyfra.classList.add("puls"); }, Math.max(0, kiedy - Date.now())));
    })(i);
    odlTimery.push(setTimeout(schowajOdliczanie, Math.max(0, startSerwera - zegar.offset - Date.now())));
  }
  function schowajOdliczanie() {
    odlTimery.forEach(clearTimeout); odlTimery = [];
    if (nakladka) { nakladka.remove(); nakladka = null; }
  }

  // ---------- wspólne: start w czasie serwera ----------
  // Ustawia odtwarzacz tak, by w chwili `at` (czas serwera) był w pozycji `t` i grał.
  var startTimer = null;
  function anulujStart() { if (startTimer) { clearTimeout(startTimer); startTimer = null; } schowajOdliczanie(); }
  function grajOd(st, poStarcie) {
    anulujStart();
    var mpu = msNaJedn(st.nr, st.tempo), czekaj = st.at - teraz();
    function teraz_t() { return mpu ? st.t + Math.max(0, teraz() - st.at) / mpu : st.t; }
    if (czekaj > 15) {
      S.pause(); S.seek(st.t);
      if (st.countIn) pokazOdliczanie(st.at, st.nr, st.tempo);
      startTimer = setTimeout(function () {
        startTimer = null; S.seek(teraz_t()); S.play(); if (poStarcie) poStarcie();
      }, czekaj);
    } else {
      S.seek(teraz_t()); S.play(); if (poStarcie) poStarcie();
    }
  }

  // ======================================================================================
  // PROWADZĄCY
  // ======================================================================================
  var host = null;     // {kod, token, imie, ostatni, uczestnicy, kolejka, historia, polaczony}
  var panel = null, pill = null;

  function snapshot(nadpisz) {
    var s = S.state() || {};
    var stan = s.playing ? "playing" : ((host && host.zatrzymany) || !s.t ? "stopped" : "paused");
    var o = { nr: s.nr || 0, verse: s.verse || 1, transpose: s.transpose || 0, tempo: s.tempo || 0,
      state: stan, t: Math.max(0, s.t || 0), at: Math.round(teraz()), countIn: false, path: location.pathname };
    for (var k in nadpisz || {}) o[k] = nadpisz[k];
    return o;
  }
  function wyslijStan(st) {
    host.ostatni = st;
    post("/api/sesja/" + host.kod + "/stan", st, { Authorization: "Bearer " + host.token })
      .catch(function (e) { if (e.status === 404 || e.status === 401) sesjaUtracona(); });
    rysujPanel();
  }
  function oczekiwaneT(st) {
    if (st.state !== "playing") return st.t;
    var mpu = msNaJedn(st.nr, st.tempo);
    return mpu ? st.t + Math.max(0, teraz() - st.at) / mpu : st.t;
  }
  // czy stan odtwarzacza różni się od ostatnio wysłanego (zmiana z natywnych przycisków app.js)
  function inny(s) {
    var o = host.ostatni;
    if (!o) return true;
    if ((s.nr || 0) !== o.nr || (s.transpose || 0) !== o.transpose || Math.abs((s.tempo || 0) - o.tempo) > 0.01) return true;
    if (!!s.playing !== (o.state === "playing")) return true;
    if (!s.playing && (s.verse || 1) !== o.verse) return true;
    var mpu = msNaJedn(o.nr, o.tempo), tol = mpu ? Math.max(0.25, 120 / mpu) : 0.5;
    return Math.abs((s.t || 0) - oczekiwaneT(o)) > tol;
  }
  var debStan = null;
  function naZmianeHost() {
    if (!host) return;
    if (!startTimer) {
      var s = S.state() || {};
      if (inny(s)) {
        clearTimeout(debStan);
        debStan = setTimeout(function () {
          if (!host || startTimer) return;
          if (!inny(S.state() || {})) return;
          host.zatrzymany = false;
          wyslijStan(snapshot());
        }, 30);
      }
    }
    rysujPostep();
  }

  function hostGraj() {
    var s = S.state() || {};
    if (!s.nr) { otworzWybor("graj"); return; }
    dzwiek();
    var licz = ls(LS_LICZ) !== "0";
    var o = odliczanieTaktu(s.nr, s.tempo);
    var at = Math.round(teraz() + 300 + (licz ? o.uderzen * o.msUd : 0));
    var st = snapshot({ state: "playing", at: at, countIn: licz, t: Math.max(0, s.t || 0) });
    if (st.t > 0 && host.zatrzymany) st.t = 0;
    host.zatrzymany = false;
    wyslijStan(st);
    grajOd(st, function () { rysujPanel(); });
    rysujPanel();
  }
  function hostPauza() {
    anulujStart();
    S.pause();
    wyslijStan(snapshot({ state: "paused" }));
  }
  function hostStop() {
    anulujStart();
    S.stop();
    host.zatrzymany = true;
    wyslijStan(snapshot({ state: "stopped", t: 0 }));
  }
  function hostZmien(fn) {          // akcja na odtwarzaczu + natychmiastowy stan
    var gral = startTimer || (S.state() || {}).playing;
    anulujStart();
    fn();
    if (gral && (S.state() || {}).playing) wyslijStan(snapshot());
    else wyslijStan(snapshot({ state: host.zatrzymany ? "stopped" : "paused" }));
  }
  function hostUtwor(nr) {
    if (!nr) return;
    var biez = S.currentSong();
    if (biez && biez !== nr) host.historia.push(biez);
    anulujStart();
    S.openSong(nr);
    S.stop();
    host.zatrzymany = true;
    wyslijStan(snapshot({ state: "stopped", t: 0, nr: nr }));
  }
  function hostNastepny() {
    var nr = host.kolejka.length ? host.kolejka.shift() : null;
    if (!nr) { var b = S.currentSong(); if (b && piesn(b + 1)) nr = b + 1; }
    hostUtwor(nr);
  }
  function hostPoprzedni() {
    var nr = host.historia.pop();
    if (!nr) { var b = S.currentSong(); if (b && piesn(b - 1)) nr = b - 1; }
    if (nr) { var biez = S.currentSong(); hostUtwor(nr); host.historia.pop(); if (biez) host.kolejka.unshift(biez); rysujPanel(); }
  }

  function linkSesji(kod) { return location.origin + location.pathname + "#s=" + kod; }

  function zacznijHost(imie) {
    return post("/api/sesja", { name: imie || "" }).then(function (j) {
      host = { kod: j.code, token: j.token, imie: j.host, ostatni: null, uczestnicy: [], kolejka: [], historia: [], polaczony: false };
      zapisz(SS_SESJA, { rola: "host", kod: j.code, token: j.token, imie: j.host });
      uruchomHost();
      pokazPanel();
    });
  }
  function uruchomHost() {
    synchronizuj(6).then(function () {
      var s = S.state() || {};
      if (s.nr) wyslijStan(snapshot({ state: s.playing ? "playing" : "paused" }));
    });
    host.zegarTimer = setInterval(function () { synchronizuj(3); }, 30000);
    host.postep = setInterval(function () { if ((S.state() || {}).playing) rysujPostep(); }, 250);
    host.odswiez = setInterval(function () {   // co 5 s: dryf zegara odtwarzacza + spóźnieni
      if (host && !startTimer && (S.state() || {}).playing) wyslijStan(snapshot());
    }, 5000);
    host.str = strumien("/api/sesja/" + host.kod + "/zdarzenia", { Authorization: "Bearer " + host.token },
      function (nazwa, d) {
        if (nazwa === "participants") { host.uczestnicy = d; rysujPanel(); }
        else if (nazwa === "end") sesjaUtracona();
      },
      function (ok) { if (host) { host.polaczony = ok; rysujPanel(); } },
      function () { sesjaUtracona(); });
    S.setRemote(false);
    document.body.classList.add("sj-host");
  }
  function zakonczHost(wyslij) {
    if (!host) return;
    var h = host;
    host = null;
    anulujStart();
    if (h.str) h.str.stop();
    clearInterval(h.zegarTimer); clearInterval(h.odswiez); clearInterval(h.postep);
    if (wyslij) post("/api/sesja/" + h.kod + "/koniec", {}, { Authorization: "Bearer " + h.token }).catch(function () {});
    zapisz(SS_SESJA, null);
    document.body.classList.remove("sj-host");
    if (panel) { panel.remove(); panel = null; }
    if (pill) { pill.remove(); pill = null; }
  }
  function sesjaUtracona() {
    if (host) { zakonczHost(false); komunikat("Sesja wygasła albo serwer został uruchomiony ponownie."); }
    else if (ucz) { zakonczUcz(false); komunikat("Prowadzący zakończył sesję."); }
  }

  // ---------- panel prowadzącego ----------
  var P = {};      // elementy panelu
  function pokazPanel() {
    if (pill) { pill.remove(); pill = null; }
    if (!panel) budujPanel();
    panel.hidden = false;
    document.documentElement.classList.add("sj-blokada");
    rysujPanel();
  }
  function schowajPanel() {
    if (panel) panel.hidden = true;
    document.documentElement.classList.remove("sj-blokada");
    if (!pill && host) {
      pill = btn("sj-pill", "", pokazPanel, "Otwórz panel wspólnego grania");
      document.body.appendChild(pill);
    }
    rysujPanel();
    ustawPill();
  }
  // pigułka nad odtwarzaczem strony (gdy pieśń z nutami ma odtwarzacz przy dolnej krawędzi), nie na nim
  function ustawPill() {
    if (!pill) return;
    var pl = document.querySelector("#songview:not([hidden]) .player:not([hidden])");
    pill.style.bottom = pl && pl.offsetHeight ? (pl.offsetHeight + 10) + "px" : "";
  }
  function karta(tytul) {
    var k = el("section", "sj-karta");
    if (tytul) k.appendChild(el("div", "sj-etykieta", tytul));
    return k;
  }
  function budujPanel() {
    panel = el("div", "sj-panel"); panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Wspólne granie");
    var w = el("div", "sj-panel-w");
    var top = el("div", "sj-top");
    top.appendChild(btn("sj-ib", "‹ Utwór", schowajPanel));
    top.appendChild(el("h1", "", "Wspólne granie"));
    top.appendChild(btn("sj-ib", "Zakończ", function () { if (confirm("Zakończyć wspólne granie dla wszystkich?")) zakonczHost(true); }));
    w.appendChild(top);

    var kk = karta(); kk.classList.add("sj-kod");
    P.qr = el("div", "sj-qr");
    var kt = el("div", "sj-kod-txt");
    kt.appendChild(el("div", "sj-mala", "Kod sesji"));
    P.kod = el("div", "sj-kod-nr");
    P.link = el("a", "sj-link"); P.link.target = "_blank"; P.link.rel = "noopener";
    P.status = el("div", "sj-mala");
    var kop = btn("sj-ib sj-ib-mala", "Kopiuj link", function () {
      var l = linkSesji(host.kod);
      if (navigator.share) navigator.share({ title: "Wspólne granie", url: l }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(l).then(function () { kop.textContent = "Skopiowano"; setTimeout(function () { kop.textContent = "Kopiuj link"; }, 1500); });
    });
    kt.appendChild(P.kod); kt.appendChild(P.link); kt.appendChild(P.status); kt.appendChild(kop);
    kk.appendChild(P.qr); kk.appendChild(kt);
    w.appendChild(kk);

    var tg = karta();
    var nag = el("div", "sj-wiersz sj-miedzy");
    nag.appendChild(el("div", "sj-etykieta", "Teraz gramy"));
    nag.appendChild(btn("sj-ib sj-ib-mala", "Zmień utwór", function () { otworzWybor("graj"); }));
    tg.appendChild(nag);
    P.tytul = el("div", "sj-tytul");
    tg.appendChild(P.tytul);
    var pr = el("div", "sj-postep"); P.pasek = el("div", "sj-pasek"); var pw = el("div", "sj-pasek-w"); pw.appendChild(P.pasek);
    P.takt = el("span", "sj-takt"); pr.appendChild(pw); pr.appendChild(P.takt);
    tg.appendChild(pr);
    var ster = el("div", "sj-wiersz sj-miedzy sj-ster");
    ster.appendChild(btn("sj-ib", null, hostPoprzedni, "Poprzedni utwór")).appendChild(svgIcon(IKONY.prev));
    ster.appendChild(btn("sj-ib", null, hostStop, "Stop dla wszystkich")).appendChild(svgIcon(IKONY.stop));
    P.graj = btn("sj-graj", null, function () { if (startTimer || (S.state() || {}).playing) hostPauza(); else hostGraj(); }, "Graj dla wszystkich");
    ster.appendChild(P.graj);
    ster.appendChild(btn("sj-ib", null, hostNastepny, "Następny utwór")).appendChild(svgIcon(IKONY.next));
    P.tempo = btn("sj-ib", "", function () { P.tempoW.hidden = !P.tempoW.hidden; }, "Tempo");
    ster.appendChild(P.tempo);
    tg.appendChild(ster);
    P.tempoW = el("div", "sj-wiersz sj-chips"); P.tempoW.hidden = true;
    [-5, -1, 1, 5].forEach(function (d) {
      P.tempoW.appendChild(btn("sj-chip", (d > 0 ? "+" : "−") + Math.abs(d), function () {
        var s = S.state() || {}; var t = Math.max(20, Math.min(300, (s.tempo || 60) + d));
        hostZmien(function () { S.setTempo(t); });
      }));
    });
    P.tempoW.appendChild(btn("sj-chip", "domyślne", function () {
      var m = muzyka(S.currentSong());                 // 0 = tempo domyślne utworu (także bez nut)
      if (S.currentSong() != null) hostZmien(function () { S.setTempo(m && m.tempo || 0); });
    }));
    tg.appendChild(P.tempoW);
    var zw = el("div", "sj-wiersz sj-chips");
    zw.appendChild(el("span", "sj-szary", "Zwrotka"));
    P.zwrotki = el("span", "sj-chips"); zw.appendChild(P.zwrotki);
    tg.appendChild(zw);
    zw = el("div", "sj-wiersz sj-chips");
    zw.appendChild(el("span", "sj-szary", "Tonacja"));
    zw.appendChild(btn("sj-chip", "−½", function () { hostZmien(function () { S.setTranspose(((S.state() || {}).transpose || 0) - 1); }); }, "Pół tonu w dół"));
    P.ton = btn("sj-chip sel", "", function () { hostZmien(function () { S.setTranspose(0); }); }, "Tonacja oryginalna");
    zw.appendChild(P.ton);
    zw.appendChild(btn("sj-chip", "+½", function () { hostZmien(function () { S.setTranspose(((S.state() || {}).transpose || 0) + 1); }); }, "Pół tonu w górę"));
    tg.appendChild(zw);
    var lab = el("label", "sj-check"); var cb = el("input"); cb.type = "checkbox"; cb.checked = ls(LS_LICZ) !== "0";
    cb.addEventListener("change", function () { ls(LS_LICZ, cb.checked ? "1" : "0"); });
    lab.appendChild(cb); lab.appendChild(document.createTextNode("Odliczanie jednego taktu przed startem"));
    tg.appendChild(lab);
    w.appendChild(tg);

    var uk = karta(); P.uczNag = el("div", "sj-etykieta"); uk.appendChild(P.uczNag);
    P.ucz = el("div", "sj-lista"); uk.appendChild(P.ucz);
    w.appendChild(uk);

    var nk = karta("Następne"); P.kolejka = el("div", "sj-kolejka"); nk.appendChild(P.kolejka);
    nk.appendChild(btn("sj-dodaj", "+ dodaj z listy", function () { otworzWybor("dodaj"); }));
    w.appendChild(nk);

    panel.appendChild(w);
    document.body.appendChild(panel);
  }
  function rysujPostep() {
    if (!host) return;
    var s = S.state() || {}, poz = s.nr ? pozycja(s.nr, s.t || 0, s.verse) : null;
    if (panel && !panel.hidden) {
      P.pasek.style.width = poz ? (poz.ulamek * 100).toFixed(1) + "%" : "0";
      P.takt.textContent = poz ? (poz.wers ? "wers " : "takt ") + poz.takt + " / " + poz.takty : "";
    }
    if (pill) {
      pill.textContent = "";
      var kropka = el("span", "sj-kropka" + (host.polaczony ? " on" : ""));
      pill.appendChild(kropka);
      var online = host.uczestnicy.filter(function (u) { return u.online; }).length;
      pill.appendChild(document.createTextNode("Sesja " + host.kod + " · " + online + " os. · " + ((s.playing || startTimer) ? "gramy" : "pauza") + " · panel"));
    }
  }
  function rysujPanel() {
    if (!host) return;
    rysujPostep();
    if (!panel || panel.hidden) return;
    var s = S.state() || {}, p = s.nr ? piesn(s.nr) : null, m = s.nr ? muzyka(s.nr) : null;
    P.kod.textContent = host.kod;
    var l = linkSesji(host.kod);
    P.link.href = l; P.link.textContent = l.replace(/^https?:\/\//, "");
    if (P.qr._l !== l) { P.qr.innerHTML = QR.svg(l) || ""; P.qr._l = l; }
    P.status.textContent = (host.polaczony ? "połączono" : "łączenie…") + " · bez logowania";
    P.tytul.textContent = p ? p.title : "Wybierz utwór";
    var gra = !!startTimer || !!s.playing;
    P.graj.textContent = ""; P.graj.appendChild(svgIcon(gra ? IKONY.pause : IKONY.play));
    P.graj.setAttribute("aria-label", gra ? "Pauza dla wszystkich" : "Graj dla wszystkich");
    P.tempo.textContent = (m && m.beat === 3 ? "♩. " : "♩ ") + (s.tempo ? Math.round(s.tempo) : "–");
    P.tempo.disabled = !s.tempo;                         // brak odtwarzacza: nie ma czego grać w tempie
    if (!s.tempo) P.tempoW.hidden = true;
    P.zwrotki.textContent = "";
    var poz0 = s.nr ? pozycja(s.nr, s.t || 0, s.verse) : null, nz = m ? (m.verses || 1) : (poz0 ? poz0.zwrotki : 0), poz = s.nr ? pozycja(s.nr, s.t || 0, s.verse) : null, biezZw = poz ? poz.zwrotka : (s.verse || 1);
    for (var i = 1; i <= nz; i++) (function (i) {
      P.zwrotki.appendChild(btn("sj-chip" + (i === biezZw ? " sel" : ""), String(i), function () { hostZmien(function () { S.setVerse(i); }); }));
    })(i);
    P.ton.textContent = s.nr ? tonacja(s.nr, s.transpose || 0) : "–";
    P.ton.classList.toggle("sel", true);
    // uczestnicy (imiona tylko przez textContent)
    var on = host.uczestnicy.filter(function (u) { return u.online; });
    P.uczNag.textContent = "Uczestnicy · " + on.length;
    P.ucz.textContent = "";
    if (!host.uczestnicy.length) P.ucz.appendChild(el("div", "sj-szary sj-pusto", "Nikt jeszcze nie dołączył. Pokaż kod albo QR."));
    host.uczestnicy.forEach(function (u) {
      var r = el("div", "sj-osoba" + (u.online ? "" : " off"));
      r.appendChild(el("span", "sj-awatar", (u.name || "?").charAt(0).toUpperCase()));
      var t = el("div", "sj-osoba-t");
      t.appendChild(el("div", "sj-imie", u.name));
      t.appendChild(el("div", "sj-mala", u.online ? ([u.voice, u.view].filter(Boolean).join(" · ") || "—") : "rozłączony"));
      r.appendChild(t);
      var lat = el("span", "sj-lat " + (u.latency < 60 ? "dobra" : u.latency < 150 ? "srednia" : "slaba"), u.online && u.latency ? u.latency + " ms" : "");
      r.appendChild(lat);
      P.ucz.appendChild(r);
    });
    P.kolejka.textContent = "";
    host.kolejka.forEach(function (nr, i) {
      var pp = piesn(nr); if (!pp) return;
      var r = el("div", "sj-wiersz sj-miedzy");
      var a = btn("sj-kol-tytul", pp.title, function () { host.kolejka.splice(i, 1); hostUtwor(nr); });
      r.appendChild(a);
      r.appendChild(btn("sj-x", "×", function () { host.kolejka.splice(i, 1); rysujPanel(); }, "Usuń z kolejki"));
      P.kolejka.appendChild(r);
    });
  }

  // ---------- wybór utworu ----------
  function otworzWybor(tryb) {
    var w = el("div", "sj-wybor"); w.setAttribute("role", "dialog");
    var box = el("div", "sj-wybor-w");
    var top = el("div", "sj-wiersz sj-miedzy");
    top.appendChild(el("h2", "", tryb === "dodaj" ? "Dodaj do kolejki" : "Wybierz utwór"));
    top.appendChild(btn("sj-ib", "Zamknij", function () { w.remove(); }));
    box.appendChild(top);
    var q = el("input", "sj-input"); q.type = "search"; q.placeholder = "Szukaj tytułu lub numeru…"; q.autocomplete = "off";
    box.appendChild(q);
    var lista = el("div", "sj-wybor-lista"); box.appendChild(lista);
    function fold(s) { return (s || "").replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
    function rysuj() {
      var f = fold(q.value.trim()); lista.textContent = "";
      songs().filter(function (s) { return !f || fold(s.title).indexOf(f) >= 0 || String(s.nr) === f; }).slice(0, 200).forEach(function (s) {
        var b = btn("sj-wybor-poz", "", function () {
          w.remove();
          if (tryb === "dodaj") { host.kolejka.push(s.nr); rysujPanel(); } else hostUtwor(s.nr);
        });
        b.appendChild(el("span", "sj-nr", String(s.nr))); b.appendChild(el("span", "", s.title));
        if (s.music) b.appendChild(el("span", "sj-nuty", "♪"));
        lista.appendChild(b);
      });
    }
    q.addEventListener("input", rysuj); rysuj();
    w.appendChild(box);
    w.addEventListener("click", function (e) { if (e.target === w) w.remove(); });
    document.body.appendChild(w);
    q.focus();
  }

  // ======================================================================================
  // UCZESTNIK
  // ======================================================================================
  var ucz = null;     // {kod, id, imie, host, stan, polaczony}
  var zdarzenieWidoku = false;   // strona wysyła zdarzenie 'view' (wtedy odpytywanie widoku rzadkie)
  var SCIEZKA = /^\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]*$/;   // tylko ścieżka tej samej domeny, bez „//”
  var pasek = null, U = {};

  function dolacz(kod, imie) {
    return post("/api/sesja/" + kod + "/dolacz", { name: imie }).then(function (j) {
      ucz = { kod: kod, id: j.id, imie: imie, host: j.host, stan: null, polaczony: false };
      zapisz(SS_SESJA, { rola: "ucz", kod: kod, id: j.id, imie: imie, host: j.host });
      uruchomUcz();
    });
  }
  function uruchomUcz() {
    S.setRemote(true);
    document.body.classList.add("sj-uczestnik");
    budujPasek();
    synchronizuj(6).then(function () { wyslijWidok(); if (ucz && ucz.stan) zastosuj(ucz.stan); });
    ucz.zegarTimer = setInterval(function () { synchronizuj(3).then(wyslijWidok); }, 30000);
    ucz.dryf = setInterval(korygujDryf, 500);
    // widok przychodzi zdarzeniem 'view' (init); odpytywanie tylko na wypadek, gdyby strona go nie wysyłała
    ucz.widokTimer = setInterval(function () { var w = JSON.stringify(widokTeraz()); if (w !== ucz.ostWidok) wyslijWidok(); }, zdarzenieWidoku ? 15000 : 2000);
    ucz.str = strumien("/api/sesja/" + ucz.kod + "/zdarzenia", { "X-Uczestnik": ucz.id },
      function (nazwa, d) {
        if (nazwa === "hello") { ucz.host = d.host; rysujPasek(); }
        else if (nazwa === "state") { ucz.stan = d; if (zegar.ok) zastosuj(d); rysujPasek(); }
        else if (nazwa === "end") sesjaUtracona();
      },
      function (ok) { if (ucz) { ucz.polaczony = ok; rysujPasek(); } },
      function () {                       // nieznany uczestnik (np. restart serwera) → dołącz ponownie
        if (!ucz) return;
        var k = ucz.kod, i = ucz.imie;
        zakonczUcz(false);
        dolacz(k, i).catch(function () { komunikat("Sesja " + k + " już nie istnieje."); });
      });
  }
  function widokTeraz() {
    var v = {};
    try { if (typeof S.view === "function") v = S.view() || {}; } catch (e) {}
    return { view: String(v.mode || v.view || ""), voice: String(v.voice || "") };
  }
  function wyslijWidok() {
    if (!ucz) return;
    var w = widokTeraz(); ucz.ostWidok = JSON.stringify(w);
    post("/api/sesja/" + ucz.kod + "/widok", { view: w.view, voice: w.voice, latency: opoznienie() }, { "X-Uczestnik": ucz.id }).catch(function () {});
  }
  function zastosuj(st) {
    if (!ucz) return;
    if (st.path && st.path !== location.pathname && SCIEZKA.test(st.path)) {
      location.href = st.path + "#s=" + ucz.kod;      // inny śpiewnik (kolekcja) — sesja wznowi się po przeładowaniu
      return;
    }
    if (!st.nr) { anulujStart(); S.pause(); return; }
    var s = S.state() || {};
    if (S.currentSong() !== st.nr) S.openSong(st.nr);
    if ((s.transpose || 0) !== st.transpose) S.setTranspose(st.transpose);
    if (st.tempo && Math.abs((s.tempo || 0) - st.tempo) > 0.01) S.setTempo(st.tempo);
    if (st.state === "playing") {
      grajOd(st);
    } else {
      anulujStart();
      if (st.state === "stopped") S.stop();
      else { S.pause(); if (st.verse && st.verse !== (S.state() || {}).verse) S.setVerse(st.verse); S.seek(st.t); }
    }
  }
  function korygujDryf() {
    var st = ucz && ucz.stan;
    rysujPasek();
    if (!st || st.state !== "playing" || startTimer || !zegar.ok) return;
    var s = S.state() || {};
    if (!s.playing || s.nr !== st.nr) return;
    var mpu = msNaJedn(st.nr, st.tempo);
    if (!mpu) return;
    var oczek = st.t + (teraz() - st.at) / mpu;
    if (Math.abs((s.t || 0) - oczek) * mpu > 60) S.seek(oczek);
  }
  function zakonczUcz(wyslij) {
    if (!ucz) return;
    var u = ucz; ucz = null;
    anulujStart();
    if (u.str) u.str.stop();
    clearInterval(u.zegarTimer); clearInterval(u.dryf); clearInterval(u.widokTimer);
    if (wyslij) post("/api/sesja/" + u.kod + "/opusc", {}, { "X-Uczestnik": u.id }).catch(function () {});
    zapisz(SS_SESJA, null);
    S.setRemote(false);
    document.body.classList.remove("sj-uczestnik");
    document.documentElement.style.removeProperty("--sj-pasek");
    if (pasek) { pasek.remove(); pasek = null; }
  }
  function budujPasek() {
    pasek = el("div", "sj-pasek-ucz"); pasek.setAttribute("role", "status");
    var r1 = el("div", "sj-wiersz");
    U.kropka = el("span", "sj-kropka");
    U.status = el("span", "sj-pu-status");
    r1.appendChild(U.kropka); r1.appendChild(U.status);
    pasek.appendChild(r1);
    U.tytul = el("div", "sj-pu-tytul");
    pasek.appendChild(U.tytul);
    var r3 = el("div", "sj-wiersz");
    U.info = el("span", "sj-pu-info"); r3.appendChild(U.info); r3.appendChild(el("span", "sj-flex"));
    U.wroc = btn("sj-pu-btn", "Wróć do utworu", function () { if (ucz && ucz.stan) { S.openSong(ucz.stan.nr); zastosuj(ucz.stan); } });
    r3.appendChild(U.wroc);
    r3.appendChild(btn("sj-pu-btn", "Opuść", function () { zakonczUcz(true); }, "Opuść sesję"));
    pasek.appendChild(r3);
    var lock = el("div", "sj-pu-lock");
    lock.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
    lock.appendChild(document.createTextNode(" Utwór, start i tempo wybiera prowadzący"));
    pasek.appendChild(lock);
    document.body.appendChild(pasek);
    rysujPasek();
  }
  function rysujPasek() {
    if (!ucz || !pasek) return;
    var st = ucz.stan, ok = ucz.polaczony && zegar.ok;
    U.kropka.className = "sj-kropka" + (ok ? " on" : "");
    U.status.textContent = "Sesja " + ucz.kod + " · prowadzi " + (ucz.host || "…") + " · " + (ok ? "zsynchronizowano" : "łączenie…");
    var p = st && st.nr ? piesn(st.nr) : null;
    U.tytul.textContent = p ? p.title : "Czekamy, aż prowadzący wybierze utwór";
    var info = "";
    if (st && st.nr) {
      var s = S.state() || {}, t = s.nr === st.nr ? (s.t || 0) : st.t, poz = pozycja(st.nr, t, st.verse);
      if (poz) info = "zwrotka " + poz.zwrotka + " z " + poz.zwrotki + (poz.wers ? " · wers " : " · takt ") + poz.takt + " z " + poz.takty + " · ";
      info += startTimer ? "zaraz start" : st.state === "playing" ? "gra teraz" : st.state === "paused" ? "pauza" : "zatrzymane";
    }
    U.info.textContent = info;
    U.wroc.hidden = !(st && st.nr && S.currentSong() !== st.nr);
    document.documentElement.style.setProperty("--sj-pasek", pasek.offsetHeight + "px");
  }

  // ======================================================================================
  // START: przycisk „Razem”, arkusz „poprowadź / dołącz”
  // ======================================================================================
  var arkusz = null;
  function otworzArkusz(kod) {
    if (host) { pokazPanel(); return; }
    if (ucz) return;
    if (arkusz) arkusz.remove();
    arkusz = el("div", "sj-wybor"); arkusz.setAttribute("role", "dialog"); arkusz.setAttribute("aria-label", "Wspólne granie");
    var box = el("div", "sj-wybor-w sj-arkusz");
    var top = el("div", "sj-wiersz sj-miedzy");
    top.appendChild(el("h2", "", "Wspólne granie"));
    top.appendChild(btn("sj-ib", "Zamknij", function () { arkusz.remove(); arkusz = null; }));
    box.appendChild(top);
    box.appendChild(el("p", "sj-szary", "Jedna osoba prowadzi: wybiera utwór i tempo, startuje i zatrzymuje. Reszta dołącza kodem — każdy sam wybiera, czy widzi tekst, chwyty czy nuty."));

    var imie = el("input", "sj-input"); imie.placeholder = "Twoje imię"; imie.maxLength = 40; imie.autocomplete = "nickname";
    imie.value = ls(LS_IMIE) || ""; imie.id = "sj-imie";
    var li = el("label", "sj-etykieta", "Imię (widzi je prowadzący)"); li.htmlFor = "sj-imie";
    box.appendChild(li); box.appendChild(imie);

    var dk = el("div", "sj-sekcja");
    var lk = el("label", "sj-etykieta", "Kod sesji"); lk.htmlFor = "sj-kod";
    var kin = el("input", "sj-input sj-input-kod"); kin.id = "sj-kod"; kin.inputMode = "numeric"; kin.maxLength = 4; kin.placeholder = "0000"; kin.autocomplete = "off";
    if (kod) kin.value = kod;
    var bd = btn("sj-glowny", "Dołącz", function () {
      var k = kin.value.replace(/\D/g, ""), n = imie.value.trim();
      if (k.length !== 4) { blad.textContent = "Kod ma 4 cyfry."; kin.focus(); return; }
      if (!n) { blad.textContent = "Wpisz imię."; imie.focus(); return; }
      ls(LS_IMIE, n); dzwiek(); bd.disabled = true; blad.textContent = "";
      dolacz(k, n).then(function () { arkusz.remove(); arkusz = null; }, function (e) {
        bd.disabled = false;
        blad.textContent = e.status === 404 ? "Nie ma sesji o tym kodzie." : e.status === 409 ? "Sesja jest pełna." : "Nie udało się połączyć z serwerem.";
      });
    });
    dk.appendChild(lk); dk.appendChild(kin); dk.appendChild(bd);
    box.appendChild(dk);
    var blad = el("div", "sj-blad"); blad.setAttribute("role", "alert");
    box.appendChild(blad);

    if (!kod) {
      var hk = el("div", "sj-sekcja");
      hk.appendChild(el("div", "sj-etykieta", "Albo poprowadź"));
      var bh = btn("sj-ib sj-szeroki", "Zacznij nową sesję", function () {
        var n = imie.value.trim(); if (n) ls(LS_IMIE, n);
        dzwiek(); bh.disabled = true; blad.textContent = "";
        zacznijHost(n).then(function () { arkusz.remove(); arkusz = null; }, function (e) {
          bh.disabled = false;
          blad.textContent = e.status === 503 ? "Serwer jest zajęty, spróbuj za chwilę." : "Nie udało się połączyć z serwerem.";
        });
      });
      hk.appendChild(bh);
      box.appendChild(hk);
    }
    arkusz.appendChild(box);
    arkusz.addEventListener("click", function (e) { if (e.target === arkusz) { arkusz.remove(); arkusz = null; } });
    document.body.appendChild(arkusz);
    (kod && imie.value ? bd : kod ? imie : kin).focus();
  }

  var tost = null;
  function komunikat(t) {
    if (tost) tost.remove();
    tost = el("div", "sj-tost", t); tost.setAttribute("role", "status");
    document.body.appendChild(tost);
    setTimeout(function () { if (tost) { tost.remove(); tost = null; } }, 5000);
  }

  function wstawPrzyciski() {
    function przycisk() {
      var b = btn("sj-razem", "Razem", function () { otworzArkusz(null); }, "Wspólne granie");
      b.title = "Wspólne granie: prowadź albo dołącz kodem";
      return b;
    }
    var gdzie = 0;
    var a = document.getElementById("openChords");
    if (a && a.parentNode) { a.parentNode.insertBefore(przycisk(), a); gdzie++; }
    var t = document.querySelector("#songview .songtools");
    if (t) { var b = przycisk(); b.classList.add("sj-razem-song"); t.insertBefore(b, t.firstChild); gdzie++; }
    if (!gdzie) { var c = przycisk(); c.classList.add("sj-razem-plywa"); document.body.appendChild(c); }
  }

  function init() {
    S = window.Spiewnik;
    if (!S || typeof S.state !== "function") return false;
    wstawPrzyciski();
    if (typeof S.on === "function") {
      S.on("state", function () { if (host) { naZmianeHost(); ustawPill(); } else if (ucz) rysujPasek(); });
      S.on("view", function () { ustawWyciszenie(); ustawPill(); if (ucz) wyslijWidok(); });
      window.addEventListener("resize", ustawPill);
      zdarzenieWidoku = typeof S.view === "function";
    }
    window.addEventListener("hashchange", czytajHash);

    var z = wczytaj(SS_SESJA), hm = /(?:^#|&)s=(\d{4})\b/.exec(location.hash);
    if (z && z.rola === "host") {
      host = { kod: z.kod, token: z.token, imie: z.imie, ostatni: null, uczestnicy: [], kolejka: [], historia: [], polaczony: false };
      uruchomHost(); schowajPanel();
    } else if (z && z.rola === "ucz" && (!hm || hm[1] === z.kod)) {
      ucz = { kod: z.kod, id: z.id, imie: z.imie, host: z.host, stan: null, polaczony: false };
      uruchomUcz();
    }
    czytajHash();
    return true;
  }
  function czytajHash() {
    var hm = /(?:^#|&)s=(\d{4})\b/.exec(location.hash);
    if (!hm) return;
    history.replaceState(null, "", location.pathname + location.search);
    if (ucz && ucz.kod === hm[1]) return;
    if (ucz) zakonczUcz(true);
    otworzArkusz(hm[1]);
  }

  // app.js ładuje się przed nami; gdyby API pojawiło się później — spróbuj jeszcze przez chwilę
  if (!init()) {
    var proby = 0, iv = setInterval(function () { if (init() || ++proby > 50) clearInterval(iv); }, 100);
  }
})();
