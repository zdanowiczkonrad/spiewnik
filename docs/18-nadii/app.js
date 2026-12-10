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
    songEl.innerHTML =
      '<span class="num">' + s.nr + '</span>'
      + '<h2>' + escapeHtml(s.title) + '</h2>'
      + '<div class="meta">' + [s.section, s.keyfmt ? "tonacja " + escapeHtml(s.keyfmt) : ""]
          .filter(Boolean).map(function (x) { return x.toUpperCase(); }).join("  ·  ") + '</div>'
      + '<div class="songgrid"><div class="body" id="body">' + s.html + '</div>'
      + '<aside class="cdpanel" id="cdpanel" aria-label="Diagramy chwytów"></aside></div>';
    curNr = nr; curKeyfmt = s.keyfmt || "";
    applyMode();
    applyNotation(songEl);
    songview.hidden = false;
    document.body.style.overflow = "hidden";
    songview.scrollTop = 0;
    layoutPanel();                           // pomiar diagramów dopiero gdy widok jest widoczny
  }
  function closeSong() {
    songview.hidden = true;
    document.body.style.overflow = "";
  }

  function route() {
    var h = location.hash.replace(/^#/, "");
    if (/^\d+$/.test(h)) openSong(parseInt(h, 10)); else closeSong();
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
    $("#trgroup").hidden = (m === 0);
    renderPanel();
  }
  $("#toggleChords").addEventListener("click", function () {
    localStorage.setItem("chordMode", (chordMode() + 1) % 4);
    applyMode();
  });
  function setSize(px) {
    px = Math.max(12, Math.min(28, px));
    document.documentElement.style.setProperty("--song-size", px + "px");
    localStorage.setItem("songSize", px);
    if (typeof layoutPanel === "function" && $("#cdpanel")) layoutPanel();   // diagramy rosną z czcionką
  }
  $("#fontPlus").addEventListener("click", function () { setSize(curSize() + 1); });
  $("#fontMinus").addEventListener("click", function () { setSize(curSize() - 1); });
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
    if (n) localStorage.setItem("tr:" + curNr, n); else localStorage.removeItem("tr:" + curNr);
    applyNotation(songEl);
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
  $("#trUp").addEventListener("click", function () { setTr(curTr() + 1); });
  $("#trDown").addEventListener("click", function () { setTr(curTr() - 1); });
  $("#trVal").addEventListener("click", function () { setTr(0); });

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

  // ---- init ----
  setSize(curSize());
  renderFilters();
  render();
  applyNotation(document);                 // ustaw etykiety przycisków notacji
  q.addEventListener("input", render);
  window.addEventListener("hashchange", route);
  window.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (!chordsview.hidden) closeChords();
    else if (!songview.hidden) history.back();
  });
  route();
})();
