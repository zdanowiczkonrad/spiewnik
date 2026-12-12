package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// zegar — sterowany czas do testów wygasania.
type zegar struct {
	mu sync.Mutex
	t  time.Time
}

func (z *zegar) teraz() time.Time { z.mu.Lock(); defer z.mu.Unlock(); return z.t }
func (z *zegar) przesun(d time.Duration) {
	z.mu.Lock()
	z.t = z.t.Add(d)
	z.mu.Unlock()
}

type srodowisko struct {
	t   *testing.T
	s   *Serwer
	ts  *httptest.Server
	zeg *zegar
}

func nowe(t *testing.T, k Konfig) *srodowisko {
	t.Helper()
	z := &zegar{t: time.Date(2026, 12, 24, 20, 0, 0, 0, time.UTC)}
	if k.Teraz == nil {
		k.Teraz = z.teraz
	}
	s := Nowy(k)
	ts := httptest.NewServer(s)
	t.Cleanup(func() { s.Zatrzymaj(); ts.Close() })
	return &srodowisko{t: t, s: s, ts: ts, zeg: z}
}

func (e *srodowisko) zadanie(metoda, sciezka, cialo string, naglowki ...string) (*http.Response, string) {
	e.t.Helper()
	req, err := http.NewRequest(metoda, e.ts.URL+sciezka, strings.NewReader(cialo))
	if err != nil {
		e.t.Fatal(err)
	}
	if cialo != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for i := 0; i+1 < len(naglowki); i += 2 {
		req.Header.Set(naglowki[i], naglowki[i+1])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	return res, string(b)
}

func (e *srodowisko) utworz() (kod, token string) {
	e.t.Helper()
	res, body := e.zadanie("POST", "/api/sesja", `{"name":"Gospodarz"}`)
	if res.StatusCode != http.StatusCreated {
		e.t.Fatalf("utwórz: %d %s", res.StatusCode, body)
	}
	var v struct{ Code, Token, Host string }
	if err := json.Unmarshal([]byte(body), &v); err != nil {
		e.t.Fatal(err)
	}
	if len(v.Code) != 4 || len(v.Token) != 64 || v.Host != "Gospodarz" {
		e.t.Fatalf("utwórz: %+v", v)
	}
	return v.Code, v.Token
}

func (e *srodowisko) dolacz(kod, imie string) string {
	e.t.Helper()
	res, body := e.zadanie("POST", "/api/sesja/"+kod+"/dolacz", `{"name":"`+imie+`"}`)
	if res.StatusCode != http.StatusCreated {
		e.t.Fatalf("dołącz: %d %s", res.StatusCode, body)
	}
	var v struct {
		ID string
		N  int
	}
	_ = json.Unmarshal([]byte(body), &v)
	if len(v.ID) != 32 || v.N < 1 {
		e.t.Fatalf("dołącz: %s", body)
	}
	return v.ID
}

type ev struct{ nazwa, dane string }

// strumien otwiera SSE i zwraca kanał zdarzeń.
func (e *srodowisko) strumien(kod string, naglowki ...string) (<-chan ev, func()) {
	e.t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "GET", e.ts.URL+"/api/sesja/"+kod+"/zdarzenia", nil)
	for i := 0; i+1 < len(naglowki); i += 2 {
		req.Header.Set(naglowki[i], naglowki[i+1])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		cancel()
		e.t.Fatal(err)
	}
	if res.StatusCode != 200 {
		cancel()
		e.t.Fatalf("strumień: %d", res.StatusCode)
	}
	if ct := res.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		e.t.Fatalf("Content-Type %q", ct)
	}
	ch := make(chan ev, 64)
	go func() {
		defer close(ch)
		defer res.Body.Close()
		sc := bufio.NewScanner(res.Body)
		var cur ev
		for sc.Scan() {
			l := sc.Text()
			switch {
			case strings.HasPrefix(l, "event: "):
				cur.nazwa = l[7:]
			case strings.HasPrefix(l, "data: "):
				cur.dane = l[6:]
			case l == "" && cur.nazwa != "":
				ch <- cur
				cur = ev{}
			}
		}
	}()
	return ch, cancel
}

func czekaj(t *testing.T, ch <-chan ev, nazwa string) ev {
	t.Helper()
	tm := time.After(3 * time.Second)
	for {
		select {
		case e, ok := <-ch:
			if !ok {
				t.Fatalf("strumień zamknięty, czekano na %q", nazwa)
			}
			if e.nazwa == nazwa {
				return e
			}
		case <-tm:
			t.Fatalf("brak zdarzenia %q", nazwa)
		}
	}
}

func TestCzas(t *testing.T) {
	e := nowe(t, Konfig{})
	res, body := e.zadanie("GET", "/api/czas", "")
	if res.StatusCode != 200 || !strings.Contains(body, `"now":`) {
		t.Fatalf("%d %s", res.StatusCode, body)
	}
	var v struct{ Now int64 }
	_ = json.Unmarshal([]byte(body), &v)
	if v.Now != e.zeg.teraz().UnixMilli() {
		t.Fatalf("now = %d", v.Now)
	}
	if res.Header.Get("Cache-Control") != "no-store" {
		t.Fatal("brak no-store")
	}
}

func TestUtworzDolaczRozglos(t *testing.T) {
	e := nowe(t, Konfig{})
	kod, token := e.utworz()
	auth := "Bearer " + token

	host, stopH := e.strumien(kod, "Authorization", auth)
	defer stopH()
	czekaj(t, host, "hello")
	if p := czekaj(t, host, "participants"); p.dane != "[]" {
		t.Fatalf("pusta lista: %s", p.dane)
	}

	ania := e.dolacz(kod, "Ania")
	kuba := e.dolacz(kod, "  Kuba\\u0007 ")
	czekaj(t, host, "participants")

	sa, stopA := e.strumien(kod, "X-Uczestnik", ania)
	defer stopA()
	sk, stopK := e.strumien(kod, "X-Uczestnik", kuba)
	defer stopK()
	if h := czekaj(t, sa, "hello"); !strings.Contains(h.dane, `"host":"Gospodarz"`) {
		t.Fatalf("hello: %s", h.dane)
	}
	czekaj(t, sk, "hello")

	// widok uczestnika → lista u prowadzącego
	res, _ := e.zadanie("POST", "/api/sesja/"+kod+"/widok", `{"view":"nuty","voice":"bas","latency":18}`, "X-Uczestnik", kuba)
	if res.StatusCode != http.StatusNoContent {
		t.Fatalf("widok: %d", res.StatusCode)
	}
	for {
		p := czekaj(t, host, "participants")
		var l []Uczestnik
		_ = json.Unmarshal([]byte(p.dane), &l)
		if len(l) == 2 && l[1].Voice == "bas" {
			if l[0].Name != "Ania" || l[1].Name != "Kuba" || l[1].View != "nuty" || l[1].Latency != 18 || !l[1].Online {
				t.Fatalf("lista: %s", p.dane)
			}
			break
		}
	}

	// stan od prowadzącego → wszyscy
	at := e.zeg.teraz().UnixMilli() + 500
	st := `{"nr":3,"verse":2,"transpose":-2,"tempo":50,"state":"playing","t":12,"at":` + itoa(at) + `,"countIn":true,"path":"/koledy/"}`
	res, body := e.zadanie("POST", "/api/sesja/"+kod+"/stan", st, "Authorization", auth)
	if res.StatusCode != 200 || !strings.Contains(body, `"seq":1`) {
		t.Fatalf("stan: %d %s", res.StatusCode, body)
	}
	for _, ch := range []<-chan ev{host, sa, sk} {
		var s Stan
		_ = json.Unmarshal([]byte(czekaj(t, ch, "state").dane), &s)
		if s.Nr != 3 || s.Verse != 2 || s.Transpose != -2 || s.State != "playing" || s.T != 12 || s.At != at || !s.CountIn || s.Seq != 1 || s.Path != "/koledy/" {
			t.Fatalf("stan: %+v", s)
		}
	}

	// spóźniony uczestnik dostaje ostatni stan od razu
	ola := e.dolacz(kod, "Ola")
	so, stopO := e.strumien(kod, "X-Uczestnik", ola)
	defer stopO()
	if s := czekaj(t, so, "state"); !strings.Contains(s.dane, `"seq":1`) {
		t.Fatalf("spóźniony: %s", s.dane)
	}

	// opuszczenie
	res, _ = e.zadanie("POST", "/api/sesja/"+kod+"/opusc", "", "X-Uczestnik", ola)
	if res.StatusCode != http.StatusNoContent {
		t.Fatalf("opuść: %d", res.StatusCode)
	}

	// koniec sesji → „end” u wszystkich, sesja znika
	res, _ = e.zadanie("POST", "/api/sesja/"+kod+"/koniec", "", "Authorization", auth)
	if res.StatusCode != http.StatusNoContent {
		t.Fatalf("koniec: %d", res.StatusCode)
	}
	czekaj(t, sa, "end")
	czekaj(t, host, "end")
	if e.s.Liczba() != 0 {
		t.Fatal("sesja nie usunięta")
	}
	if res, _ := e.zadanie("POST", "/api/sesja/"+kod+"/dolacz", `{"name":"X"}`); res.StatusCode != 404 {
		t.Fatalf("po końcu: %d", res.StatusCode)
	}
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestAutoryzacja(t *testing.T) {
	e := nowe(t, Konfig{})
	kod, token := e.utworz()
	kod2, _ := e.utworz()
	st := `{"nr":1,"verse":1,"tempo":60,"state":"paused","t":0}`
	przypadki := []struct {
		nazwa, sciezka string
		nagl           []string
		chce           int
	}{
		{"bez tokenu", "/api/sesja/" + kod + "/stan", nil, 401},
		{"zły token", "/api/sesja/" + kod + "/stan", []string{"Authorization", "Bearer " + strings.Repeat("0", 64)}, 401},
		{"token innej sesji", "/api/sesja/" + kod2 + "/stan", []string{"Authorization", "Bearer " + token}, 401},
		{"bez Bearer", "/api/sesja/" + kod + "/stan", []string{"Authorization", token}, 401},
		{"dobry token", "/api/sesja/" + kod + "/stan", []string{"Authorization", "Bearer " + token}, 200},
		{"koniec bez tokenu", "/api/sesja/" + kod + "/koniec", nil, 401},
		{"nieznana sesja", "/api/sesja/0000/stan", []string{"Authorization", "Bearer " + token}, 404},
	}
	for _, p := range przypadki {
		cialo := st
		if strings.HasSuffix(p.sciezka, "koniec") {
			cialo = ""
		}
		res, _ := e.zadanie("POST", p.sciezka, cialo, p.nagl...)
		if res.StatusCode != p.chce {
			t.Errorf("%s: %d, chcę %d", p.nazwa, res.StatusCode, p.chce)
		}
	}
	// strumień: zły token prowadzącego / nieznany uczestnik / brak tożsamości
	for _, n := range [][]string{{"Authorization", "Bearer zly"}, {"X-Uczestnik", "nieznany"}, nil} {
		res, _ := e.zadanie("GET", "/api/sesja/"+kod+"/zdarzenia", "", n...)
		if res.StatusCode == 200 {
			t.Errorf("strumień %v: 200", n)
		}
	}
	// widok bez identyfikatora uczestnika
	if res, _ := e.zadanie("POST", "/api/sesja/"+kod+"/widok", `{"view":"x"}`); res.StatusCode != 404 {
		t.Errorf("widok bez id: %d", res.StatusCode)
	}
}

func TestWalidacja(t *testing.T) {
	e := nowe(t, Konfig{})
	kod, token := e.utworz()
	auth := []string{"Authorization", "Bearer " + token}
	teraz := e.zeg.teraz().UnixMilli()
	zle := []string{
		`{"nr":1,"state":"rewind","tempo":60}`,
		`{"nr":-1,"state":"paused"}`,
		`{"nr":1,"state":"paused","transpose":40}`,
		`{"nr":1,"state":"paused","tempo":9000}`,
		`{"nr":1,"state":"paused","t":-5}`,
		`{"nr":1,"state":"paused","path":"https://zly.example/"}`,
		`{"nr":1,"state":"paused","path":"//zly.example/"}`,
		`{"nr":1,"state":"paused","path":"/a/../b"}`,
		`{"nr":1,"state":"paused","at":` + itoa(teraz+3_600_000) + `}`,
		`nie json`,
	}
	for _, b := range zle {
		if res, _ := e.zadanie("POST", "/api/sesja/"+kod+"/stan", b, auth...); res.StatusCode != 400 {
			t.Errorf("%s: %d", b, res.StatusCode)
		}
	}
	// za duże ciało
	duze := `{"name":"` + strings.Repeat("a", 5000) + `"}`
	if res, _ := e.zadanie("POST", "/api/sesja/"+kod+"/dolacz", duze); res.StatusCode != 413 {
		t.Errorf("duże ciało: %d", res.StatusCode)
	}
	// puste imię
	if res, _ := e.zadanie("POST", "/api/sesja/"+kod+"/dolacz", `{"name":"  "}`); res.StatusCode != 400 {
		t.Errorf("puste imię: %d", res.StatusCode)
	}
	// at = 0 → serwer wstawia swój czas
	res, _ := e.zadanie("POST", "/api/sesja/"+kod+"/stan", `{"nr":1,"state":"paused","tempo":60}`, auth...)
	if res.StatusCode != 200 {
		t.Fatalf("stan: %d", res.StatusCode)
	}
	id := e.dolacz(kod, strings.Repeat("ż", 100))
	ch, stop := e.strumien(kod, "X-Uczestnik", id)
	defer stop()
	var s Stan
	_ = json.Unmarshal([]byte(czekaj(t, ch, "state").dane), &s)
	if s.At != teraz {
		t.Errorf("at = %d, chcę %d", s.At, teraz)
	}
}

func TestLimity(t *testing.T) {
	e := nowe(t, Konfig{MaxSesji: 2, MaxUczestnikow: 3})
	kod, _ := e.utworz()
	e.utworz()
	if res, _ := e.zadanie("POST", "/api/sesja", `{}`); res.StatusCode != 503 {
		t.Errorf("limit sesji: %d", res.StatusCode)
	}
	for i := 0; i < 3; i++ {
		e.dolacz(kod, "U")
	}
	if res, _ := e.zadanie("POST", "/api/sesja/"+kod+"/dolacz", `{"name":"za dużo"}`); res.StatusCode != 409 {
		t.Errorf("limit uczestników: %d", res.StatusCode)
	}
}

func TestWygasanie(t *testing.T) {
	e := nowe(t, Konfig{})
	kod, token := e.utworz()
	stary, _ := e.utworz()
	id := e.dolacz(kod, "Ania")
	_ = e.dolacz(kod, "Bez strumienia")
	ch, stop := e.strumien(kod, "X-Uczestnik", id)
	defer stop()
	czekaj(t, ch, "hello")

	// po 3 min: uczestnik bez strumienia usunięty, z otwartym strumieniem zostaje
	e.zeg.przesun(3 * time.Minute)
	e.s.Sprzataj()
	host, stopH := e.strumien(kod, "Authorization", "Bearer "+token)
	defer stopH()
	var l []Uczestnik
	_ = json.Unmarshal([]byte(czekaj(t, host, "participants").dane), &l)
	if len(l) != 1 || l[0].Name != "Ania" {
		t.Fatalf("po sprzątaniu: %+v", l)
	}

	// aktywność odświeża tylko pierwszą sesję; po 6 h bezczynności druga znika
	e.zeg.przesun(5 * time.Hour)
	e.zadanie("POST", "/api/sesja/"+kod+"/widok", `{"view":"tekst"}`, "X-Uczestnik", id)
	e.zeg.przesun(90 * time.Minute)
	e.s.Sprzataj()
	if e.s.Liczba() != 1 {
		t.Fatalf("sesji: %d", e.s.Liczba())
	}
	if res, _ := e.zadanie("POST", "/api/sesja/"+stary+"/dolacz", `{"name":"X"}`); res.StatusCode != 404 {
		t.Fatalf("wygasła sesja: %d", res.StatusCode)
	}
	e.zeg.przesun(6*time.Hour + time.Second)
	e.s.Sprzataj()
	czekaj(t, ch, "end")
	if e.s.Liczba() != 0 {
		t.Fatal("sesja nie wygasła")
	}
}

func TestCORS(t *testing.T) {
	e := nowe(t, Konfig{})
	pre := func(origin string) *http.Response {
		res, _ := e.zadanie("OPTIONS", "/api/sesja", "", "Origin", origin,
			"Access-Control-Request-Method", "POST", "Access-Control-Request-Headers", "content-type")
		return res
	}
	for _, o := range []string{"https://spiewnik.zdanowicz.dev", "https://koledy.zdanowicz.dev"} {
		res := pre(o)
		if res.StatusCode != 204 || res.Header.Get("Access-Control-Allow-Origin") != o ||
			!strings.Contains(res.Header.Get("Access-Control-Allow-Headers"), "Authorization") {
			t.Errorf("%s: %d %v", o, res.StatusCode, res.Header)
		}
		r2, _ := e.zadanie("GET", "/api/czas", "", "Origin", o)
		if r2.Header.Get("Access-Control-Allow-Origin") != o {
			t.Errorf("%s GET: brak ACAO", o)
		}
	}
	for _, o := range []string{"https://evil.example", "http://spiewnik.zdanowicz.dev", "http://localhost:8000", "null"} {
		if res := pre(o); res.StatusCode != 403 || res.Header.Get("Access-Control-Allow-Origin") != "" {
			t.Errorf("%s: %d", o, res.StatusCode)
		}
		if res, _ := e.zadanie("POST", "/api/sesja", `{}`, "Origin", o); res.StatusCode != 403 {
			t.Errorf("%s POST: %d", o, res.StatusCode)
		}
	}
	// tryb dev: localhost dopuszczony, obce dalej nie
	d := nowe(t, Konfig{Dev: true})
	for o, chce := range map[string]int{"http://localhost:8000": 204, "http://127.0.0.1:5500": 204,
		"https://localhost.evil.example": 403, "http://localhost.evil.example:80": 403} {
		res, _ := d.zadanie("OPTIONS", "/api/sesja", "", "Origin", o)
		if res.StatusCode != chce {
			t.Errorf("dev %s: %d, chcę %d", o, res.StatusCode, chce)
		}
	}
}

func TestOdlaczenieUczestnika(t *testing.T) {
	e := nowe(t, Konfig{})
	kod, token := e.utworz()
	host, stopH := e.strumien(kod, "Authorization", "Bearer "+token)
	defer stopH()
	id := e.dolacz(kod, "Ania")
	ch, stop := e.strumien(kod, "X-Uczestnik", id)
	czekaj(t, ch, "hello")
	online := func(chce bool) {
		t.Helper()
		for {
			var l []Uczestnik
			_ = json.Unmarshal([]byte(czekaj(t, host, "participants").dane), &l)
			if len(l) == 1 && l[0].Online == chce {
				return
			}
		}
	}
	online(true)
	stop()
	online(false)
}
