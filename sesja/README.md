# sesja — serwer wspólnego grania

Mały serwer (Go, tylko biblioteka standardowa) dla przycisku **„Razem”** na stronie śpiewnika.
Prowadzący zakłada sesję i dostaje 4-cyfrowy kod, link `…/#s=KOD` i kod QR; uczestnicy dołączają
kodem, bez konta. Prowadzący wybiera utwór, zwrotkę, tonację, tempo, gra/pauzuje/zatrzymuje;
odtwarzacze uczestników podążają, a widok (tekst / chwyty / nuty, głos, A±, dźwięk) każdy wybiera sam.

**Synchronizacja poleceniami, nie dźwiękiem.** Prowadzący wysyła stan
`{nr, verse, transpose, tempo, state: playing|paused|stopped, t, at, countIn, path}`, gdzie `at` to
czas serwera (ms), w którym odtwarzacz jest w pozycji `t` (start planowany ~300 ms naprzód, plus
jeden takt przy odliczaniu). Klient szacuje przesunięcie zegara względem serwera (kilka pomiarów
`GET /api/czas`, wybór najkrótszego RTT — jak w NTP) i sam liczy `t = t_at + (teraz − at) / msNaJednostkę`;
co 0,5 s poprawia dryf większy niż 60 ms.

Strona: `web/sesja.js` + `web/sesja.css` (korzystają tylko z `window.Spiewnik`, kontrakt w app.js).
Adres serwera bierze z `<meta name="sesja-url">` (szablon w `zrodla/site.py`, stała `SESJA_URL`
albo zmienna środowiskowa przy budowaniu). Pusty adres = przycisk „Razem” ukryty.

## Uruchomienie lokalne

```bash
cd sesja
go test ./...                 # testy (httptest: tworzenie, dołączanie, rozgłaszanie, wygasanie, autoryzacja, CORS)
go run . -dev                 # 127.0.0.1:8090; -dev dopuszcza originy http://localhost:* i http://127.0.0.1:*
```

Strona do ręcznych testów z atrapą `window.Spiewnik` (nie trafia do `docs/`):

```bash
python3 -m http.server 8000 --bind 127.0.0.1      # z katalogu głównego repo
open "http://localhost:8000/sesja/dev/"             # prowadzący: „Razem” → „Zacznij nową sesję”
open "http://localhost:8000/sesja/dev/?skew=4000#s=KOD"   # uczestnik (skew = sztucznie przesunięty zegar)
```

Test end-to-end w headless Chrome (prowadzący + 2 uczestników, pomiar rozjazdu): `sesja/dev/e2e.mjs`
na atrapie strony, `sesja/dev/e2e-strona.mjs` na prawdziwym `docs/` (instrukcje w nagłówkach plików).

Flagi: `-addr` (domyślnie `127.0.0.1:8090`), `-origins` (po przecinku; domyślnie
`https://spiewnik.zdanowicz.dev,https://koledy.zdanowicz.dev`), `-dev`, `-max-sesji` (500),
`-max-uczestnikow` (60).

## API

| Metoda i ścieżka | Kto | Ciało → odpowiedź |
|---|---|---|
| `GET /api/czas` | każdy | → `{"now": ms}` |
| `GET /api/zdrowie` | proxy / monitoring | → `ok` |
| `POST /api/sesja` | prowadzący | `{"name"}` → 201 `{"code","token","host"}` |
| `POST /api/sesja/{kod}/stan` | prowadzący (`Authorization: Bearer token`) | stan → `{"seq"}`; rozgłaszany jako `state` |
| `POST /api/sesja/{kod}/koniec` | prowadzący | → 204; wszyscy dostają `end` |
| `POST /api/sesja/{kod}/dolacz` | uczestnik | `{"name"}` → 201 `{"id","n","host"}` |
| `POST /api/sesja/{kod}/widok` | uczestnik (`X-Uczestnik: id`) | `{"view","voice","latency"}` → 204 |
| `POST /api/sesja/{kod}/opusc` | uczestnik | → 204 |
| `GET /api/sesja/{kod}/zdarzenia` | prowadzący albo uczestnik (nagłówki jak wyżej) | SSE: `hello`, `state`, `participants` (tylko prowadzący), `end`; `: ping` co 15 s |

Strona czyta SSE przez `fetch` (a nie `EventSource`), żeby token szedł w nagłówku, nie w URL-u
(adresy trafiają do logów proxy).

Zabezpieczenia i limity: sesje tylko w pamięci (restart serwera = koniec sesji, prowadzący
i uczestnicy dostają komunikat; zerwane połączenie bez restartu wznawia się samo); sesja bez poleceń przez 6 h jest usuwana, uczestnik bez
otwartego strumienia przez 2 min też; najwyżej 500 sesji, 60 uczestników w sesji, 8 strumieni na
osobę, ciało żądania ≤ 4 KiB, imię ≤ 40 znaków (bez znaków sterujących); token prowadzącego
(256 bitów) porównywany w stałym czasie; CORS tylko dla stron śpiewnika (inne originy dostają 403);
`path` w stanie to wyłącznie ścieżka tej samej domeny (uczestnik na innym śpiewniku jest tam
przenoszony). Serwer nie loguje tokenów, identyfikatorów ani imion (żadnego logu dostępu).
Kod ma tylko 4 cyfry — do zgadnięcia przy dużej liczbie prób; jeśli to kiedyś będzie problem,
limit prób dołączenia na IP trzeba zrobić w reverse proxy (serwer widzi tylko adres proxy).

## Wdrożenie (Mac mini za reverse proxy) — do zrobienia przez właściciela

1. Zbuduj: `cd sesja && go build -o /usr/local/bin/spiewnik-sesja .`
2. Uruchamiaj stale (launchd, `~/Library/LaunchAgents/dev.zdanowicz.spiewnik-sesja.plist`):
   `ProgramArguments` = `/usr/local/bin/spiewnik-sesja -addr 127.0.0.1:8090`, `KeepAlive` = true,
   `RunAtLoad` = true; potem `launchctl load …`. Bez `-dev` w produkcji.
3. Reverse proxy: osobna nazwa (np. `spiewnik-api.zdanowicz.dev`) z TLS → `127.0.0.1:8090`. Dla SSE
   **wyłącz buforowanie odpowiedzi** (Caddy: `reverse_proxy 127.0.0.1:8090 { flush_interval -1 }`;
   nginx: `proxy_buffering off; proxy_read_timeout 1h;` — serwer i tak wysyła `X-Accel-Buffering: no`)
   i nie skracaj czasu bezczynności połączeń poniżej ~1 min (ping co 15 s). Włącz HTTP/2 —
   przy HTTP/1.1 przeglądarka trzyma najwyżej 6 połączeń na domenę, a każda otwarta karta z sesją
   zajmuje jedno na stałe. Nie włączaj logowania ciał żądań; logi adresów są bezpieczne (bez tokenów).
4. W `zrodla/site.py` ustaw `SESJA_URL = "https://spiewnik-api.zdanowicz.dev"` (albo buduj z
   `SESJA_URL=… python3 site.py`), przebuduj stronę i opublikuj `docs/`. Dopiero wtedy pojawi się
   przycisk „Razem”.
5. Sprawdź: `curl https://spiewnik-api.zdanowicz.dev/api/zdrowie` → `ok`; na telefonie „Razem” →
   „Zacznij nową sesję”, na drugim urządzeniu zeskanuj QR.

## Produkcja (Mini)

Działa jako aplikacja `sesja` platformy zdanowicz-dev/apps-platform: kontener `sesja-web` (obraz z `sesja/Dockerfile`),
Caddy `platform/caddy/sites/sesja.caddy`, publicznie `https://spiewnik-api.zdanowicz.dev` (trasa `*.zdanowicz.dev` tunelu Cloudflare).
Nowa wersja: `~/zdanowicz/apps-platform/scripts/deploy-app.sh sesja <sha> <checkout>/sesja`, potem przeładowanie Caddy
tylko przy zmianie vhosta. Strona czyta adres z `SESJA_URL` w `zrodla/site.py`.
