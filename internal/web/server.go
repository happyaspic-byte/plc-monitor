// Package web exposes the embedded console and read-only observation streams.
package web

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"plc-monitor/internal/monitor"
)

//go:embed static/*
var assets embed.FS

// Stream keeps only the latest complete snapshot. A slow client skips obsolete
// frames, not alarm transitions: recent history travels with every snapshot.
type Stream struct {
	mu      sync.Mutex
	data    []byte
	changed chan struct{}
}

func (s *Stream) Publish(snapshot monitor.Snapshot) {
	data, err := json.Marshal(snapshot)
	if err != nil {
		panic(err) // snapshot contains only bounded, validated observations
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.changed != nil {
		close(s.changed)
	}
	s.data, s.changed = data, make(chan struct{})
}

func (s *Stream) current() ([]byte, <-chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.data, s.changed
}

// Handler receives a separate, lazy demo provider only when no file is configured.
func Handler(primary *Stream, demo func() *Stream) http.Handler {
	mux := http.NewServeMux()
	files, err := fs.ReadDir(assets, "static")
	if err != nil {
		panic(err)
	}
	for _, entry := range files {
		name := entry.Name()
		path := "/" + name
		if name == "index.html" {
			path = "/{$}"
		}
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			http.ServeFileFS(w, r, assets, "static/"+name)
		})
	}
	slots := make(chan struct{}, 32)
	api := func(w http.ResponseWriter, r *http.Request) {
		s := primary
		if r.URL.Query().Get("demo") == "1" {
			if demo == nil {
				http.Error(w, "이 입력 모드에서는 데모를 선택할 수 없습니다", http.StatusBadRequest)
				return
			}
			s = demo()
		}
		if r.URL.Path == "/api/state" {
			data, _ := s.current()
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_, _ = w.Write(data)
			return
		}
		if r.Method == http.MethodHead {
			w.Header().Set("Content-Type", "text/event-stream")
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			w.Header().Set("Retry-After", "10")
			http.Error(w, "실시간 연결 한도 초과", http.StatusTooManyRequests)
			return
		}
		s.events(w, r)
	}
	mux.HandleFunc("GET /api/state", api)
	mux.HandleFunc("GET /api/events", api)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		if host != "127.0.0.1" && !strings.EqualFold(host, "localhost") {
			http.Error(w, "로컬 주소로 접속하세요", http.StatusMisdirectedRequest)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (s *Stream) events(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)
	send := func(name string, data []byte) bool {
		if err := rc.SetWriteDeadline(time.Now().Add(15 * time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
			return false
		}
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", name, data); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	ping := time.NewTicker(10 * time.Second)
	defer ping.Stop()
	data, changed := s.current()
	if !send("state", data) {
		return
	}
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			if !send("ping", []byte("{}")) {
				return
			}
		case <-changed:
			data, changed = s.current()
			if !send("state", data) {
				return
			}
		}
	}
}
