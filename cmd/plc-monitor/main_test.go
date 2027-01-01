package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"plc-monitor/internal/monitor"
)

func state(t *testing.T, h http.Handler, query string) monitor.Snapshot {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "http://localhost/api/state"+query, nil))
	var snap monitor.Snapshot
	if err := json.Unmarshal(w.Body.Bytes(), &snap); err != nil {
		t.Fatal(err)
	}
	return snap
}

func TestBindAddress(t *testing.T) {
	for _, bind := range []string{"0.0.0.0", "127.0.0.1", "", "localhost:8090", "192.168.0.500"} {
		o := options{bind: bind, port: 8090, stale: time.Minute}
		wantOK := bind == "0.0.0.0" || bind == "127.0.0.1"
		if err := o.validate(); (err == nil) != wantOK {
			t.Errorf("bind %q: %v", bind, err)
		}
	}
}

func TestDemoIsOptIn(t *testing.T) {
	o := options{bind: "127.0.0.1", port: 8090, stale: time.Minute}
	h, _ := dashboard(t.Context(), o)
	s := state(t, h, "?demo=1")
	counts := map[monitor.Status]int{}
	for _, d := range s.Devices {
		counts[d.Status]++
	}
	if s.Mode != "demo" || s.SourceError != "" || len(counts) != 6 || s.Devices[0].Signals["위치"] == "" {
		t.Fatalf("incomplete demo: %v %v", s.SourceError, counts)
	}
	idle := state(t, h, "")
	for _, d := range idle.Devices {
		if d.Status != monitor.Unknown || d.LastSuccess != nil {
			t.Fatalf("demo leaked: %+v", d)
		}
	}
	if idle.Mode != "idle" || len(idle.History) != 0 {
		t.Fatal("demo polluted default history")
	}
	o.input = "file.jsonl"
	o.demo = true
	if o.validate() == nil {
		t.Fatal("simultaneous demo and local observations allowed")
	}
}

func TestFileErrorDoesNotReplaceAlarm(t *testing.T) {
	path := filepath.Join(t.TempDir(), "approved.jsonl")
	raw := fmt.Sprintf("{\"id\":\"STC-01\",\"at\":%q,\"status\":\"fault\"}\n{broken", time.Now().Add(-time.Hour).Format(time.RFC3339))
	if err := os.WriteFile(path, []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	h, _ := dashboard(t.Context(), options{input: path, stale: time.Minute})
	s := state(t, h, "")
	d := s.Devices[0]
	if s.Mode != "file" || !strings.Contains(s.SourceError, "2행") || d.Status != monitor.Stale || d.LastStatus != monitor.Fault || d.LastSuccess == nil {
		t.Fatalf("unconfirmed fault lost: %+v %s", d, s.SourceError)
	}
}
