// Polecenie `sesja` — serwer wspólnego grania śpiewnika (zob. README.md).
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8090", "adres nasłuchu (za reverse proxy: localhost)")
	origins := flag.String("origins", strings.Join(DomyslneOriginy, ","), "dozwolone originy CORS, po przecinku")
	dev := flag.Bool("dev", false, "dopuść też http://localhost:* i http://127.0.0.1:* (tylko do testów lokalnych)")
	maxSesji := flag.Int("max-sesji", 500, "najwięcej sesji naraz")
	maxUcz := flag.Int("max-uczestnikow", 60, "najwięcej uczestników w sesji")
	flag.Parse()

	var lista []string
	for _, o := range strings.Split(*origins, ",") {
		if o = strings.TrimSpace(o); o != "" {
			lista = append(lista, o)
		}
	}
	s := Nowy(Konfig{Origins: lista, Dev: *dev, MaxSesji: *maxSesji, MaxUczestnikow: *maxUcz})

	srv := &http.Server{
		Addr:              *addr,
		Handler:           s,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       20 * time.Second,
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    16 << 10,
	}

	go func() {
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for range t.C {
			s.Sprzataj()
		}
	}()

	go func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
		<-sig
		s.Zatrzymaj() // zamyka strumienie SSE, żeby Shutdown nie czekał na nie
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}()

	log.Printf("sesja: nasłuch na %s (origins: %d, dev: %v)", *addr, len(lista), *dev)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("sesja: %v", err)
	}
}
