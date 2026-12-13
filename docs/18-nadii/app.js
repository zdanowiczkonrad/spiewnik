/* Śpiewnik — logika strony (vanilla JS). Dane: window.SONGS (z site.py). */
(function () {
  "use strict";
  var SONGS = window.SONGS || [];
  var byNr = {};
  SONGS.forEach(function (s) { byNr[s.nr] = s; });

  // wyszukiwanie nieczułe na wielkość liter i polskie znaki (ł→l, NFD bez znaków diakr.)
  function fold(s) {
    return (s || "").replace(/ł/g, "l").replace(/Ł/g, "L")
      .normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  }

  var $ = function (sel) { return document.querySelector(sel); };
  var list = $("#list"), q = $("#q"), filtersEl = $("#filters");
  var songview = $("#songview"), songEl = $("#song");
  var activeCat = "";

  // ---- filtry kategorii ----
  var cats = [];
  SONGS.forEach(function (s) { if (s.section && cats.indexOf(s.section) < 0) cats.push(s.section); });
  function makeChip(label, val) {
    var b = document.createElement("button");
    b.className = "chip"; b.textContent = label;
    b.setAttribute("aria-pressed", val === activeCat ? "true" : "false");
    b.addEventListener("click", function () { activeCat = val; renderFilters(); render(); });
    return b;
  }
  function renderFilters() {
    filtersEl.innerHTML = "";
    filtersEl.appendChild(makeChip("Wszystkie", ""));
    cats.forEach(function (c) { filtersEl.appendChild(makeChip(c, c)); });
  }

  // ---- lista ----
  function render() {
    var query = fold(q.value.trim());
    var isNum = /^\d+$/.test(q.value.trim());
    var n = isNum ? parseInt(q.value.trim(), 10) : null;
    list.innerHTML = "";
    var shown = 0;
    SONGS.forEach(function (s) {
      if (activeCat && s.section !== activeCat) return;
      var match = !query
        || s.q.indexOf(query) >= 0
        || (isNum && s.nr === n)
        || (isNum && String(s.nr).indexOf(q.value.trim()) === 0);
      if (!match) return;
      shown++;
      var b = document.createElement("button");
      b.className = "item";
      b.innerHTML = '<span class="num">' + s.nr + '</span>'
        + '<span class="t">' + escapeHtml(s.title)
        + (s.section ? '<span class="s">' + escapeHtml(s.section) + '</span>' : '') + '</span>';
      b.addEventListener("click", function () { location.hash = "#" + s.nr; });
      list.appendChild(b);
    });
    if (!shown) { var e = document.createElement("div"); e.className = "empty"; e.textContent = "Brak wyników"; list.appendChild(e); }
  }

  function escapeHtml(t) {
    return t.replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  // ---- widok pieśni ----
  function openSong(nr) {
    var s = byNr[nr];
    if (!s) { closeSong(); return; }
    if (nr !== curNr) exitFS(true);          // pełny ekran kończy się przy zmianie pieśni
    songEl.innerHTML =
      '<span class="num">' + s.nr + '</span>'
      + '<h2>' + escapeHtml(s.title) + '</h2>'
      + '<div class="meta">' + [s.section, s.keyfmt ? "tonacja " + escapeHtml(s.keyfmt) : ""]
          .filter(Boolean).map(function (x) { return x.toUpperCase(); }).join("  ·  ") + '</div>'
      + '<div class="songgrid"><div class="body" id="body">' + s.html + '</div>'
      + '<div class="nuty" id="nuty" hidden></div>'
      + '<aside class="cdpanel" id="cdpanel" aria-label="Diagramy chwytów"></aside></div>';
    var changed = curNr !== nr;
    curNr = nr; curKeyfmt = s.keyfmt || "";
    musicOpen(s, changed);                   // nuty, odtwarzacz (przed applyMode — zakładka decyduje o transpozycji)
    applyMode();
    applyNotation(songEl);
    songview.hidden = false;
    document.body.style.overflow = "hidden";
    songview.scrollTop = 0;
    layoutPanel();                           // pomiar diagramów dopiero gdy widok jest widoczny
    musicShown();
    if (changed) emit();
    emitView();
  }
  function closeSong() {
    var was = !songview.hidden;
    exitFS(true);
    songview.hidden = true;
    document.body.style.overflow = "";
    if (was) { pausePlay(); hidePop(); emit(); }
  }

  function route() {
    var h = location.hash.replace(/^#/, "");
    if (/^\d+$/.test(h)) {
      var nr = parseInt(h, 10);
      if (nr === curNr && !songview.hidden) return;   // już otwarta (np. przez Spiewnik.openSong)
      openSong(nr);
    } else closeSong();
  }

  // ---- sterowanie widokiem pieśni ----
  $("#back").addEventListener("click", function () { history.back(); });
  // tryby chwytów (klik = następny): 0 sam tekst (bezszeryfowy) · 1 chwyty (monospace)
  // · 2 chwyty + diagramy „trudnych" akordów po prawej · 3 chwyty + diagramy wszystkich
  var MODES = [
    { label: "Aa tekst",     title: "Sam tekst — kliknij: pokaż chwyty" },
    { label: "♪ chwyty",     title: "Chwyty nad tekstem — kliknij: dodaj diagramy nietypowych akordów" },
    { label: "♪ diagramy",   title: "Diagramy akordów nietypowych (7, 9, sus, przewroty…) — kliknij: wszystkie" },
    { label: "♪ wszystkie",  title: "Diagramy wszystkich akordów — kliknij: sam tekst" }
  ];
  function chordMode() {
    var m = localStorage.getItem("chordMode");
    if (m === null) m = localStorage.getItem("lyricsOnly") === "0" ? 1 : 0;   // migracja starego przełącznika
    m = parseInt(m, 10); return (m >= 0 && m < 4) ? m : 0;
  }
  function applyMode() {
    var m = chordMode(), body = $("#body"), b = $("#toggleChords");
    if (body) {
      body.classList.toggle("lyrics-only", m === 0);
      body.parentNode.classList.toggle("with-cd", m >= 2);
    }
    b.textContent = MODES[m].label; b.title = MODES[m].title;
    b.setAttribute("aria-pressed", m ? "true" : "false");
    $("#trgroup").hidden = (m === 0 && !nutyTab());     // w nutach transpozycja zmienia też nuty
    renderPanel();
    if (nutyTab()) renderScore();
  }
  $("#toggleChords").addEventListener("click", function () {
    localStorage.setItem("chordMode", (chordMode() + 1) % 4);
    applyMode();
    emitView();
  });
  function setSize(px) {
    px = Math.max(12, Math.min(28, px));
    document.documentElement.style.setProperty("--song-size", px + "px");
    localStorage.setItem("songSize", px);
    if (typeof layoutPanel === "function" && $("#cdpanel")) layoutPanel();   // diagramy rosną z czcionką
  }
  // A−/A+: w zakładce Nuty zmienia wielkość nut, w tekście — czcionkę
  $("#fontPlus").addEventListener("click", function () { if (nutyTab()) setNoteSize(noteSize() + 1); else setSize(curSize() + 1); });
  $("#fontMinus").addEventListener("click", function () { if (nutyTab()) setNoteSize(noteSize() - 1); else setSize(curSize() - 1); });
  function curSize() { return parseInt(localStorage.getItem("songSize") || "16", 10); }

  // ===== akordy: notacja PL↔US + diagramy (SVG) =====
  var CHORDS = window.CHORDS || {};
  var OPEN = [4, 9, 2, 7, 11, 4];                       // pc pustych strun E A D G B e
  var PL2US = { C:"C", Cis:"C#", Ces:"Cb", D:"D", Dis:"D#", Des:"Db", E:"E", Es:"Eb", Eis:"E#",
    F:"F", Fis:"F#", Fes:"Fb", G:"G", Gis:"G#", Ges:"Gb", A:"A", Ais:"A#", As:"Ab", H:"B", His:"B#", B:"Bb" };

  function chordToUS(tok) {
    var m = tok.match(/^([A-Ha-h])(is|es|s(?!us))?(.*)$/);
    if (!m) return tok;
    var L = m[1], acc = m[2] || "", rest = m[3], minor = (L === L.toLowerCase()), U = L.toUpperCase(), root;
    if (acc === "is") root = U + "is";
    else if (acc === "es" || acc === "s") root = ({ E:"Es", A:"As", H:"B" })[U] || (U + "es");
    else root = U;
    var us = PL2US[root] || root;
    return minor ? us + "m" + rest : us + rest;
  }
  function tokenToUS(tok) {                              // całe „pole" chwytu: bas po /, sekwencje -, nawiasy
    if (/^[|/()\[\]:]+$/.test(tok) || /^\/?x\d+$/i.test(tok) || /^\/?bis$/i.test(tok)) return tok;
    var m = tok.match(/^([(\[]*)(.*?)([)\].,;]*)$/), pre = m[1], core = m[2], post = m[3];
    core = core.split(/([/\-])/).map(function (p) { return (p === "/" || p === "-") ? p : chordToUS(p); }).join("");
    return pre + core + post;
  }
  function notationUS() { return localStorage.getItem("notation") === "us"; }

  // ---- transpozycja (półtony) — tylko widok; baza i PDF bez zmian ----
  var BASEPC = { C:0, D:2, E:4, F:5, G:7, A:9, H:11, B:10 };
  var SP_MAJ = ["C","Cis","D","Es","E","F","Fis","G","As","A","B","H"];
  var SP_MIN = ["c","cis","d","dis","e","f","fis","g","gis","a","b","h"];
  function parsePL(tok) {                               // „cis7" → {pc:1, minor:true, rest:"7"}
    var m = (tok || "").match(/^([A-Ha-h])(is|es|s(?!us))?(.*)$/);
    if (!m) return null;
    var U = m[1].toUpperCase(), acc = m[2] || "";
    var pc = BASEPC[U] + (acc === "is" ? 1 : acc ? -1 : 0);
    return { pc: (pc + 12) % 12, minor: m[1] !== U, rest: m[3] };
  }
  function transposeChord(tok, n) {
    var p = parsePL(tok); if (!p || !n) return tok;
    var pc = ((p.pc + n) % 12 + 12) % 12;
    return (p.minor ? SP_MIN : SP_MAJ)[pc] + p.rest;
  }
  function transposeToken(tok, n) {                     // bas po /, sekwencje -, nawiasy, markery bez zmian
    if (!n || /^[|/()\[\]:]+$/.test(tok) || /^\/?x\d+$/i.test(tok) || /^N\.C\.$/.test(tok)) return tok;
    var m = tok.match(/^([(\[]*)(.*?)([)\].,;]*)$/);
    return m[1] + m[2].split(/([/\-])/).map(function (p) {
      return (p === "/" || p === "-") ? p : transposeChord(p, n);
    }).join("") + m[3];
  }
  var curNr = null, curKeyfmt = "";
  function curTr() { return curNr == null ? 0 : parseInt(localStorage.getItem("tr:" + curNr) || "0", 10); }
  function setTr(n) {
    n = ((n % 12) + 12) % 12; if (n > 6) n -= 12;      // zakres −5…+6
    var was = curTr();
    if (n) localStorage.setItem("tr:" + curNr, n); else localStorage.removeItem("tr:" + curNr);
    applyNotation(songEl);
    if (n !== was) { renderScore(); emit(); }
  }
  function showKey(tr) {                                // „tonacja C-dur" → po transpozycji
    var meta = songEl.querySelector(".meta"); if (!meta || !curKeyfmt) return;
    if (meta.dataset.orig === undefined) meta.dataset.orig = meta.textContent;
    var us = notationUS();
    var k = curKeyfmt.replace(/([A-Ha-h](?:is|es|s)?)(?=-(dur|moll))/g, function (r) {
      var t = transposeChord(r, tr); return us ? chordToUS(t).replace(/m$/, "") : t;
    });
    meta.textContent = meta.dataset.orig.replace(curKeyfmt.toUpperCase(), k.toUpperCase());
  }
  $("#trUp").addEventListener("click", function () { if (!remote) setTr(curTr() + 1); });
  $("#trDown").addEventListener("click", function () { if (!remote) setTr(curTr() - 1); });
  $("#trVal").addEventListener("click", function () { if (!remote) setTr(0); });

  function applyNotation(root) {
    var us = notationUS(), tr = (root === songEl) ? curTr() : 0;
    (root || document).querySelectorAll(".ch").forEach(function (el) {
      if (el.dataset.pl === undefined) el.dataset.pl = el.textContent;
      var t = transposeToken(el.dataset.pl, tr);
      el.dataset.cur = t;
      el.textContent = us ? tokenToUS(t) : t;
    });
    if (root === songEl) {
      var tv = $("#trVal");
      tv.textContent = tr > 0 ? "+" + tr : String(tr);
      tv.dataset.on = tr ? "1" : "0";
      showKey(tr);
      renderPanel();
      musicStatus();                                    // nazwa tonacji w pasku nut (H↔B, transpozycja)
    }
    document.querySelectorAll("#toggleNotation,#toggleNotationCd").forEach(function (b) {
      b.setAttribute("aria-pressed", us ? "true" : "false");
      b.textContent = us ? "B→H" : "H→B";
    });
  }

  function chordSVG(frets) {
    var W = 68, H = 82, padX = 11, padTop = 19, gw = W - 2 * padX, sp = gw / 5;
    var fr = frets.filter(function (f) { return typeof f === "number" && f > 0; });
    var top = 1, rows = 4;
    if (fr.length) { var lo = Math.min.apply(null, fr), hi = Math.max.apply(null, fr); if (hi > 4) { top = lo; rows = Math.max(4, hi - lo + 1); } }
    var rh = (H - padTop - 6) / rows, s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="cd">';
    for (var i = 0; i < 6; i++) { var x = padX + i * sp; s += '<line x1="' + x + '" y1="' + padTop + '" x2="' + x + '" y2="' + (padTop + rh * rows) + '"/>'; }
    for (var r = 0; r <= rows; r++) { var y = padTop + rh * r; s += '<line x1="' + padX + '" y1="' + y + '" x2="' + (padX + gw) + '" y2="' + y + '"' + (r === 0 && top === 1 ? ' stroke-width="3"' : '') + '/>'; }
    if (top > 1) s += '<text x="' + (padX - 4) + '" y="' + (padTop + rh * 0.7) + '" class="cdfr" text-anchor="end">' + top + '</text>';   // nr progu po lewej — nie nachodzi na struny
    frets.forEach(function (f, i) {
      var x = padX + i * sp;
      if (f === "x") s += '<text x="' + x + '" y="' + (padTop - 3) + '" class="cdx">×</text>';
      else if (f === 0) s += '<circle cx="' + x + '" cy="' + (padTop - 7) + '" r="2.6" class="cdo"/>';
      else { var cy = padTop + rh * ((f - top + 1) - 0.5); s += '<circle cx="' + x + '" cy="' + cy + '" r="' + (sp * 0.34).toFixed(1) + '" class="cddot"/>'; }
    });
    return s + "</svg>";
  }

  var chordsview = $("#chordsview"), chordsEl = $("#chordsbody");
  function renderChords() {
    var us = notationUS(), h = '<h2>Indeks akordów</h2>'
      + '<p class="cdnote">Otwartostrunowe / sus wojsingi pogrupowane parami równoległymi dur/moll. Struny E–A–D–G–B–e.</p>';
    Object.keys(CHORDS).forEach(function (key) {
      h += '<h3 class="cdgrp">' + escapeHtml(key) + '</h3><div class="cdrow">';
      CHORDS[key].forEach(function (v) {
        var nm = us ? tokenToUS(v.name) : v.name;
        h += '<figure class="cdcell">' + chordSVG(v.frets)
          + '<figcaption>' + escapeHtml(nm) + (v.role ? '<span class="cdrole">' + escapeHtml(v.role) + '</span>' : "") + '</figcaption></figure>';
      });
      h += "</div>";
    });
    chordsEl.innerHTML = h;
  }
  function openChords() { renderChords(); chordsview.hidden = false; document.body.style.overflow = "hidden"; chordsview.scrollTop = 0; }
  function closeChords() { chordsview.hidden = true; document.body.style.overflow = ""; }
  $("#openChords").addEventListener("click", openChords);
  $("#chordsBack").addEventListener("click", closeChords);
  function toggleNotation() {
    localStorage.setItem("notation", notationUS() ? "pl" : "us");
    applyNotation(document);
    if (!songview.hidden) applyNotation(songEl);
    if (!chordsview.hidden) renderChords();
  }
  $("#toggleNotation").addEventListener("click", toggleNotation);
  $("#toggleNotationCd").addEventListener("click", toggleNotation);

  // -- hover/tap: diagram pojedynczego akordu nad chwytem w pieśni --
  var SHAPES = window.CHORD_SHAPES || {}, SHAPEIDX = {};
  function shapeKey(name) {                             // klucz niezależny od pisowni: Gis7 = As7, D/fis = D/Fis
    var parts = name.split("/"), p = parsePL(parts[0]);
    if (!p) return name;
    var k = p.pc + "|" + (p.minor ? "m" : "") + "|" + p.rest;
    if (parts[1]) { var b = parsePL(parts[1]); if (!b || b.rest) return name; k += "/" + b.pc; }
    return k;
  }
  Object.keys(SHAPES).forEach(function (k) { var sk = shapeKey(k); if (!SHAPEIDX[sk]) SHAPEIDX[sk] = SHAPES[k]; });
  function findShapes(name) {                           // Gis7 = As7, Disdim7 = Esdim7 …
    var v = SHAPES[name] || SHAPEIDX[shapeKey(name)];
    if ((!v || !v.length) && name.indexOf("/") > 0) return findShapes(name.split("/")[0]);   // bez kształtu z basem → sam akord
    if (!v || !v.length) return null;
    return Array.isArray(v[0]) ? v : [v];              // stary format: jeden kształt
  }
  function chordKey(pl) {                               // token chwytu → pierwszy akord (bez nawiasów i sekwencji, z basem)
    var t = (pl || "").replace(/[()\[\]]/g, "").split("-")[0];
    return t.replace(/^\/+/, "").replace(/[.,;]+$/, "");
  }
  function isBasic(name) {                              // podstawowy = czysty dur/moll bez basu (C, a, Fis, h)
    var p = parsePL(name); return !!p && p.rest === "" && name.indexOf("/") < 0;
  }
  function renderPanel() {
    var panel = $("#cdpanel"); if (!panel) return;
    var m = chordMode(); if (m < 2) { panel.innerHTML = ""; return; }
    var us = notationUS(), seen = {}, h = "";
    songEl.querySelectorAll(".body .ch").forEach(function (el) {
      var t = (el.dataset.cur || el.textContent).replace(/[()\[\]]/g, "");
      t.split("-").forEach(function (c) {
        c = c.replace(/^\/+/, "").replace(/[.,;]+$/, "");
        if (!c || !parsePL(c)) return;                  // markery: |, /x2, N.C.
        if (m === 2 && isBasic(c)) return;
        var k = shapeKey(c); if (seen[k]) return; seen[k] = 1;
        var sh = findShapes(c); if (!sh) return;
        h += '<figure class="cdcell"><figcaption>' + escapeHtml(us ? tokenToUS(c) : c) + '</figcaption>' + chordSVG(sh[0]) + '</figure>';
      });
    });
    panel.innerHTML = h || '<p class="cdnone">brak nietypowych akordów</p>';
    layoutPanel();
  }
  // desktop: diagramy wypełniają wysokość okna, nadmiar → kolejne kolumny (max 4); telefon: 1 kolumna z przewijaniem
  function layoutPanel() {
    var panel = $("#cdpanel"); if (!panel) return;
    var cells = panel.querySelectorAll(".cdcell"), song = $("#song");
    panel.style.gridTemplateRows = ""; panel.style.gridAutoFlow = ""; panel.style.gridTemplateColumns = "";
    song.style.removeProperty("--cdw");
    if (!cells.length || chordMode() < 2 || innerWidth < 600) return;
    var gapY = 6, gapX = 10, cellH = cells[0].offsetHeight, cellW = cells[0].offsetWidth;
    var avail = innerHeight - 76;
    var rows = Math.max(1, Math.floor((avail + gapY) / (cellH + gapY)));
    var maxCols = Math.max(1, Math.min(4, Math.floor((innerWidth - 480) / (cellW + gapX))));
    var cols = Math.min(maxCols, Math.ceil(cells.length / rows));
    rows = Math.ceil(cells.length / cols);              // wyrównaj kolumny; przy braku miejsca panel się przewija
    panel.style.gridAutoFlow = "column";
    panel.style.gridTemplateRows = "repeat(" + rows + ", auto)";
    panel.style.gridTemplateColumns = "none";
    song.style.setProperty("--cdw", (cols * (cellW + gapX) + 24) + "px");
  }
  var _lt; window.addEventListener("resize", function () { clearTimeout(_lt); _lt = setTimeout(layoutPanel, 120); });
  var pop = document.createElement("div"); pop.className = "chordpop"; pop.hidden = true;
  document.body.appendChild(pop);
  function showPop(el) {
    var pl = el.dataset.cur !== undefined ? el.dataset.cur : (el.dataset.pl !== undefined ? el.dataset.pl : el.textContent);
    var shapes = findShapes(chordKey(pl));
    if (!shapes) { hidePop(); return; }
    pop.innerHTML = '<div class="chordpop-name">' + escapeHtml(el.textContent) + '</div>'
      + '<div class="chordpop-row">' + shapes.map(chordSVG).join("") + '</div>';
    pop.hidden = false; pop._for = el;
    var r = el.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    pop.style.left = Math.min(innerWidth - pw - 6, Math.max(6, r.left + r.width / 2 - pw / 2)) + "px";
    var y = r.top - ph - 8; pop.style.top = (y < 6 ? r.bottom + 8 : y) + "px";
  }
  function hidePop() { pop.hidden = true; pop._for = null; }
  songEl.addEventListener("mouseover", function (e) { var el = e.target.closest(".ch"); if (el) showPop(el); });
  songEl.addEventListener("mouseout", function (e) { if (e.target.closest(".ch")) hidePop(); });
  songEl.addEventListener("click", function (e) {        // tap (mobile): przełącz
    var el = e.target.closest(".ch"); if (!el) return;
    if (pop.hidden || pop._for !== el) showPop(el); else hidePop();
    e.stopPropagation();
  });
  document.addEventListener("click", hidePop);
  songview.addEventListener("scroll", hidePop, true);

  // ===== nuty, odtwarzacz i przewijanie (rysowanie nut w nuty.js) =====
  // Pieśń z modelem `music`: dźwięk, zakładka Nuty, czas w jednostkach nut. Pieśń bez nut: ten sam odtwarzacz
  // bez dźwięku — autoprzewijanie po liniach tekstu, czas w sylabach (jednostka = sylaba, tempo = sylaby/min).
  var NUTY = window.Nuty;
  var NS = [6, 7, 8, 9, 10, 11, 12];                    // wielkość nut (odstęp linii w px), A−/A+ w zakładce Nuty
  var songbar = songview.querySelector(".songbar");
  var M = null, TX = null, VLEN = 0, TOTAL = 0, FLAT = [], LINES = [], SYS = [], remote = false, listeners = [];
  var P = { playing: false, t0: 0, at: 0, tempo: 0, tab: "tekst", voice: "", lastVerse: -1, cursor: "", follow: "", manual: 0 };
  var TEMPO_TEKST = 90;                                 // bez Tempo w metadanych: ~1 sylaba na ćwierćnutę przy ♩ = 90

  var sub = document.createElement("div");
  sub.className = "songsub"; sub.hidden = true;
  sub.innerHTML = '<div class="segs" role="tablist" aria-label="Widok pieśni">'
    + '<button class="seg" role="tab" data-tab="tekst">Tekst i chwyty</button>'
    + '<button class="seg" role="tab" data-tab="nuty">Nuty</button></div>'
    + '<div class="vchips" id="vchips" aria-label="Głos"></div>'
    + '<div class="pstat"><span id="pKey"></span><span id="pBar"></span></div>';
  songview.insertBefore(sub, songEl);
  var IC = {
    play: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/></svg>',
    pause: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" fill="currentColor"/></svg>',
    reset: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>',
    snd: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/></svg>',
    fs: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    mute: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9l5 6M21 9l-5 6"/></svg>'
  };
  var player = document.createElement("div");
  player.className = "player"; player.hidden = true;
  player.innerHTML = '<div class="pinner">'
    + '<div class="pprog"><div class="pprogf" id="pProg"></div></div>'
    + '<div class="prow">'
    + '<div class="ptempo"><span class="tgrp"><button id="pSlower" class="iconbtn" aria-label="Wolniej">−</button>'
    + '<button id="pTempo" class="iconbtn tval" title="Tempo domyślne utworu"></button>'
    + '<button id="pFaster" class="iconbtn" aria-label="Szybciej">+</button></span><span class="tnote" id="pTnote"></span></div>'
    + '<button id="pPlay" class="pplay" aria-label="Odtwarzaj"></button>'
    + '<button id="pReset" class="iconbtn" aria-label="Od początku" title="Od początku">' + IC.reset + '</button>'
    + '<button id="pMute" class="iconbtn"></button>'
    + '<button id="pFs" class="iconbtn" aria-label="Pełny ekran" title="Pełny ekran">' + IC.fs + '</button>'
    + '</div>'
    + '<button id="pOthers" class="iconbtn pothers"></button>'
    + '</div>';
  songview.appendChild(player);
  // pełny ekran: pływające przyciski w rogu (odtwórz/pauza — nie u uczestnika wspólnego grania — i wyjście)
  var fsctl = document.createElement("div");
  fsctl.className = "fsctl"; fsctl.hidden = true;
  fsctl.innerHTML = '<button id="fsPlay" class="fsb" aria-label="Odtwarzaj"></button>'
    + '<button id="fsExit" class="fsb" aria-label="Zamknij pełny ekran" title="Zamknij pełny ekran">' + IC.close + '</button>';
  songview.appendChild(fsctl);

  function nutyTab() { return !!M && P.tab === "nuty"; }
  function on() { return !!M || !!TX; }                 // odtwarzacz dostępny (nuty albo tekst z sylabami)
  function defTempo() { var s = byNr[curNr]; return M ? (M.tempo || 60) : ((s && s.tempo) || TEMPO_TEKST); }
  function nVerses() { return M ? (M.verses || 1) : LINES.length; }
  function noteSize() { var i = parseInt(localStorage.getItem("noteSize") || "2", 10); return (i >= 0 && i < NS.length) ? i : 2; }
  function setNoteSize(i) { localStorage.setItem("noteSize", Math.max(0, Math.min(NS.length - 1, i))); renderScore(); }
  function others() { return localStorage.getItem("othersVoices") === "off" ? "off" : "quiet"; }
  function muted() { return localStorage.getItem("muted") === "1"; }

  // długość zwrotki = koniec ostatniej nuty; zdarzenia dźwiękowe całości (łuki łączą nuty)
  function prepare(m) {
    VLEN = 0; FLAT = [];
    m.voices.forEach(function (v) { (v.notes || []).forEach(function (n) { VLEN = Math.max(VLEN, n.t + n.dur); }); });
    var nv = Math.max(1, m.verses || 1), one = [];
    m.voices.forEach(function (v, vi) {
      var open = {};                                    // midi → zdarzenie ciągnięte łukiem (akord: kilka dźwięków)
      (v.notes || []).forEach(function (n) {
        if (n.rest) { open = {}; return; }
        var ms = [n.midi].concat((n.more || []).map(function (h) { return h.midi; })), next = {};
        ms.forEach(function (mi) {
          var e = open[mi];
          if (e) e.dur += n.dur;
          else { e = { t: n.t, dur: n.dur, midi: mi, v: vi, k: ms.length }; one.push(e); }
          if (n.tie) next[mi] = e;
        });
        open = next;
      });
    });
    one.sort(function (a, b) { return a.t - b.t; });
    for (var k = 0; k < nv; k++) one.forEach(function (e) { FLAT.push({ abs: k * VLEN + e.t, dur: e.dur, midi: e.midi, v: e.v, k: e.k }); });
    TOTAL = VLEN * nv;
  }
  function buildLines() {                               // zwrotki tekstu: grupy linii między pustymi liniami
    var groups = [], cur = null, ch = null, body = $("#body");
    if (!body) return [];
    body.querySelectorAll(".ln").forEach(function (el) {
      if (el.classList.contains("blank")) { cur = null; ch = null; return; }
      if (el.classList.contains("chordline")) { ch = el; return; }
      if (!cur) { cur = []; groups.push(cur); }
      cur.push({ tx: el, ch: ch }); ch = null;
    });
    return groups;
  }
  // liczba sylab linii tekstu (jak common.sylaby: grupy samogłosek, „i" przed samogłoską nie tworzy sylaby);
  // bez etykiet sekcji („Ref.:", „2.") i markerów powtórzeń („/x2", „(bis)")
  var SAMO = "aąeęioóuyAĄEĘIOÓUY";
  function sylaby(txt) {
    var n = 0;
    txt = txt.replace(/^\s*(ref(ren)?|zwrotka|bridge|intro|outro|coda|\d+)\s*[.:)]+/i, "")
      .replace(/\(?\/?\b(bis|x\d+)\b\)?/gi, "");
    (txt.match(/\p{L}+/gu) || []).forEach(function (w) {
      for (var i = 0; i < w.length; i++) {
        if (SAMO.indexOf(w[i]) < 0) continue;
        if ((w[i] === "i" || w[i] === "I") && i + 1 < w.length && SAMO.indexOf(w[i + 1]) >= 0) continue;
        n++;
      }
    });
    return n;
  }
  // model zastępczy bez nut: każda linia trwa (sylaby + 1) jednostek — sylaba na uderzenie i oddech na końcu
  function buildText() {
    var lines = [], vstart = [], t = 0;
    LINES.forEach(function (g, v) {
      vstart.push(t);
      g.forEach(function (L, j) {
        var txt = "";
        L.tx.childNodes.forEach(function (nd) { if (nd.nodeType === 3) txt += nd.data; });   // bez chwytów (span.ch)
        var n = sylaby(txt);
        if (n) { lines.push({ v: v, j: j, a: t, b: t + n + 1 }); t += n + 1; }
      });
    });
    return lines.length ? { lines: lines, vstart: vstart, total: t } : null;
  }

  function musicOpen(s, changed) {
    if (changed) { pausePlay(); P.t0 = 0; P.manual = 0; }
    M = s.music && s.music.voices && s.music.voices.length ? s.music : null;
    LINES = buildLines();
    TX = M ? null : buildText();
    songview.classList.toggle("has-music", !!M);
    songview.classList.toggle("has-player", on());
    sub.hidden = player.hidden = !on();
    SYS = [];
    if (!on()) { P.tab = "tekst"; return; }
    if (M) prepare(M); else { VLEN = 0; FLAT = []; TOTAL = TX.total; }
    if (changed || !P.tempo) P.tempo = defTempo();
    P.tab = M && localStorage.getItem("songTab") === "nuty" ? "nuty" : "tekst";
    var ids = M ? M.voices.map(function (v) { return v.id; }) : [], want = localStorage.getItem("noteVoice");
    // model z chwytów (auto): domyślnie Bas — prośba „jako dźwięk na bas”; „Inne głosy” = akordy
    P.voice = !M ? "" : (want === "*" && ids.length > 1) || ids.indexOf(want) >= 0 ? want : (M.auto && ids.indexOf("B") >= 0 ? "B" : ids[0]);
    P.lastVerse = -1; P.cursor = ""; P.follow = "";
    var vc = $("#vchips"), h = "";
    if (ids.length > 1) {
      M.voices.forEach(function (v) { h += '<button class="chip" data-v="' + escapeHtml(v.id) + '">' + escapeHtml(v.name || v.id) + "</button>"; });
      h += '<button class="chip" data-v="*">Wszystkie</button>';
    }
    vc.innerHTML = h;
    applyTab();
  }
  function musicShown() {                               // po pokazaniu widoku: pomiary i rysunek
    if (!on()) return;
    measureBar();
    renderScore();
    cursor(true);
  }
  function measureBar() { songview.style.setProperty("--barh", songbar.offsetHeight + "px"); }
  // pasek narzędzi zmienia wysokość (np. po włączeniu chwytów pojawia się transpozycja i A± spada do 2. rzędu)
  if (window.ResizeObserver) new ResizeObserver(function () { if (on() && !songview.hidden) measureBar(); }).observe(songbar);
  // zmiana układu tekstu/nut (A±, chwyty, szerokość) przesuwa linię „ruchu" także w pauzie
  if (window.ResizeObserver) new ResizeObserver(function () { if (on() && !songview.hidden) cursor(true); }).observe(songEl);

  function applyTab() {
    var nuty = nutyTab(), body = $("#body"), nb = $("#nuty");
    sub.querySelectorAll(".seg").forEach(function (b) {
      var on = b.dataset.tab === P.tab;
      b.classList.toggle("sel", on); b.setAttribute("aria-selected", on ? "true" : "false");
    });
    $("#vchips").hidden = !nuty || !$("#vchips").firstChild;
    sub.querySelector(".segs").hidden = !M;              // bez nut: tylko status (zwrotka, wers)
    if (body) body.hidden = nuty;
    if (nb) nb.hidden = !nuty;
    sub.querySelectorAll(".chip").forEach(function (c) { c.setAttribute("aria-pressed", c.dataset.v === P.voice ? "true" : "false"); });
    clearTextLine();
    playerUI();
  }
  sub.addEventListener("click", function (e) {
    var b = e.target.closest(".seg");
    if (b) {
      P.tab = b.dataset.tab; localStorage.setItem("songTab", P.tab);
      applyTab(); applyMode(); measureBar();
      P.follow = ""; cursor(true); emitView();
      return;
    }
    var c = e.target.closest(".chip");
    if (c) { P.voice = c.dataset.v; localStorage.setItem("noteVoice", P.voice); applyTab(); renderScore(); P.follow = ""; cursor(true); emitView(); }
  });

  function chordShown(pl) { var t = transposeToken(pl, curTr()); return { cur: t, txt: notationUS() ? tokenToUS(t) : t }; }
  function renderScore() {
    var nb = $("#nuty");
    if (!M || !nb || !nutyTab() || songview.hidden) return;
    var w = nb.clientWidth; if (!w) return;
    var r = NUTY.render({ music: M, voice: P.voice, tr: curTr(), verse: Math.max(0, P.lastVerse), s: NS[noteSize()], width: w, chords: chordMode() > 0 });
    nb.innerHTML = (M.auto ? '<p class="sample">akordy z tekstu (bez melodii)</p>' : M.sample ? '<p class="sample">opracowanie przykładowe</p>' : "") + r.html;
    SYS = r.systems || [];
    nb.querySelectorAll(".ch").forEach(function (el) {
      var c = chordShown(el.getAttribute("data-pl"));
      el.setAttribute("data-cur", c.cur); el.textContent = c.txt;
    });
    P.cursor = ""; P.follow = "";
    cursor(false);
  }

  // ---- zegar: pozycja z czasu (kontrakt §4), nie z liczenia ticków ----
  function msu() { return 60000 / (P.tempo * (M && M.beat || 1)); }      // ms na jednostkę
  function nowT() { return P.playing ? P.t0 + (performance.now() - P.at) / msu() : P.t0; }
  var ac = null, master = null, live = [], fi = 0, timer = null, raf = 0;
  function audio() {
    if (!ac) {
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
      ac = new AC(); master = ac.createGain(); master.gain.value = 0.9; master.connect(ac.destination);
    }
    if (ac.state === "suspended" && ac.resume) ac.resume();
    return ac;
  }
  function tone(midi, when, sec, g) {                   // prosty ton trójkątny (jak prototyp)
    var o = ac.createOscillator(), v = ac.createGain();
    o.type = "triangle"; o.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    v.gain.setValueAtTime(0, when); v.gain.linearRampToValueAtTime(g, when + 0.03);
    v.gain.setValueAtTime(g, when + Math.max(0.05, sec - 0.08)); v.gain.linearRampToValueAtTime(0, when + sec);
    o.connect(v); v.connect(master); o.start(when); o.stop(when + sec + 0.05);
    live.push(o); o.onended = function () { var i = live.indexOf(o); if (i >= 0) live.splice(i, 1); };
  }
  function silence() { live.forEach(function (o) { try { o.stop(); } catch (e) { /* już zatrzymany */ } }); live = []; }
  function gainFor(vi) {
    var id = M.voices[vi].id;
    if (P.voice === "*") return 0.11;
    if (P.voice === id) return 0.16;
    return others() === "quiet" ? 0.035 : 0;
  }
  function seekIdx(t) { fi = 0; while (fi < FLAT.length && FLAT[fi].abs < t - 1e-9) fi++; }
  function schedule() {
    if (!P.playing || !M) return;
    var t = nowT(), u = msu() / 1000, horizon = t + 0.25 / u, snd = !muted() && audio();
    while (fi < FLAT.length && FLAT[fi].abs < horizon) {
      var e = FLAT[fi++], g = gainFor(e.v) / Math.sqrt(e.k || 1);   // akord: kilka dźwięków ciszej
      if (snd && g > 0 && ac.state === "running") tone(e.midi + curTr(), ac.currentTime + Math.max(0, (e.abs - t) * u), e.dur * u, g);
    }
  }
  function loop() {
    raf = 0;
    if (!P.playing) return;
    if (P.manual && performance.now() - P.manual > 4000) { P.manual = 0; P.follow = ""; cursor(true); }   // wróć do bieżącej linii
    if (nowT() >= TOTAL) { pausePlay(); P.t0 = 0; cursor(true); emit(); return; }   // koniec ostatniej zwrotki
    cursor(false);
    raf = requestAnimationFrame(loop);
  }
  function startPlay() {
    if (!on() || P.playing) return;
    if (P.t0 >= TOTAL) P.t0 = 0;
    P.playing = true; P.at = performance.now();
    if (M) { audio(); seekIdx(P.t0); schedule(); timer = setInterval(schedule, 40); }   // bez nut: bez dźwięku
    if (!raf) raf = requestAnimationFrame(loop);
    playerUI(); cursor(true);
  }
  function pausePlay() {
    if (!P.playing) return;
    P.t0 = nowT(); P.playing = false;
    clearInterval(timer); timer = null; silence();
    if (raf) cancelAnimationFrame(raf); raf = 0;
    playerUI();
  }
  function seekTo(t) {
    if (!on()) return;
    t = Math.max(0, Math.min(TOTAL - 1e-6, +t || 0));
    P.t0 = t; P.at = performance.now();
    if (P.playing && M) { silence(); seekIdx(t); schedule(); }
    P.follow = ""; P.manual = 0; cursor(true);
  }
  function setTempo(b) {
    if (!on()) return;
    b = Math.max(20, Math.min(240, Math.round(+b || defTempo())));
    P.t0 = nowT(); P.at = performance.now(); P.tempo = b;
    playerUI();
  }

  // ---- kursor: status, pasek postępu, podświetlenie, przewijanie ----
  function where(t) {
    if (!M) {                                           // bez nut: linia tekstu z osi sylab
      var ls = TX.lines, i = 0;
      while (i + 1 < ls.length && ls[i + 1].a <= t + 1e-9) i++;
      var L0 = ls[i];
      return { verse: L0.v, tt: t - TX.vstart[L0.v], bar: -1, line: L0.j, li: i,
        frac: Math.max(0, Math.min(1, (t - L0.a) / (L0.b - L0.a))) };
    }
    var verse = Math.min((M.verses || 1) - 1, Math.floor(t / VLEN)), tt = t - verse * VLEN, bar = 0, line = -1;
    var sp = M._sp || (M._sp = NUTY.spacing(M));
    for (var b = 0; b < sp.nb; b++) if (sp.start[b] != null && sp.start[b] <= tt + 1e-9) bar = b;
    (M.lines || []).forEach(function (L, i) { if (bar >= L[0] && bar <= L[1]) line = i; });
    var frac = 0, LL = M.lines && M.lines[line];
    if (LL && sp.start[LL[0]] != null) {               // postęp w linii: od pierwszego taktu do początku następnej
      var a = sp.start[LL[0]], b2 = sp.start[LL[1] + 1] != null ? sp.start[LL[1] + 1] : VLEN;
      frac = b2 > a ? Math.max(0, Math.min(1, (tt - a) / (b2 - a))) : 0;
    }
    return { verse: verse, tt: tt, bar: bar, line: line, frac: frac };
  }
  // linia tekstu (grupa, linia jak LINES) dla pozycji: model z chwytów ma mapę textLines (cała pieśń
  // to jeden przebieg), nuty z ABC — zwrotka × linia
  function tl(w) {
    var T = M && M.textLines;
    if (T && w.line >= 0 && T[w.line]) return T[w.line];
    return [w.verse, w.line];
  }
  // nazwa tonacji pisana jak transponowane chwyty (C Cis D Es …), tak samo jak w metryczce pieśni;
  // znaki przy kluczu mogą być enharmoniczne (nuty.js: Cis-dur rysuje się jako Des, 5 bemoli)
  function keyName() {
    var n = transposeChord((M.key && M.key.name) || "", curTr());
    return notationUS() ? tokenToUS(n) : n;
  }
  function musicStatus() {
    if (!on()) return;
    var w = where(nowT());
    if (!M) {
      $("#pKey").textContent = "Zwrotka " + (w.verse + 1) + " z " + LINES.length;
      $("#pBar").textContent = "wers " + (w.line + 1) + " / " + LINES[w.verse].length;
      return;
    }
    if (M.textLines) $("#pKey").textContent = "Tonacja " + keyName() + " · zwrotka " + (tl(w)[0] + 1) + " z " + LINES.length;
    else $("#pKey").textContent = "Tonacja " + keyName() + " · zwrotka " + (w.verse + 1) + " z " + (M.verses || 1);
    $("#pBar").textContent = "takt " + (w.bar + 1) + " / " + (M.bars || []).length;
  }
  function cursor(force) {
    if (!on() || songview.hidden) return;
    var t = nowT(), active = P.playing || t > 0, w = where(t);
    $("#pProg").style.width = (TOTAL ? Math.min(100, t / TOTAL * 100) : 0).toFixed(2) + "%";
    var key = w.verse + ":" + (M ? Math.floor(w.tt * 4 + 1e-6) : w.li) + ":" + active;
    if (!force && key === P.cursor) { ph(w, active); return; }
    P.cursor = key;
    musicStatus();
    if (nutyTab()) {
      if (w.verse !== P.lastVerse) { P.lastVerse = w.verse; renderScore(); return; }   // tekst pod nutami: bieżąca zwrotka
      NUTY.highlight($("#nuty"), active ? w.tt : null);
      if (active) followScore(w.bar);
    } else if (active) textLine(w);
    else clearTextLine();
    ph(w, active);
  }
  // ---- linia „ruchu" (cienka, jasnoszara): pod bieżącą linią tekstu rośnie od lewej, w nutach pionowa kreska ----
  var phT = document.createElement("div"); phT.className = "ph ph-t"; phT.hidden = true;
  var phN = document.createElement("div"); phN.className = "ph ph-n"; phN.hidden = true;
  function ph(w, active) {
    var t = false, n = false;
    if (active && w) { if (nutyTab()) n = phNuty(w); else t = phTekst(w); }
    if (!t) phT.hidden = true;
    if (!n) phN.hidden = true;
  }
  function phTekst(w) {
    var body = $("#body"); if (!body || body.hidden || w.line < 0) return false;
    var q = tl(w), els = lineEls(q[0], q[1]), tx = els[els.length - 1];
    if (!tx || !tx.offsetHeight) return false;
    var rg = document.createRange(); rg.selectNodeContents(tx);
    var rows = [];                                      // wiersze zawiniętej linii (pre-wrap)
    Array.prototype.forEach.call(rg.getClientRects(), function (q) {
      if (q.width < 1) return;
      var last = rows[rows.length - 1];
      if (last && Math.abs(q.top - last.top) < 3) { last.l = Math.min(last.l, q.left); last.r = Math.max(last.r, q.right); last.b = Math.max(last.b, q.bottom); }
      else rows.push({ l: q.left, r: q.right, top: q.top, b: q.bottom });
    });
    var tot = 0; rows.forEach(function (q) { tot += q.r - q.l; });
    if (!tot) return false;
    var want = w.frac * tot, k = 0;
    while (k < rows.length - 1 && want > rows[k].r - rows[k].l) { want -= rows[k].r - rows[k].l; k++; }
    var R = rows[k], br = body.getBoundingClientRect();
    if (phT.parentNode !== body) body.appendChild(phT);
    phT.style.left = (R.l - br.left) + "px";
    phT.style.top = (R.b - br.top + 1) + "px";
    phT.style.width = Math.max(0, Math.min(R.r - R.l, want)).toFixed(1) + "px";
    phT.hidden = false;
    return true;
  }
  function phNuty(w) {
    var sys = $("#nuty").querySelectorAll(".sys"), i = -1;
    SYS.forEach(function (S, k) { if (w.bar >= S.sb && w.bar < S.be) i = k; });
    var S = SYS[i], el = sys[i];
    if (!S || !el || !S.pts.length) return false;
    var p = S.pts, x = p[0][1];
    for (var k = 0; k < p.length; k++) {
      if (p[k][0] > w.tt) {
        if (k > 0) x = p[k - 1][1] + (p[k][1] - p[k - 1][1]) * (w.tt - p[k - 1][0]) / Math.max(1e-9, p[k][0] - p[k - 1][0]);
        break;
      }
      x = p[k][1];
    }
    if (phN.parentNode !== el) el.appendChild(phN);
    phN.style.top = S.top.toFixed(1) + "px"; phN.style.height = S.h.toFixed(1) + "px";
    phN.style.transform = "translateX(" + x.toFixed(1) + "px)";
    phN.hidden = false;
    return true;
  }
  function clearTextLine() { songEl.querySelectorAll(".ln.cur").forEach(function (el) { el.classList.remove("cur"); }); }
  function lineEls(v, j) {
    // linie nut bez odpowiednika w tekście tej zwrotki (refren wypisany raz albo skrócony „Chwała…"):
    // zostaje podświetlona ostatnia linia zwrotki, bez skoku do refrenu w innym miejscu strony
    var g = LINES[v], L = g && (g[j] || g[g.length - 1]);
    return L ? [L.ch, L.tx].filter(Boolean) : [];
  }
  function textLine(w) {
    var q = tl(w), els = w.line < 0 ? [] : lineEls(q[0], q[1]);
    songEl.querySelectorAll(".ln.cur").forEach(function (el) { if (els.indexOf(el) < 0) el.classList.remove("cur"); });
    els.forEach(function (el) { el.classList.add("cur"); });
    if (!els.length) return;
    var fk = "t" + q[0] + ":" + q[1];
    if (fk === P.follow) return;
    P.follow = fk;
    var prev;
    if (M && M.textLines) {
      var pq = w.line > 0 ? M.textLines[w.line - 1] : null;
      prev = pq ? lineEls(pq[0], pq[1]) : [];
    } else if (M) {
      var nl = (M.lines || []).length;
      prev = w.line > 0 ? lineEls(w.verse, w.line - 1) : (w.verse > 0 ? lineEls(w.verse - 1, nl - 1) : []);
    } else {
      var pl = w.li > 0 ? TX.lines[w.li - 1] : null;
      prev = pl ? lineEls(pl.v, pl.j) : [];
    }
    var vis = function (a) { return a.filter(function (el) { return el.offsetHeight > 0; })[0]; };
    var target = vis(prev) || vis(els);
    if (target) followTo(target, !vis(prev), vis(els));
  }
  function followScore(bar) {
    var sys = $("#nuty").querySelectorAll(".sys"), i = 0;
    sys.forEach(function (el, k) { if (+el.dataset.sb <= bar) i = k; });
    var fk = "n" + P.voice + ":" + i;
    if (!sys.length || fk === P.follow) return;
    P.follow = fk;
    followTo(sys[Math.max(0, i - 1)], i === 0, sys[i]);
  }
  // spokojne przewijanie: poprzednia linia/system u góry, ~1,3 s ease-in-out; pomiar z DOM
  var anim = null;
  function stickyH() { return songbar.offsetHeight + (sub.hidden ? 0 : sub.offsetHeight); }
  // pełny ekran: bez pasków (margines 14 px) i tylko do przodu — wstecz jedynie, gdy bieżącej linii (cur) nie widać
  // (ręczne przewinięcie, seek, nowa zwrotka w nutach, zmiana układu)
  function followTo(el, onlyIfHidden, cur) {
    if (P.manual) return;                               // ręczne przewinięcie: autoprzewijanie czeka (loop)
    var vr = songview.getBoundingClientRect(), r = el.getBoundingClientRect();
    var top = r.top - vr.top + songview.scrollTop, sh = FS ? 0 : stickyH();
    var bottom = vr.height - (FS || player.hidden ? 0 : player.offsetHeight);
    var seen = function (x) { var q = x.getBoundingClientRect(); return q.top - vr.top >= sh && q.bottom - vr.top <= bottom; };
    if (onlyIfHidden && seen(el)) return;                // pierwsza linia: przewiń tylko, gdy jej nie widać
    var target = Math.max(0, Math.min(songview.scrollHeight - songview.clientHeight, top - sh - (FS ? 14 : 4)));
    if (FS && target < songview.scrollTop - 1 && cur && seen(cur)) return;
    scrollAnim(target);
  }
  // ręczne przewinięcie palcem/kółkiem w trakcie grania: ~4 s bez autoprzewijania, potem powrót do bieżącej linii
  function manualScroll() {
    if (!P.playing) return;
    P.manual = performance.now();
    if (anim) { cancelAnimationFrame(anim); anim = null; }
  }
  songview.addEventListener("wheel", manualScroll, { passive: true });
  songview.addEventListener("touchmove", manualScroll, { passive: true });
  // klik/tap w linię tekstu albo takt nut = przewiń odtwarzanie do jej początku (w trakcie i w pauzie)
  function lineStart(ln) {
    var v = -1, j = -1;
    LINES.forEach(function (g, gi) { g.forEach(function (L, li) { if (L.tx === ln || L.ch === ln) { v = gi; j = li; } }); });
    if (v < 0) return null;
    if (!M) {
      var hit = null;
      TX.lines.forEach(function (L) { if (!hit && L.v === v && L.j >= j) hit = L; });
      return hit ? hit.a : null;
    }
    if (M.textLines) {                                  // model z chwytów: pierwsza linia nut tej (albo dalszej) linii tekstu
      var k = -1;
      M.textLines.forEach(function (q, i) { if (k < 0 && q[0] === v && q[1] >= j) k = i; });
      var sp0 = M._sp || (M._sp = NUTY.spacing(M)), L0 = k >= 0 && M.lines[k];
      return L0 && sp0.start[L0[0]] != null ? sp0.start[L0[0]] : null;
    }
    var LL = M.lines && M.lines[j], sp = M._sp || (M._sp = NUTY.spacing(M));
    if (v >= (M.verses || 1) || !LL || sp.start[LL[0]] == null) return null;
    return v * VLEN + sp.start[LL[0]];
  }
  function barStart(el, clientX) {
    var i = Array.prototype.indexOf.call($("#nuty").querySelectorAll(".sys"), el), S = SYS[i];
    if (!S || !S.bars.length) return null;
    var x = clientX - el.getBoundingClientRect().left, b = S.bars[0][0];
    S.bars.forEach(function (q) { if (x >= q[1]) b = q[0]; });
    var sp = M._sp || (M._sp = NUTY.spacing(M));
    return sp.start[b] == null ? null : Math.max(0, P.lastVerse) * VLEN + sp.start[b];
  }
  songEl.addEventListener("click", function (e) {
    if (remote || !on() || songview.hidden || e.target.closest(".ch, button, a, .cdpanel")) return;
    if (!P.playing && nowT() <= 0) return;              // zatrzymane: klik nic nie robi
    var sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim()) return;   // zaznaczanie tekstu
    var t = null, el;
    if (nutyTab()) { el = e.target.closest(".nuty .sys"); if (el) t = barStart(el, e.clientX); }
    else { el = e.target.closest(".body .ln"); if (el && !el.classList.contains("blank")) t = lineStart(el); }
    if (t == null) return;
    seekTo(t); emit();
  });
  function scrollAnim(target) {
    var from = songview.scrollTop, d = target - from, t0 = performance.now(), dur = 1300;
    if (Math.abs(d) < 2) return;
    if (anim) cancelAnimationFrame(anim);
    var step = function (now) {
      var k = Math.min(1, (now - t0) / dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      songview.scrollTop = from + d * e;
      anim = k < 1 ? requestAnimationFrame(step) : null;
    };
    anim = requestAnimationFrame(step);
  }

  // ---- odtwarzacz: przyciski ----
  function beatSym() {
    var q = (M.beat || 1) * 4 / (M.unit || 4);
    return ({ "0.5": "♪", "1": "♩", "1.5": "♩.", "2": "𝅗𝅥", "3": "𝅗𝅥." })[String(q)] || "♩";
  }
  function playerUI() {
    ["pPlay", "pReset", "pSlower", "pFaster", "pTempo", "trDown", "trUp", "trVal"].forEach(function (id) { $("#" + id).disabled = remote; });
    songview.classList.toggle("remote", remote);
    fsUI();
    if (!on()) return;
    var pb = $("#pPlay");
    pb.innerHTML = P.playing ? IC.pause : IC.play;
    pb.setAttribute("aria-label", P.playing ? "Pauza" : "Odtwarzaj");
    $("#pTempo").textContent = (M ? beatSym() : "♩") + " = " + P.tempo;
    var def = defTempo();
    $("#pTnote").textContent = P.tempo === def ? "domyślne" : "wróć do " + def;
    var mu = muted(), mb = $("#pMute");
    mb.innerHTML = mu ? IC.mute : IC.snd;
    mb.setAttribute("aria-label", mu ? "Włącz dźwięk" : "Wycisz"); mb.title = mb.getAttribute("aria-label");
    mb.setAttribute("aria-pressed", mu ? "true" : "false");
    mb.hidden = !M;                                     // bez nut nie ma dźwięku
    var ob = $("#pOthers");
    ob.textContent = "Inne głosy: " + (others() === "quiet" ? "cicho" : "wyłączone");
    ob.hidden = !M || M.voices.length < 2 || P.voice === "*";
  }
  function togglePlay() { if (remote) return; if (P.playing) pausePlay(); else startPlay(); emit(); }
  $("#pPlay").addEventListener("click", togglePlay);
  $("#fsPlay").addEventListener("click", function () { togglePlay(); fsWake(); });
  $("#fsExit").addEventListener("click", function () { exitFS(); });
  $("#pFs").addEventListener("click", function () { enterFS(); });
  $("#pReset").addEventListener("click", function () { if (remote) return; seekTo(0); emit(); });
  $("#pSlower").addEventListener("click", function () { if (!remote) { setTempo(P.tempo - 2); emit(); } });
  $("#pFaster").addEventListener("click", function () { if (!remote) { setTempo(P.tempo + 2); emit(); } });
  $("#pTempo").addEventListener("click", function () { if (!remote) { setTempo(defTempo()); emit(); } });
  $("#pMute").addEventListener("click", function () {
    localStorage.setItem("muted", muted() ? "0" : "1");
    if (muted()) silence();
    playerUI(); emitView();
  });
  $("#pOthers").addEventListener("click", function () { localStorage.setItem("othersVoices", others() === "quiet" ? "off" : "quiet"); playerUI(); });
  var _rt; window.addEventListener("resize", function () {
    clearTimeout(_rt); _rt = setTimeout(function () { if (on() && !songview.hidden) { measureBar(); renderScore(); cursor(true); } }, 150);
  });

  // ---- pełny ekran (widok, nie sterowanie — działa też u uczestnika wspólnego grania) ----
  // Fullscreen API na dokumencie, gdy jest (iPhone Safari go nie ma → sama klasa CSS „pełny ekran w stronie");
  // wake lock tylko w trakcie grania w pełnym ekranie
  var FS = false, fsReal = false, wake = null, fsIdle = 0;
  function fsEl() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function enterFS() {
    if (FS || songview.hidden) return;
    FS = true; hidePop();
    songview.classList.add("fs"); document.documentElement.classList.add("spw-fs");
    fsctl.hidden = false;
    var d = document.documentElement, req = d.requestFullscreen || d.webkitRequestFullscreen;
    if (req && !fsEl()) {
      fsReal = true;
      try {
        var pr = req.call(d);
        if (pr && pr.catch) pr.catch(function () { fsReal = false; });
      } catch (e) { fsReal = false; }
    }
    fsUI();
    P.follow = ""; cursor(true);
  }
  function exitFS(leaving) {                            // leaving: zmiana pieśni / lista — bez ponownego przewijania
    if (!FS) return;
    var real = fsReal;
    FS = false; fsReal = false;
    songview.classList.remove("fs", "fs-idle"); document.documentElement.classList.remove("spw-fs");
    fsctl.hidden = true; clearTimeout(fsIdle);
    wakeLock();
    if (real && fsEl()) {
      var ex = document.exitFullscreen || document.webkitExitFullscreen;
      try { var pr = ex && ex.call(document); if (pr && pr.catch) pr.catch(function () { /* już wyszedł */ }); } catch (e) { /* już wyszedł */ }
    }
    if (!leaving && on() && !songview.hidden) { measureBar(); P.follow = ""; cursor(true); }
  }
  function onFsChange() { if (FS && fsReal && !fsEl()) exitFS(); }   // Esc / gest przeglądarki
  document.addEventListener("fullscreenchange", onFsChange);
  document.addEventListener("webkitfullscreenchange", onFsChange);
  function fsUI() {
    var b = $("#fsPlay");
    b.hidden = remote;
    b.innerHTML = P.playing ? IC.pause : IC.play;
    b.setAttribute("aria-label", P.playing ? "Pauza" : "Odtwarzaj");
    fsWake();
    wakeLock();
  }
  function fsWake() {                                   // przyciski w rogu: pełne 3 s po dotknięciu, potem przygaszone
    songview.classList.remove("fs-idle"); clearTimeout(fsIdle);
    if (FS && P.playing) fsIdle = setTimeout(function () { if (FS && P.playing) songview.classList.add("fs-idle"); }, 3000);
  }
  songview.addEventListener("click", function (e) { if (FS && !e.target.closest(".fsctl")) fsWake(); });
  function wakeLock() {
    var want = FS && P.playing && document.visibilityState === "visible";
    if (want && !wake && navigator.wakeLock && navigator.wakeLock.request) {
      wake = "…";
      navigator.wakeLock.request("screen").then(function (l) {
        if (!(FS && P.playing)) { wake = null; l.release().catch(function () { /* nic */ }); return; }
        wake = l;
        l.addEventListener("release", function () { if (wake === l) wake = null; });
      }, function () { wake = null; });
    } else if (!want && wake && wake !== "…") {
      var l = wake; wake = null; l.release().catch(function () { /* nic */ });
    }
  }
  document.addEventListener("visibilitychange", wakeLock);

  // ---- API dla wspólnego grania (kontrakt §4) ----
  function state() {
    var open = !songview.hidden && curNr != null, pl = on(), t = pl ? nowT() : 0;
    return {
      nr: open ? curNr : null, playing: open && P.playing, t: t, tempo: pl ? P.tempo : null,
      verse: pl ? where(t).verse + 1 : null, transpose: open ? curTr() : 0
    };
  }
  // pozycja w zwrotce dla paska sesji (pieśni bez nut: wersy zamiast taktów)
  function position(t) {
    if (!on()) return null;
    var w = where(Math.max(0, Math.min(TOTAL - 1e-6, +t || 0)));
    if (M) return { verse: w.verse + 1, verses: nVerses(), line: w.line + 1, lines: (M.lines || []).length, frac: w.tt / VLEN };
    var a = TX.vstart[w.verse], b = w.verse + 1 < TX.vstart.length ? TX.vstart[w.verse + 1] : TOTAL;
    return { verse: w.verse + 1, verses: nVerses(), line: w.line + 1, lines: LINES[w.verse].length, frac: b > a ? w.tt / (b - a) : 0 };
  }
  function emit() {
    var st = state();
    listeners.forEach(function (fn) { try { fn(st); } catch (e) { if (window.console) console.error(e); } });
  }
  // widok uczestnika (nie steruje odtwarzaniem): co widzi i czy ma wyciszony dźwięk
  function view() {
    var nuty = nutyTab(), v = "";
    if (nuty) {
      if (P.voice === "*") v = "wszystkie";
      else M.voices.forEach(function (x) { if (x.id === P.voice) v = (x.name || x.id).toLowerCase(); });
    }
    return { mode: nuty ? "nuty" : (chordMode() ? "chwyty" : "tekst"), voice: v, muted: muted() };
  }
  var viewListeners = [], lastView = "";
  function emitView() {
    var v = view(), k = JSON.stringify(v);
    if (k === lastView) return;
    lastView = k;
    viewListeners.forEach(function (fn) { try { fn(v); } catch (e) { if (window.console) console.error(e); } });
  }
  window.Spiewnik = {
    openSong: function (nr) {
      nr = parseInt(nr, 10); if (!byNr[nr]) return;
      if (location.hash !== "#" + nr) location.hash = "#" + nr;
      if (nr !== curNr || songview.hidden) openSong(nr);
    },
    currentSong: function () { return songview.hidden ? null : curNr; },
    play: function () { startPlay(); emit(); },
    pause: function () { pausePlay(); emit(); },
    stop: function () { pausePlay(); seekTo(0); emit(); },
    seek: function (t) { seekTo(t); emit(); },
    setTempo: function (bpm) { setTempo(bpm); emit(); },
    setVerse: function (n) {
      if (!on()) return;
      var v = Math.max(1, Math.min(nVerses(), n | 0)) - 1;
      seekTo(M ? v * VLEN : TX.vstart[v]); emit();
    },
    position: position,
    setTranspose: function (n) { if (curNr != null) setTr(n | 0); },
    state: state,
    view: view,
    on: function (ev, fn) {
      if (typeof fn !== "function") return;
      if (ev === "state") listeners.push(fn);
      else if (ev === "view") viewListeners.push(fn);
    },
    setRemote: function (b) { remote = !!b; playerUI(); }
  };

  // ---- init ----
  setSize(curSize());
  renderFilters();
  render();
  applyNotation(document);                 // ustaw etykiety przycisków notacji
  q.addEventListener("input", render);
  window.addEventListener("hashchange", route);
  window.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (FS) exitFS();                                    // pełny ekran w stronie: Esc najpierw z niego wychodzi
    else if (!chordsview.hidden) closeChords();
    else if (!songview.hidden) history.back();
  });
  route();
})();
