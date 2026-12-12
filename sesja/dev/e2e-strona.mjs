// Test end-to-end wspólnego grania na PRAWDZIWEJ stronie (docs/ zbudowane przez site.py, prawdziwy app.js),
// prowadzący + 2 uczestników w osobnych kontekstach headless Chrome (DevTools Protocol). W odróżnieniu od e2e.mjs
// (atrapa stub.js) sprawdza też widok uczestników (Spiewnik.view / zdarzenie 'view') u prowadzącego
// i to, że odliczanie nie klika u wyciszonego uczestnika.
//
// Uruchomienie (z katalogu głównego repo, Node ≥ 22). Zbudowany docs/ ma pusty SESJA_URL — do testu kopia
// z adresem lokalnego serwera (NIE commituj docs/ z adresem):
//   (cd sesja && go run . -dev -addr 127.0.0.1:8091) &
//   D=$(mktemp -d) && cp -R docs/. $D && sed -i '' 's|name="sesja-url" content=""|name="sesja-url" content="http://127.0.0.1:8091"|' $D/koledy/index.html
//   (cd $D && python3 -m http.server 8102 --bind 127.0.0.1) &
//   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9444 \
//       --autoplay-policy=no-user-gesture-required --user-data-dir="$(mktemp -d)" about:blank &
//   ZRZUTY=/tmp/zrzuty/ node sesja/dev/e2e-strona.mjs
// Zmienne: CDP (domyślnie http://localhost:9444), STRONA (http://127.0.0.1:8102/koledy/), NR (pieśń z nutami, 5),
// NR_BEZ (następna pieśń, bez nut, 6).
import fs from "node:fs";
const CDP = process.env.CDP || "http://localhost:9444";
const SHOTS = process.env.ZRZUTY || new URL("./zrzuty/", import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ver = await (await fetch(CDP + "/json/version")).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => bws.addEventListener("open", r));
let bid = 0; const bwait = new Map();
bws.addEventListener("message", (m) => { const j = JSON.parse(m.data); if (j.id && bwait.has(j.id)) { bwait.get(j.id)(j); bwait.delete(j.id); } });
const bsend = (method, params = {}) => new Promise((r) => { const i = ++bid; bwait.set(i, r); bws.send(JSON.stringify({ id: i, method, params })); });
async function page(url, name, { width = 390, height = 844, init = "" } = {}) {
  const ctx = (await bsend("Target.createBrowserContext", { disposeOnDetach: false })).result.browserContextId;
  const tid = (await bsend("Target.createTarget", { url: "about:blank", browserContextId: ctx })).result.targetId;
  const ws = new WebSocket(CDP.replace("http", "ws") + "/devtools/page/" + tid);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const wait = new Map(); const logs = [];
  ws.addEventListener("message", (m) => {
    const j = JSON.parse(m.data);
    if (j.id && wait.has(j.id)) { wait.get(j.id)(j); wait.delete(j.id); }
    if (j.method === "Runtime.consoleAPICalled" && (j.params.type === "error" || j.params.type === "warning")) logs.push(j.params.type + ": " + j.params.args.map((a) => a.value ?? a.description).join(" "));
    if (j.method === "Runtime.exceptionThrown") logs.push("EXC " + JSON.stringify(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text));
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  if (init) await send("Page.addScriptToEvaluateOnNewDocument", { source: init });
  const p = {
    name, send, logs,
    async ev(expr) {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.result?.exceptionDetails) throw new Error(name + ": " + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
      return r.result?.result?.value;
    },
    async shot(file) {
      const r = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(SHOTS + file, Buffer.from(r.result.data, "base64"));
      console.log("zrzut:", SHOTS + file);
    },
    async go(u, ms = 900) { await send("Page.navigate", { url: u }); await sleep(ms); },
  };
  await p.go(url);
  return p;
}
async function until(p, expr, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await p.ev(expr)) return true; await sleep(30); }
  throw new Error(p.name + ": timeout " + expr);
}
const click = (sel, txt) => `(() => { const els=[...document.querySelectorAll(${JSON.stringify(sel)})]; const e=els.find(x=>${txt ? `x.textContent.trim()===${JSON.stringify(txt)} || x.getAttribute('aria-label')===${JSON.stringify(txt)}` : "true"}); if(!e) throw new Error('brak '+${JSON.stringify(sel + " " + (txt || ""))}); e.click(); return true; })()`;
const setVal = (sel, v) => `(() => { const e=document.querySelector(${JSON.stringify(sel)}); e.value=${JSON.stringify(v)}; e.dispatchEvent(new Event('input')); return true; })()`;
function done() { bws.close(); }
const BASE = process.env.STRONA || "http://127.0.0.1:8102/koledy/";
const NR = +(process.env.NR || 5), NR_BEZ = +(process.env.NR_BEZ || 6);
const INIT = (skew) => `
  ${skew ? `(function(){ var dn = Date.now; Date.now = function(){ return dn() + ${skew}; }; })();` : ""}
  window.__log = []; window.__osc = [];
  (function hook(){
    var AC = window.AudioContext; if (AC && !AC.prototype.__h) { var co = AC.prototype.createOscillator; AC.prototype.createOscillator = function(){ __osc.push(performance.timeOrigin + performance.now()); return co.apply(this, arguments); }; AC.prototype.__h = 1; }
    var iv = setInterval(function(){ if (!window.Spiewnik) return; clearInterval(iv);
      Spiewnik.on('state', function(s){ __log.push({ w: performance.timeOrigin + performance.now(), nr: s.nr, playing: s.playing, t: s.t }); }); }, 5);
  })();`;
const SNAP = `(() => { const s = Spiewnik.state(); return { w: performance.timeOrigin + performance.now(), nr: s.nr, t: s.t, playing: s.playing, tempo: s.tempo, transpose: s.transpose }; })()`;
async function porownaj(etykieta, pages) {
  const sn = await Promise.all(pages.map((p) => p.ev(SNAP)));
  const W = Math.max(...sn.map((s) => s.w)), h = sn[0];
  const beat = await pages[0].ev(`(SONGS.find(s=>s.nr===${h.nr})||{}).music ? SONGS.find(s=>s.nr===${h.nr}).music.beat : 1`);
  const m = h.tempo ? 60000 / (h.tempo * beat) : 1;
  const at = (s) => (s.playing ? s.t + (W - s.w) / m : s.t);
  const roz = sn.slice(1).map((s) => Math.round((at(s) - at(h)) * m));
  console.log(`${etykieta}: nr=${sn.map((s) => s.nr).join("/")} gra=${sn.map((s) => s.playing).join("/")} t_host=${at(h).toFixed(2)} różnica uczestników [ms]: ${roz.join(", ")}`);
  return roz;
}
async function reakcja(etykieta, pages, cond, od) {
  const ws = await Promise.all(pages.map((p) => p.ev(`(() => { const e = __log.find(x => x.w >= ${od} && (${cond})); return e ? e.w : null; })()`)));
  console.log(`${etykieta}: prowadzący → uczestnicy [ms]: ${ws.slice(1).map((w) => (w == null || ws[0] == null ? "BRAK" : Math.round(w - ws[0]))).join(", ")}`);
}
const now = (p) => p.ev(`performance.timeOrigin + performance.now()`);

const host = await page(BASE, "host", { init: INIT(0) });
await host.shot("20-host-lista-razem.png");
await host.ev(click(".sj-razem"));
await host.ev(setVal("#sj-imie", "Gospodarz"));
await host.ev(click(".sj-szeroki"));
await until(host, `!!document.querySelector('.sj-kod-nr') && /^\\d{4}$/.test(document.querySelector('.sj-kod-nr').textContent)`);
const kod = await host.ev(`document.querySelector('.sj-kod-nr').textContent`);
console.log("kod:", kod);
await host.shot("21-host-panel-kod.png");

const ania = await page(BASE + "#s=" + kod, "ania", { init: INIT(4000) });
const kuba = await page(BASE + "#s=" + kod, "kuba", { init: INIT(-2500) });
for (const [p, n] of [[ania, "Ania"], [kuba, "Kuba"]]) {
  await until(p, `!!document.querySelector('#sj-kod') && document.querySelector('#sj-kod').value === '${kod}'`);
  await p.ev(setVal("#sj-imie", n));
}
await ania.shot("22-uczestnik-dolacz.png");
for (const p of [ania, kuba]) { await p.ev(click(".sj-glowny", "Dołącz")); await until(p, `document.body.classList.contains('sj-uczestnik')`); }

// prowadzący wybiera Cichą noc
await host.ev(click(".sj-ib-mala", "Zmień utwór"));
await host.shot("23-host-wybor-utworu.png");
await host.ev(`(() => { const e=[...document.querySelectorAll('.sj-wybor-poz')].find(x=>/^${NR}\\D/.test(x.textContent)); e.click(); return true; })()`);
await until(ania, `Spiewnik.currentSong() === ${NR}`); await until(kuba, `Spiewnik.currentSong() === ${NR}`);
// Ania: nuty, bas; Kuba: sam tekst i wyciszony
await ania.ev(click(".seg", "Nuty")); await ania.ev(click(".chip[data-v]", "Bas"));
await kuba.ev(`(localStorage.setItem('chordMode', '3'), document.querySelector('#toggleChords').click(), true)`);   // 3 → 0: sam tekst
await kuba.ev(click("#pMute"));
const t0v = Date.now();
await until(host, `document.querySelectorAll('.sj-osoba').length === 2 && /bas/.test(document.querySelector('.sj-lista').textContent) && /tekst/.test(document.querySelector('.sj-lista').textContent)`, 6000);
console.log("widok uczestników dotarł do prowadzącego po", Date.now() - t0v, "ms:", await host.ev(`[...document.querySelectorAll('.sj-osoba')].map(e=>e.textContent).join(' | ')`));
console.log("view:", JSON.stringify(await ania.ev("Spiewnik.view()")), JSON.stringify(await kuba.ev("Spiewnik.view()")));

// start z odliczaniem
let t0 = await now(host);
const osc0 = await Promise.all([ania, kuba].map((p) => p.ev("__osc.length")));
await host.ev(click(".sj-graj"));
await sleep(600);
await host.shot("24-host-odliczanie.png"); await ania.shot("25-uczestnik-odliczanie.png");
await until(host, `Spiewnik.state().playing`, 6000); await until(ania, `Spiewnik.state().playing`, 6000); await until(kuba, `Spiewnik.state().playing`, 6000);
const klik = await Promise.all([ania, kuba].map((p, i) => p.ev(`(() => { const st = __log.find(x => x.w >= ${t0} && x.playing); return __osc.filter(w => w >= ${t0} && w < st.w).length; })()`)));
console.log("kliknięcia odliczania (oscylatory przed startem): Ania (dźwięk)", klik[0], "· Kuba (wyciszony)", klik[1], "· Kuba łącznie oscylatorów od startu:", (await kuba.ev("__osc.length")) - osc0[1]);
await reakcja("start po odliczaniu", [host, ania, kuba], "x.playing", t0);
await sleep(1500); await porownaj("gra 1,5 s", [host, ania, kuba]);
await sleep(1500);
await host.shot("26-host-panel-gra.png"); await ania.shot("27-ania-nuty-bas-gra.png"); await kuba.shot("28-kuba-tekst-gra.png");

// pauza
t0 = await now(host);
await host.ev(click(".sj-graj"));
await until(ania, `!Spiewnik.state().playing`); await until(kuba, `!Spiewnik.state().playing`);
await sleep(200); await reakcja("pauza", [host, ania, kuba], "!x.playing", t0); await porownaj("po pauzie", [host, ania, kuba]);

// wznowienie bez odliczania
await host.ev(`(document.querySelector('.sj-check input').click(), true)`);
t0 = await now(host);
await host.ev(click(".sj-graj"));
await until(kuba, `Spiewnik.state().playing`, 3000); await sleep(100);
await reakcja("wznowienie", [host, ania, kuba], "x.playing", t0);
await sleep(1000); await porownaj("gra po wznowieniu", [host, ania, kuba]);

// skok: zwrotka 2 (długość zwrotki = koniec ostatniej nuty)
const VLEN = await host.ev(`(() => { let L = 0; SONGS.find((s) => s.nr === ${NR}).music.voices.forEach((v) => v.notes.forEach((n) => { L = Math.max(L, n.t + n.dur); })); return L; })()`);
t0 = await now(host);
await host.ev(click(".sj-chip", "2"));
await until(kuba, `Spiewnik.state().t > ${VLEN}`, 3000); await until(ania, `Spiewnik.state().t > ${VLEN}`, 3000);
await reakcja("skok do zwrotki 2", [host, ania, kuba], `x.t > ${VLEN}`, t0);
await sleep(2500); await porownaj("po skoku", [host, ania, kuba]);
await ania.shot("29-ania-zwrotka2.png"); await kuba.shot("30-kuba-zwrotka2.png");

// tempo i transpozycja
await host.ev(click(".sj-ib", "Tempo")); await host.ev(click(".sj-chip", "+5"));
await sleep(1000); await porownaj("tempo +5", [host, ania, kuba]);
await host.ev(click(".sj-chip", "+½")); await sleep(500);
console.log("transpozycja:", (await Promise.all([host, ania, kuba].map((p) => p.ev(`Spiewnik.state().transpose + ' ' + document.querySelector('#pKey').textContent`)))).join(" / "));
await host.ev(click(".sj-ib", "‹ Utwór"));
await host.shot("31-host-panel-uczestnicy.png");
await ania.shot("32-ania-transpozycja.png");

// zmiana utworu na następny (bez nut)
await host.ev(`(Spiewnik.pause(), true)`); await sleep(300);
await host.ev(click(".sj-pill").replace("true; })()", "true; })()"));
t0 = await now(host);
await host.ev(click(".sj-ib", "Następny utwór"));
await until(kuba, `Spiewnik.currentSong() === ${NR_BEZ}`, 3000); await until(ania, `Spiewnik.currentSong() === ${NR_BEZ}`, 3000);
await reakcja(`zmiana utworu ${NR} → ${NR_BEZ}`, [host, ania, kuba], `x.nr === ${NR_BEZ}`, t0);
await sleep(500);
await ania.shot("33-ania-utwor-bez-nut.png"); await host.shot("34-host-utwor-bez-nut.png");
// z powrotem do Cichej nocy i gra; Kuba przeładowuje stronę
await host.ev(click(".sj-ib-mala", "Zmień utwór"));
await host.ev(`(() => { const e=[...document.querySelectorAll('.sj-wybor-poz')].find(x=>/^${NR}\\D/.test(x.textContent)); e.click(); return true; })()`);
await until(ania, `Spiewnik.currentSong() === ${NR}`, 3000);
await host.ev(click(".sj-graj")); await sleep(1500);
await kuba.go(BASE, 300);
await until(kuba, `document.body.classList.contains('sj-uczestnik') && Spiewnik.state().playing`, 6000);
await sleep(800); await porownaj("Kuba po przeładowaniu", [host, ania, kuba]);
await host.shot("35-host-panel-koniec.png");

await host.ev(`(window.confirm = () => true, true)`);
await host.ev(click(".sj-ib", "Zakończ"));
await until(ania, `!document.body.classList.contains('sj-uczestnik')`, 3000);
await ania.shot("36-uczestnik-koniec.png");
for (const p of [host, ania, kuba]) if (p.logs.length) console.log(p.name, "konsola:", p.logs.slice(0, 10));
done(); process.exit(0);
