/* Atrapa window.Spiewnik (kontrakt §4) do testów wspólnego grania — bez nut i dźwięku.
   Odtwarzacz liczy pozycję z zegara: t = t0 + (performance.now() - startedAt) / msNaJednostkę.
   Dodatkowo (poza kontraktem) view() → {mode, voice} i zdarzenie 'view' — tego używa sesja.js,
   jeśli app.js je udostępni. */
(function () {
  "use strict";
  function muz(meter, unit, tempo, beat, bars, verses, key) {
    var b = []; for (var i = 0; i < bars; i++) b.push({ chord: null });
    return { meter: meter, unit: unit, tempo: tempo, beat: beat, key: { name: key, fifths: 0 }, verses: verses, bars: b, lines: [], voices: [] };
  }
  window.SONGS = [
    { nr: 1, title: "Bóg się rodzi", music: muz([3, 4], 8, 90, 2, 12, 5, "C") },
    { nr: 2, title: "Cicha noc", music: muz([6, 8], 8, 50, 3, 23, 3, "C") },
    { nr: 3, title: "Dzisiaj w Betlejem", music: muz([2, 4], 8, 100, 2, 16, 4, "F") },
    { nr: 4, title: "Lulajże, Jezuniu (bez nut)" },
    { nr: 5, title: "Wśród nocnej ciszy", music: muz([3, 4], 8, 96, 2, 16, 4, "G") }
  ];
  var byNr = {}; window.SONGS.forEach(function (s) { byNr[s.nr] = s; });
  var $ = function (q) { return document.querySelector(q); };

  var st = { nr: null, playing: false, t0: 0, startedAt: 0, tempo: 60, transpose: 0 };
  var view = { mode: "chwyty", voice: "sopran" }, remote = false, sound = true;
  var listeners = { state: [], view: [] };
  function emit(e) { (listeners[e] || []).forEach(function (f) { try { f(); } catch (x) { console.error(x); } }); }
  function m() { var s = byNr[st.nr]; return s && s.music; }
  function mpu() { var mm = m(); return mm ? 60000 / (st.tempo * (mm.beat || 1)) : 1000; }
  function vlen() { var mm = m(); return mm ? mm.bars.length * mm.meter[0] * mm.unit / mm.meter[1] : 1; }
  function total() { var mm = m(); return mm ? vlen() * (mm.verses || 1) : 0; }
  function curT() { return st.playing ? st.t0 + (performance.now() - st.startedAt) / mpu() : st.t0; }
  function rebase() { st.t0 = curT(); st.startedAt = performance.now(); }

  var api = {
    openSong: function (nr) {
      if (!byNr[nr]) return;
      if (st.nr !== nr) { st.nr = nr; st.playing = false; st.t0 = 0; st.transpose = 0; st.tempo = (m() && m().tempo) || 60; }
      location.hash = "#" + nr; render(); emit("state");
    },
    currentSong: function () { return st.nr; },
    play: function () { if (!m() || st.playing) return; st.startedAt = performance.now(); st.playing = true; emit("state"); },
    pause: function () { if (!st.playing) return; rebase(); st.playing = false; emit("state"); },
    stop: function () { st.playing = false; st.t0 = 0; emit("state"); },
    seek: function (t) { st.t0 = Math.max(0, Math.min(total(), t)); st.startedAt = performance.now(); emit("state"); },
    setTempo: function (bpm) { rebase(); st.tempo = bpm; emit("state"); },
    setVerse: function (n) { st.t0 = (n - 1) * vlen(); st.startedAt = performance.now(); emit("state"); },
    setTranspose: function (n) { st.transpose = n; emit("state"); },
    state: function () {
      var t = curT();
      return { nr: st.nr, playing: st.playing, t: t, tempo: st.tempo, verse: Math.floor(t / vlen()) + 1, transpose: st.transpose };
    },
    on: function (e, fn) { (listeners[e] = listeners[e] || []).push(fn); },
    setRemote: function (b) { remote = !!b; document.body.classList.toggle("remote", remote); },
    view: function () { return { mode: view.mode, voice: view.mode === "nuty" ? view.voice : "" }; }
  };
  window.Spiewnik = api;
  window.__stubLog = [];      // dziennik zmian stanu (do pomiarów w teście e2e)
  api.on("state", function () { var s = api.state(); window.__stubLog.push({ w: performance.timeOrigin + performance.now(), nr: s.nr, playing: s.playing, t: s.t }); });

  // ---- lista + widok pieśni ----
  var list = $("#list");
  window.SONGS.forEach(function (s) {
    var b = document.createElement("button"); b.className = "item";
    b.innerHTML = '<span class="num">' + s.nr + '</span><span class="t"></span>';
    b.querySelector(".t").textContent = s.title;
    b.onclick = function () { api.openSong(s.nr); };
    list.appendChild(b);
  });
  $("#back").onclick = function () { history.back(); };
  function route() {
    var h = location.hash.replace(/^#/, "");
    if (/^\d+$/.test(h)) { if (+h !== st.nr) api.openSong(+h); $("#songview").hidden = false; }
    else $("#songview").hidden = true;
  }
  window.addEventListener("hashchange", route);

  var songEl = $("#song"), P = {};
  function chip(txt, on, fn, ctl) {
    var b = document.createElement("button"); b.className = "iconbtn" + (ctl ? " stub-ctl" : ""); b.textContent = txt;
    b.setAttribute("aria-pressed", on ? "true" : "false"); b.onclick = fn; return b;
  }
  function render() {
    var s = byNr[st.nr]; if (!s) return;
    songEl.innerHTML = '<span class="num"></span><h2></h2><div class="meta"></div>';
    songEl.querySelector(".num").textContent = s.nr;
    songEl.querySelector("h2").textContent = s.title;
    songEl.querySelector(".meta").textContent = s.music ? "atrapa · " + s.music.meter.join("/") + " · " + s.music.bars.length + " taktów · " + s.music.verses + " zwrotki" : "atrapa · bez nut";
    var box = document.createElement("div"); box.className = "stub-player";
    var r1 = document.createElement("div"); r1.className = "stub-row";
    ["tekst", "chwyty", "nuty"].forEach(function (md) { r1.appendChild(chip(md, view.mode === md, function () { view.mode = md; render(); emit("view"); })); });
    box.appendChild(r1);
    if (view.mode === "nuty") {
      var r2 = document.createElement("div"); r2.className = "stub-row";
      ["sopran", "alt", "tenor", "bas"].forEach(function (v) { r2.appendChild(chip(v, view.voice === v, function () { view.voice = v; render(); emit("view"); })); });
      box.appendChild(r2);
    }
    var r3 = document.createElement("div"); r3.className = "stub-row";
    r3.appendChild(chip("▶︎", false, function () { api.play(); }, true));
    r3.appendChild(chip("❚❚", false, function () { api.pause(); }, true));
    r3.appendChild(chip("■", false, function () { api.stop(); }, true));
    r3.appendChild(chip(sound ? "dźwięk wł." : "dźwięk wył.", sound, function () { sound = !sound; render(); }));
    box.appendChild(r3);
    P.bar = document.createElement("div"); P.bar.className = "stub-bar"; P.fill = document.createElement("i"); P.bar.appendChild(P.fill);
    box.appendChild(P.bar);
    P.t = document.createElement("div"); P.t.className = "stub-t"; box.appendChild(P.t);
    var note = document.createElement("div"); note.className = "stub-note";
    note.textContent = "Atrapa odtwarzacza: w trybie uczestnika ▶︎ ❚❚ ■ są wyłączone, widok i dźwięk zostają.";
    box.appendChild(note);
    songEl.appendChild(box);
    for (var i = 1; i <= 8; i++) { var d = document.createElement("div"); d.className = "ln"; d.textContent = "Linia tekstu " + i + " — la la la"; songEl.appendChild(d); }
  }
  function tick() {
    if (P.t && st.nr) {
      var s = api.state(), mm = m();
      if (mm && s.t >= total()) { st.playing = false; st.t0 = 0; emit("state"); }
      var vl = vlen(), tv = s.t % vl, bu = mm ? mm.meter[0] * mm.unit / mm.meter[1] : 1;
      P.fill.style.width = mm ? (100 * tv / vl) + "%" : "0";
      P.t.textContent = (s.playing ? "gra" : "stoi") + " · t=" + s.t.toFixed(2) + " · zwrotka " + s.verse + " · takt " + (Math.floor(tv / bu) + 1) + " · tempo " + s.tempo + " · transp. " + s.transpose;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  route();
})();
