/* Tylko strona deweloperska (tests/web/dev_site.py): ustawia widok z parametrów URL. */
(function () {
  var q = {};
  location.search.replace(/^\?/, "").split("&").forEach(function (p) { if (p) { var kv = p.split("="); q[kv[0]] = decodeURIComponent(kv[1] || ""); } });
  if (!q.song) return;
  if (q.tab) localStorage.setItem("songTab", q.tab);
  if (q.nz) localStorage.setItem("noteSize", q.nz);
  if (q.voice) localStorage.setItem("noteVoice", q.voice);
  if (q.chords) localStorage.setItem("chordMode", q.chords);
  if (q.fs) localStorage.setItem("songSize", q.fs);
  if (q.us) localStorage.setItem("notation", q.us === "1" ? "us" : "pl");
  var s = (window.SONGS || []).filter(function (x) { return x.title === q.song; })[0];
  if (!s) return;
  localStorage.removeItem("tr:" + s.nr);
  document.documentElement.style.setProperty("--song-size", (q.fs || localStorage.getItem("songSize") || 16) + "px");
  window.Spiewnik.openSong(s.nr);
  if (q.tr) window.Spiewnik.setTranspose(parseInt(q.tr, 10));
  if (q.seek) window.Spiewnik.seek(parseFloat(q.seek));
  if (q.play) window.Spiewnik.play();
})();
