// Serwer wspólnego grania: sesje w pamięci, zdarzenia przez SSE, polecenia przez POST.
//
// Synchronizacja jest poleceniami, nie dźwiękiem: prowadzący wysyła stan odtwarzacza
// {nr, verse, transpose, tempo, state, t, at}, gdzie `at` to czas serwera (ms), w którym
// odtwarzacz był (albo będzie) w pozycji `t`. Uczestnicy szacują przesunięcie swojego zegara
// względem serwera (GET /api/czas, kilka pomiarów jak w NTP) i liczą pozycję sami.
//
// Serwer nie loguje tokenów, identyfikatorów ani imion.
package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// Konfig — limity i zachowanie serwera. Zerowe pola dostają wartości domyślne w Nowy.
type Konfig struct {
	Origins        []string      // dozwolone originy (dokładne porównanie)
	Dev            bool          // dodatkowo http://localhost:* i http://127.0.0.1:*
	MaxSesji       int           // ile sesji naraz
	MaxUczestnikow int           // ilu uczestników w jednej sesji
	Bezczynnosc    time.Duration // sesja bez poleceń dłużej niż tyle → usunięta
	Nieobecnosc    time.Duration // uczestnik bez otwartego strumienia dłużej niż tyle → usunięty
	Ping           time.Duration // co ile komentarz podtrzymujący w strumieniu SSE
	Teraz          func() time.Time
}

// DomyslneOriginy — strony śpiewnika (koledy.zdanowicz.dev przekierowuje na spiewnik…/koledy/).
var DomyslneOriginy = []string{"https://spiewnik.zdanowicz.dev", "https://koledy.zdanowicz.dev"}

const (
	maxBody      = 4 << 10
	maxImie      = 40
	maxPole      = 24
	maxStrumieni = 8 // strumieni na jednego uczestnika / na prowadzącego
	buforZdarzen = 32
)

// Stan odtwarzacza prowadzącego (nazwy pól jak w window.Spiewnik.state()).
type Stan struct {
	Nr        int     `json:"nr"`
	Verse     int     `json:"verse"`
	Transpose int     `json:"transpose"`
	Tempo     float64 `json:"tempo"`
	State     string  `json:"state"` // playing | paused | stopped
	T         float64 `json:"t"`     // jednostki od początku całości
	At        int64   `json:"at"`    // czas serwera (ms), w którym pozycja = T
	CountIn   bool    `json:"countIn"`
	Path      string  `json:"path,omitempty"` // ścieżka śpiewnika (kolekcji), np. /koledy/
	Seq       int64   `json:"seq"`            // nadaje serwer
}

// sciezkaRe — ścieżka na tej samej domenie (bez „//”, bez schematu), np. /koledy/.
var sciezkaRe = regexp.MustCompile(`^/(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]*$`)

func (s *Stan) sprawdz(teraz int64) error {
	switch {
	case s.Nr < 0 || s.Nr > 100000:
		return errors.New("nr")
	case s.Verse < 0 || s.Verse > 100:
		return errors.New("verse")
	case s.Transpose < -12 || s.Transpose > 12:
		return errors.New("transpose")
	case math.IsNaN(s.Tempo) || s.Tempo < 0 || s.Tempo > 400:
		return errors.New("tempo")
	case s.State != "playing" && s.State != "paused" && s.State != "stopped":
		return errors.New("state")
	case math.IsNaN(s.T) || s.T < 0 || s.T > 1e7:
		return errors.New("t")
	case s.Path != "" && (len(s.Path) > 128 || !sciezkaRe.MatchString(s.Path) || strings.Contains(s.Path, "..")):
		return errors.New("path")
	}
	if s.At == 0 {
		s.At = teraz
	}
	if d := s.At - teraz; d > 60_000 || d < -60_000 {
		return errors.New("at")
	}
	return nil
}

// Uczestnik — to, co widzi prowadzący na liście.
type Uczestnik struct {
	N       int    `json:"n"`
	Name    string `json:"name"`
	View    string `json:"view"`
	Voice   string `json:"voice"`
	Latency int    `json:"latency"` // ms, połowa najkrótszego pomiaru RTT
	Online  bool   `json:"online"`
}

type uczestnik struct {
	Uczestnik
	id         string
	strumienie int
	ostatnio   time.Time
}

type odbiorca struct {
	ch     chan []byte
	koniec chan struct{}
	once   sync.Once
	host   bool
	uid    string
}

func (o *odbiorca) zamknij() { o.once.Do(func() { close(o.koniec) }) }

type sesja struct {
	kod        string
	token      string
	prowadzacy string
	stan       *Stan
	seq        int64
	uczestnicy map[string]*uczestnik
	nastepnyN  int
	odbiorcy   map[*odbiorca]struct{}
	ostatnio   time.Time
}

// Serwer — wszystkie sesje w pamięci, jeden mutex (skala: kilka sesji, dziesiątki osób).
type Serwer struct {
	k      Konfig
	mu     sync.Mutex
	sesje  map[string]*sesja
	mux    *http.ServeMux
	stop   chan struct{}
	stopMu sync.Once
}

// Nowy tworzy serwer z konfiguracją (zera → domyślne).
func Nowy(k Konfig) *Serwer {
	if k.Origins == nil {
		k.Origins = DomyslneOriginy
	}
	if k.MaxSesji <= 0 {
		k.MaxSesji = 500
	}
	if k.MaxUczestnikow <= 0 {
		k.MaxUczestnikow = 60
	}
	if k.Bezczynnosc <= 0 {
		k.Bezczynnosc = 6 * time.Hour
	}
	if k.Nieobecnosc <= 0 {
		k.Nieobecnosc = 2 * time.Minute
	}
	if k.Ping <= 0 {
		k.Ping = 15 * time.Second
	}
	if k.Teraz == nil {
		k.Teraz = time.Now
	}
	s := &Serwer{k: k, sesje: map[string]*sesja{}, mux: http.NewServeMux(), stop: make(chan struct{})}
	s.mux.HandleFunc("GET /api/czas", s.czas)
	s.mux.HandleFunc("GET /api/zdrowie", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "ok") })
	s.mux.HandleFunc("POST /api/sesja", s.utworz)
	s.mux.HandleFunc("POST /api/sesja/{kod}/stan", s.ustawStan)
	s.mux.HandleFunc("POST /api/sesja/{kod}/dolacz", s.dolacz)
	s.mux.HandleFunc("POST /api/sesja/{kod}/widok", s.widok)
	s.mux.HandleFunc("POST /api/sesja/{kod}/opusc", s.opusc)
	s.mux.HandleFunc("POST /api/sesja/{kod}/koniec", s.zakoncz)
	s.mux.HandleFunc("GET /api/sesja/{kod}/zdarzenia", s.zdarzenia)
	return s
}

// Zatrzymaj kończy wszystkie strumienie (przy wyłączaniu serwera).
func (s *Serwer) Zatrzymaj() { s.stopMu.Do(func() { close(s.stop) }) }

func (s *Serwer) teraz() time.Time { return s.k.Teraz() }

// ---------- HTTP: CORS, nagłówki, JSON ----------

func (s *Serwer) originOK(o string) bool {
	for _, a := range s.k.Origins {
		if o == a {
			return true
		}
	}
	if s.k.Dev {
		u, err := url.Parse(o)
		if err == nil && u.Scheme == "http" && u.Path == "" &&
			(u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1") {
			return true
		}
	}
	return false
}

func (s *Serwer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "no-store")
	if o := r.Header.Get("Origin"); o != "" {
		h.Add("Vary", "Origin")
		if !s.originOK(o) {
			http.Error(w, "origin", http.StatusForbidden)
			return
		}
		h.Set("Access-Control-Allow-Origin", o)
		if r.Method == http.MethodOptions {
			h.Set("Access-Control-Allow-Methods", "GET, POST")
			h.Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Uczestnik")
			h.Set("Access-Control-Max-Age", "600")
			w.WriteHeader(http.StatusNoContent)
			return
		}
	}
	s.mux.ServeHTTP(w, r)
}

func wyslijJSON(w http.ResponseWriter, kod int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(kod)
	_ = json.NewEncoder(w).Encode(v)
}

func blad(w http.ResponseWriter, kod int, msg string) {
	wyslijJSON(w, kod, map[string]string{"error": msg})
}

func czytajJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			blad(w, http.StatusRequestEntityTooLarge, "za duże")
		} else {
			blad(w, http.StatusBadRequest, "zły JSON")
		}
		return false
	}
	return true
}

func losowyHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err) // crypto/rand nie zawodzi na wspieranych systemach
	}
	return hex.EncodeToString(b)
}

// czystyTekst — przycięty, bez znaków sterujących, najwyżej max runów.
func czystyTekst(t string, max int) string {
	t = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r == utf8.RuneError {
			return -1
		}
		return r
	}, t)
	t = strings.TrimSpace(t)
	if utf8.RuneCountInString(t) > max {
		t = strings.TrimSpace(string([]rune(t)[:max]))
	}
	return t
}

func tokenHosta(r *http.Request) string {
	a := r.Header.Get("Authorization")
	if strings.HasPrefix(a, "Bearer ") {
		return strings.TrimPrefix(a, "Bearer ")
	}
	return ""
}

func zgodny(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

// sesjaZ — sesja z {kod}; wywołujący trzyma s.mu.
func (s *Serwer) sesjaZ(w http.ResponseWriter, r *http.Request) *sesja {
	ss := s.sesje[r.PathValue("kod")]
	if ss == nil {
		blad(w, http.StatusNotFound, "nie ma takiej sesji")
	}
	return ss
}

// ---------- zdarzenia ----------

func zdarzenie(nazwa string, v any) []byte {
	b, _ := json.Marshal(v)
	return []byte("event: " + nazwa + "\ndata: " + string(b) + "\n\n")
}

// rozeslij — do wszystkich (albo tylko prowadzących); pełny bufor = odbiorca odłączony
// (klient połączy się ponownie i dostanie aktualny stan). Wywołujący trzyma s.mu.
func (s *Serwer) rozeslij(ss *sesja, msg []byte, tylkoHost bool) {
	for o := range ss.odbiorcy {
		if tylkoHost && !o.host {
			continue
		}
		select {
		case o.ch <- msg:
		default:
			o.zamknij()
		}
	}
}

func (ss *sesja) lista() []Uczestnik {
	out := make([]Uczestnik, 0, len(ss.uczestnicy))
	for _, u := range ss.uczestnicy {
		v := u.Uczestnik
		v.Online = u.strumienie > 0
		out = append(out, v)
	}
	// stała kolejność: wg numeru dołączenia
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j].N < out[j-1].N; j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	return out
}

func (s *Serwer) rozeslijListe(ss *sesja) {
	s.rozeslij(ss, zdarzenie("participants", ss.lista()), true)
}

// ---------- endpointy ----------

func (s *Serwer) czas(w http.ResponseWriter, _ *http.Request) {
	wyslijJSON(w, http.StatusOK, map[string]int64{"now": s.teraz().UnixMilli()})
}

func (s *Serwer) utworz(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if !czytajJSON(w, r, &req) {
		return
	}
	imie := czystyTekst(req.Name, maxImie)
	if imie == "" {
		imie = "prowadzący"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.sesje) >= s.k.MaxSesji {
		blad(w, http.StatusServiceUnavailable, "za dużo sesji")
		return
	}
	var kod string
	for {
		n, err := rand.Int(rand.Reader, big.NewInt(9000))
		if err != nil {
			blad(w, http.StatusInternalServerError, "los")
			return
		}
		kod = fmt.Sprintf("%04d", 1000+n.Int64())
		if s.sesje[kod] == nil {
			break
		}
	}
	ss := &sesja{kod: kod, token: losowyHex(32), prowadzacy: imie,
		uczestnicy: map[string]*uczestnik{}, odbiorcy: map[*odbiorca]struct{}{}, ostatnio: s.teraz()}
	s.sesje[kod] = ss
	wyslijJSON(w, http.StatusCreated, map[string]string{"code": kod, "token": ss.token, "host": imie})
}

func (s *Serwer) ustawStan(w http.ResponseWriter, r *http.Request) {
	var st Stan
	if !czytajJSON(w, r, &st) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ss := s.sesjaZ(w, r)
	if ss == nil {
		return
	}
	if !zgodny(tokenHosta(r), ss.token) {
		blad(w, http.StatusUnauthorized, "token")
		return
	}
	teraz := s.teraz()
	if err := st.sprawdz(teraz.UnixMilli()); err != nil {
		blad(w, http.StatusBadRequest, "pole "+err.Error())
		return
	}
	ss.seq++
	st.Seq = ss.seq
	ss.stan = &st
	ss.ostatnio = teraz
	s.rozeslij(ss, zdarzenie("state", st), false)
	wyslijJSON(w, http.StatusOK, map[string]int64{"seq": st.Seq})
}

func (s *Serwer) dolacz(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if !czytajJSON(w, r, &req) {
		return
	}
	imie := czystyTekst(req.Name, maxImie)
	if imie == "" {
		blad(w, http.StatusBadRequest, "imię")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ss := s.sesjaZ(w, r)
	if ss == nil {
		return
	}
	if len(ss.uczestnicy) >= s.k.MaxUczestnikow {
		blad(w, http.StatusConflict, "sesja pełna")
		return
	}
	ss.nastepnyN++
	u := &uczestnik{Uczestnik: Uczestnik{N: ss.nastepnyN, Name: imie}, id: losowyHex(16), ostatnio: s.teraz()}
	ss.uczestnicy[u.id] = u
	ss.ostatnio = u.ostatnio
	s.rozeslijListe(ss)
	wyslijJSON(w, http.StatusCreated, map[string]any{"id": u.id, "n": u.N, "host": ss.prowadzacy})
}

func (s *Serwer) uczestnikZ(w http.ResponseWriter, r *http.Request, ss *sesja) *uczestnik {
	u := ss.uczestnicy[r.Header.Get("X-Uczestnik")]
	if u == nil {
		blad(w, http.StatusNotFound, "nie ma takiego uczestnika")
	}
	return u
}

func (s *Serwer) widok(w http.ResponseWriter, r *http.Request) {
	var req struct {
		View    string `json:"view"`
		Voice   string `json:"voice"`
		Latency int    `json:"latency"`
	}
	if !czytajJSON(w, r, &req) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ss := s.sesjaZ(w, r)
	if ss == nil {
		return
	}
	u := s.uczestnikZ(w, r, ss)
	if u == nil {
		return
	}
	u.View = czystyTekst(req.View, maxPole)
	u.Voice = czystyTekst(req.Voice, maxPole)
	u.Latency = max(0, min(req.Latency, 60_000))
	u.ostatnio = s.teraz()
	ss.ostatnio = u.ostatnio
	s.rozeslijListe(ss)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Serwer) opusc(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ss := s.sesjaZ(w, r)
	if ss == nil {
		return
	}
	u := s.uczestnikZ(w, r, ss)
	if u == nil {
		return
	}
	delete(ss.uczestnicy, u.id)
	for o := range ss.odbiorcy {
		if o.uid == u.id {
			o.zamknij()
		}
	}
	ss.ostatnio = s.teraz()
	s.rozeslijListe(ss)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Serwer) zakoncz(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ss := s.sesjaZ(w, r)
	if ss == nil {
		return
	}
	if !zgodny(tokenHosta(r), ss.token) {
		blad(w, http.StatusUnauthorized, "token")
		return
	}
	s.usun(ss, "host")
	w.WriteHeader(http.StatusNoContent)
}

// usun — wysyła „end” i zamyka strumienie. Wywołujący trzyma s.mu.
func (s *Serwer) usun(ss *sesja, powod string) {
	msg := zdarzenie("end", map[string]string{"reason": powod})
	for o := range ss.odbiorcy {
		select {
		case o.ch <- msg:
		default:
		}
		o.zamknij()
	}
	delete(s.sesje, ss.kod)
}

func (s *Serwer) zdarzenia(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	o := &odbiorca{ch: make(chan []byte, buforZdarzen), koniec: make(chan struct{})}

	s.mu.Lock()
	ss := s.sesjaZ(w, r)
	if ss == nil {
		s.mu.Unlock()
		return
	}
	var u *uczestnik
	ile := 0
	if t := tokenHosta(r); t != "" {
		if !zgodny(t, ss.token) {
			s.mu.Unlock()
			blad(w, http.StatusUnauthorized, "token")
			return
		}
		o.host = true
		for x := range ss.odbiorcy {
			if x.host {
				ile++
			}
		}
	} else {
		if u = s.uczestnikZ(w, r, ss); u == nil {
			s.mu.Unlock()
			return
		}
		o.uid = u.id
		ile = u.strumienie
	}
	if ile >= maxStrumieni {
		s.mu.Unlock()
		blad(w, http.StatusTooManyRequests, "za dużo połączeń")
		return
	}
	ss.odbiorcy[o] = struct{}{}
	hello := map[string]any{"code": ss.kod, "host": ss.prowadzacy, "now": s.teraz().UnixMilli()}
	if u != nil {
		u.strumienie++
		hello["n"] = u.N
	}
	o.ch <- zdarzenie("hello", hello)
	if ss.stan != nil {
		o.ch <- zdarzenie("state", ss.stan)
	}
	if o.host {
		o.ch <- zdarzenie("participants", ss.lista())
	} else {
		s.rozeslijListe(ss)
	}
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		delete(ss.odbiorcy, o)
		if u != nil && ss.uczestnicy[u.id] == u {
			u.strumienie--
			u.ostatnio = s.teraz()
			if s.sesje[ss.kod] == ss {
				s.rozeslijListe(ss)
			}
		}
		s.mu.Unlock()
	}()

	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	h.Set("X-Accel-Buffering", "no") // nginx/caddy: bez buforowania
	w.WriteHeader(http.StatusOK)
	_ = rc.SetWriteDeadline(time.Time{})
	_ = rc.SetReadDeadline(time.Time{}) // ReadTimeout serwera nie może zerwać strumienia
	if _, err := w.Write([]byte("retry: 2000\n\n")); err != nil {
		return
	}
	_ = rc.Flush()

	ping := time.NewTicker(s.k.Ping)
	defer ping.Stop()
	for {
		select {
		case msg := <-o.ch:
			if _, err := w.Write(msg); err != nil {
				return
			}
			_ = rc.Flush()
		case <-ping.C:
			if _, err := w.Write([]byte(": ping\n\n")); err != nil {
				return
			}
			_ = rc.Flush()
		case <-o.koniec:
			// dopisz to, co już czeka (np. „end”), i zakończ
			for {
				select {
				case msg := <-o.ch:
					_, _ = w.Write(msg)
				default:
					_ = rc.Flush()
					return
				}
			}
		case <-r.Context().Done():
			return
		case <-s.stop:
			return
		}
	}
}

// Sprzataj usuwa bezczynne sesje i nieobecnych uczestników. Woła ją pętla w main co minutę.
func (s *Serwer) Sprzataj() {
	s.mu.Lock()
	defer s.mu.Unlock()
	teraz := s.teraz()
	for _, ss := range s.sesje {
		if teraz.Sub(ss.ostatnio) > s.k.Bezczynnosc {
			s.usun(ss, "expired")
			continue
		}
		zmiana := false
		for id, u := range ss.uczestnicy {
			if u.strumienie == 0 && teraz.Sub(u.ostatnio) > s.k.Nieobecnosc {
				delete(ss.uczestnicy, id)
				zmiana = true
			}
		}
		if zmiana {
			s.rozeslijListe(ss)
		}
	}
}

// Liczba — ile sesji (do testów i diagnostyki).
func (s *Serwer) Liczba() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.sesje)
}
