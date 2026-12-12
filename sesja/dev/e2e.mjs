// Test end-to-end wspólnego grania: prowadzący + 2 uczestników (osobne konteksty headless Chrome, DevTools Protocol),
// atrapa window.Spiewnik z stub.js. Mierzy, jak szybko i jak zgodnie uczestnicy podążają za prowadzącym.
//
// Uruchomienie (z katalogu głównego repo, Node ≥ 22 — wbudowany WebSocket):
//   (cd sesja && go run . -dev) &                                  # serwer sesji na 127.0.0.1:8090
//   python3 -m http.server 8000 --bind 127.0.0.1 &                  # strona atrapy
//   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9333 \
//       --user-data-dir="$(mktemp -d)" about:blank &
//   ZRZUTY=/tmp/zrzuty/ node sesja/dev/e2e.mjs
import fs from "node:fs";
const CDP = "http://localhost:9333", BASE = "http://localhost:8000/sesja/dev/";
const SHOTS = process.env.ZRZUTY || new URL("./zrzuty/", import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// każda strona we własnym kontekście przeglądarki (osobne pule połączeń i storage, jak osobne telefony)
const ver = await (await fetch(CDP + "/json/version")).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => bws.addEventListener("open", r));
let bid = 0; const bwait = new Map();
bws.addEventListener("message", (m) => { const j = JSON.parse(m.data); if (j.id && bwait.has(j.id)) { bwait.get(j.id)(j); bwait.delete(j.id); } });
const bsend = (method, params = {}) => new Promise((r) => { const i = ++bid; bwait.set(i, r); bws.send(JSON.stringify({ id: i, method, params })); });
for (const t of await (await fetch(CDP + "/json/list")).json()) if (t.type === "page") await fetch(CDP + "/json/close/" + t.id);
async function page(url, name) {
  const ctx = (await bsend("Target.createBrowserContext", { disposeOnDetach: false })).result.browserContextId;
  const tid = (await bsend("Target.createTarget", { url: "about:blank", browserContextId: ctx })).result.targetId;
  const ws = new WebSocket(CDP.replace("http", "ws") + "/devtools/page/" + tid);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const wait = new Map(); const logs = [];
  ws.addEventListener("message", (m) => {
    const j = JSON.parse(m.data);
    if (j.id && wait.has(j.id)) { wait.get(j.id)(j); wait.delete(j.id); }
    if (j.method === "Runtime.consoleAPICalled") logs.push(j.params.args.map((a) => a.value ?? a.description).join(" "));
    if (j.method === "Runtime.exceptionThrown") logs.push("EXC " + JSON.stringify(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text));
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const p = {
    name, send, logs,
    async ev(expr) {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(name + ": " + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
      return r.result?.result?.value;
    },
    async shot(file) {
      const r = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(SHOTS + file, Buffer.from(r.result.data, "base64"));
      console.log("zrzut:", SHOTS + file);
    },
    async reload(u) { await send("Page.navigate", { url: u }); await sleep(800); },
  };
  await send("Page.navigate", { url });
  await sleep(900);
  return p;
}
async function until(p, expr, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await p.ev(expr)) return true; await sleep(30); }
  throw new Error(p.name + ": timeout " + expr);
}
const click = (sel, txt) => `(() => { const els=[...document.querySelectorAll(${JSON.stringify(sel)})]; const e=els.find(x=>${txt ? `x.textContent.trim()===${JSON.stringify(txt)} || x.getAttribute('aria-label')===${JSON.stringify(txt)}` : "true"}); if(!e) throw new Error('brak '+${JSON.stringify(sel + " " + (txt || ""))}); e.click(); return true; })()`;
const setVal = (sel, v) => `(() => { const e=document.querySelector(${JSON.stringify(sel)}); e.value=${JSON.stringify(v)}; e.dispatchEvent(new Event('input')); return true; })()`;

// pozycja odtwarzacza w „prawdziwym” czasie (performance — niezależne od sztucznego Date.now w ?skew=)
const SNAP = `(() => { const s = Spiewnik.state(); return { w: performance.timeOrigin + performance.now(), nr: s.nr, t: s.t, playing: s.playing, tempo: s.tempo, transpose: s.transpose }; })()`;
function mpu(nr, tempo) { const beat = { 1: 2, 2: 3, 3: 2, 5: 2 }[nr] || 1; return 60000 / (tempo * beat); }
async function porownaj(etykieta, pages) {
  const sn = await Promise.all(pages.map((p) => p.ev(SNAP)));
  const W = Math.max(...sn.map((s) => s.w));
  const h = sn[0], m = mpu(h.nr, h.tempo);
  const at = (s) => (s.playing ? s.t + (W - s.w) / m : s.t);
  const th = at(h);
  const roz = sn.slice(1).map((s) => Math.round((at(s) - th) * m));
  console.log(`${etykieta}: nr=${sn.map((s) => s.nr).join("/")} gra=${sn.map((s) => s.playing).join("/")} t_host=${th.toFixed(2)} różnica uczestników vs prowadzący [ms]: ${roz.join(", ")}`);
  return { sn, roz };
}
// kiedy (czas „prawdziwy”) w dzienniku pojawił się warunek
async function kiedy(p, cond, od) {
  return p.ev(`(() => { const e = __stubLog.find(x => x.w >= ${od} && (${cond})); return e ? e.w : null; })()`);
}
async function reakcja(etykieta, pages, cond, od) {
  const ws = await Promise.all(pages.map((p) => kiedy(p, cond, od)));
  console.log(`${etykieta}: zmiana u prowadzącego → u uczestników [ms]: ${ws.slice(1).map((w) => (w == null ? "BRAK" : Math.round(w - ws[0]))).join(", ")}  (rozrzut uczestników: ${Math.round(Math.abs(ws[1] - ws[2]))} ms)`);
  return ws;
}

const host = await page(BASE, "host");
await host.shot("00-lista-z-przyciskiem.png");
await host.ev(click(".sj-razem"));
await host.ev(setVal("#sj-imie", "Gospodarz"));
await host.shot("01-arkusz-start.png");
await host.ev(click(".sj-szeroki"));
await until(host, `!!document.querySelector('.sj-kod-nr') && /^\\d{4}$/.test(document.querySelector('.sj-kod-nr').textContent)`);
const kod = await host.ev(`document.querySelector('.sj-kod-nr').textContent`);
console.log("kod sesji:", kod);

// QR: odczyt wbudowanym BarcodeDetector (jeśli jest) — sprawdza, że koder QR jest poprawny
const qr = await host.ev(`(async () => {
  if (!('BarcodeDetector' in window)) return 'brak BarcodeDetector';
  const out = [];
  for (const txt of [document.querySelector('.sj-link').href, 'https://spiewnik.zdanowicz.dev/koledy/#s=4821', 'x', 'https://spiewnik.zdanowicz.dev/18-nadii/#s=1234&jakis-dluzszy-tekst-do-wersji-5-i-6-' + 'z'.repeat(20)]) {
    const M = SesjaQR.koduj(txt), n = M.length, k = 8, q = 4;
    const c = document.createElement('canvas'); c.width = c.height = (n + 2 * q) * k; const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (M[y][x]) g.fillRect((x + q) * k, (y + q) * k, k, k);
    const r = await new BarcodeDetector({ formats: ['qr_code'] }).detect(c);
    out.push({ ok: !!r[0] && r[0].rawValue === txt, len: txt.length, wersja: (n - 17) / 4 });
  }
  return out;
})()`);
console.log("QR:", JSON.stringify(qr));

// uczestnicy: Ania z zegarem przesuniętym o +4 s (test szacowania przesunięcia), Kuba bez
const ania = await page(BASE + "?skew=4000#s=" + kod, "ania");
const kuba = await page(BASE + "?skew=-2500#s=" + kod, "kuba");
for (const [p, n] of [[ania, "Ania"], [kuba, "Kuba"]]) {
  await until(p, `!!document.querySelector('#sj-kod') && document.querySelector('#sj-kod').value === '${kod}'`);
  await p.ev(setVal("#sj-imie", n));
}
await ania.shot("02-uczestnik-dolacz.png");
for (const p of [ania, kuba]) {
  await p.ev(click(".sj-glowny", "Dołącz"));
  await until(p, `document.body.classList.contains('sj-uczestnik')`);
}
// Ania: nuty, bas; Kuba: tekst
await sleep(300);
await host.ev(click(".sj-ib-mala", "Zmień utwór"));
await host.ev(click(".sj-wybor-poz", "2Cicha noc♪"));
await until(ania, `Spiewnik.currentSong() === 2`);
await ania.ev(click(".stub-player .iconbtn", "nuty"));
await ania.ev(click(".stub-player .iconbtn", "bas"));
await kuba.ev(click(".stub-player .iconbtn", "tekst"));
await until(host, `document.querySelectorAll('.sj-osoba').length === 2 && /bas/.test(document.querySelector('.sj-lista').textContent) && /tekst/.test(document.querySelector('.sj-lista').textContent)`, 6000);
const off = await Promise.all([ania, kuba].map((p) => p.ev(`(() => { const d = Date.now() - (performance.timeOrigin + performance.now()); return Math.round(d); })()`)));
console.log("sztuczne przesunięcie zegarów uczestników [ms]:", off.join(", "));

// --- start z odliczaniem ---
let t0 = await host.ev(`performance.timeOrigin + performance.now()`);
await host.ev(click(".sj-graj"));
await sleep(700);
await host.shot("03-host-odliczanie.png");
await ania.shot("04-uczestnik-odliczanie.png");
await until(host, `Spiewnik.state().playing`, 5000);
await until(ania, `Spiewnik.state().playing`, 5000);
await reakcja("start (po odliczaniu)", [host, ania, kuba], "x.playing", t0);
await sleep(1500);
await porownaj("gra 1,5 s po starcie", [host, ania, kuba]);
await sleep(1200);
await host.shot("05-host-panel-gra.png");
await ania.shot("06-uczestnik-nuty-bas.png");
await kuba.shot("07-uczestnik-tekst.png");

// --- pauza ---
t0 = await host.ev(`performance.timeOrigin + performance.now()`);
await host.ev(click(".sj-graj"));
await until(ania, `!Spiewnik.state().playing`); await until(kuba, `!Spiewnik.state().playing`);
await sleep(200);
await reakcja("pauza", [host, ania, kuba], "!x.playing", t0);
await porownaj("po pauzie (pozycja stop)", [host, ania, kuba]);

// --- wznowienie bez odliczania ---
await host.ev(`(document.querySelector('.sj-check input').click(), true)`);
t0 = await host.ev(`performance.timeOrigin + performance.now()`);
await host.ev(click(".sj-graj"));
await until(kuba, `Spiewnik.state().playing`, 3000);
await sleep(100);
await reakcja("wznowienie (bez odliczania, start za 300 ms)", [host, ania, kuba], "x.playing", t0);
await sleep(1000);
await porownaj("gra po wznowieniu", [host, ania, kuba]);

// --- przewinięcie: zwrotka 2 w trakcie grania ---
t0 = await host.ev(`performance.timeOrigin + performance.now()`);
await host.ev(click(".sj-chip", "2"));
await until(kuba, `Spiewnik.state().t > 130`, 3000);
await reakcja("skok do zwrotki 2 (seek)", [host, ania, kuba], "x.t > 130", t0);
await sleep(500);
await porownaj("po skoku", [host, ania, kuba]);

// --- zmiana tempa w trakcie ---
await host.ev(click(".sj-ib", "Tempo"));
await host.ev(click(".sj-chip", "+5"));
await sleep(1000);
await porownaj("po zmianie tempa (+5)", [host, ania, kuba]);

// --- transpozycja ---
await host.ev(click(".sj-chip", "+½"));
await sleep(300);
console.log("transpozycja:", (await Promise.all([host, ania, kuba].map((p) => p.ev(`Spiewnik.state().transpose`)))).join("/"));

// --- natywny przycisk app.js u prowadzącego (pauza z odtwarzacza, nie z panelu) ---
await host.ev(click(".sj-ib", "‹ Utwór"));
t0 = await host.ev(`performance.timeOrigin + performance.now()`);
await host.ev(`(Spiewnik.pause(), true)`);
await until(ania, `!Spiewnik.state().playing`, 3000);
await sleep(100);
await reakcja("pauza natywna (Spiewnik.pause u prowadzącego)", [host, ania, kuba], "!x.playing", t0);
await porownaj("po natywnej pauzie", [host, ania, kuba]);
await host.shot("08-host-utwor-z-pigulka.png");

// --- zmiana utworu (następny) ---
await host.ev(click(".sj-pill"));
t0 = await host.ev(`performance.timeOrigin + performance.now()`);
await host.ev(click(".sj-ib", "Następny utwór"));
await until(kuba, `Spiewnik.currentSong() === 3`, 3000); await until(ania, `Spiewnik.currentSong() === 3`, 3000);
await reakcja("zmiana utworu (2 → 3)", [host, ania, kuba], "x.nr === 3", t0);
await host.ev(click(".sj-graj"));
await sleep(1500);
await porownaj("nowy utwór gra", [host, ania, kuba]);

// --- spóźniony uczestnik (przeładowanie strony Kuby: wznawia sesję z sessionStorage) ---
await kuba.reload(BASE + "?skew=-2500");
await until(kuba, `document.body.classList.contains('sj-uczestnik') && Spiewnik.state().playing`, 5000);
await sleep(800);
await porownaj("Kuba po przeładowaniu strony", [host, ania, kuba]);
await host.shot("09-host-panel-koniec.png");
await kuba.shot("10-uczestnik-po-przeladowaniu.png");

// --- koniec sesji ---
await host.ev(`(window.confirm = () => true, true)`);
await host.ev(click(".sj-ib", "Zakończ"));
await until(ania, `!document.body.classList.contains('sj-uczestnik')`, 3000);
await ania.shot("11-uczestnik-koniec.png");
console.log("po zakończeniu: uczestnicy wyszli z trybu zdalnego:", await ania.ev(`!document.body.classList.contains('remote')`), await kuba.ev(`!document.body.classList.contains('remote')`));
for (const p of [host, ania, kuba]) if (p.logs.length) console.log(p.name, "konsola:", p.logs.slice(0, 10));
process.exit(0);
