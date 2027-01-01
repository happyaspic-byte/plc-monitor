package web

import (
	"bufio"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"plc-monitor/internal/monitor"
)

func TestReadOnlyAndLocal(t *testing.T) {
	stream := &Stream{}
	stream.Publish(monitor.New("file", time.Minute).Snapshot(time.Now(), ""))
	h := Handler(stream, nil)
	for _, tc := range []struct {
		method, path string
		code         int
	}{
		{"POST", "/api/state", 405}, {"PUT", "/api/events", 405}, {"POST", "/", 405},
		{"GET", "/api/state?demo=1", 400}, {"GET", "/api/events?demo=1", 400},
		{"GET", "/static/", 404}, {"GET", "/api/anything", 404},
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(tc.method, "http://localhost"+tc.path, nil))
		if w.Code != tc.code {
			t.Errorf("%s %s => %d, want %d", tc.method, tc.path, w.Code, tc.code)
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "http://other.invalid/api/state", nil))
	if w.Code != 421 {
		t.Error("non-local Host accepted")
	}
}

func TestStreamReconnectRetainsAlarmHistory(t *testing.T) {
	base := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	stream := &Stream{}
	e := monitor.New("file", time.Minute)
	stream.Publish(e.Snapshot(base, ""))
	srv := httptest.NewServer(Handler(stream, nil))
	defer srv.Close()
	client := srv.Client()
	client.Timeout = 5 * time.Second
	connect := func() (*http.Response, *bufio.Scanner) {
		t.Helper()
		res, err := client.Get(srv.URL + "/api/events")
		if err != nil {
			t.Fatal(err)
		}
		if res.Header.Get("Content-Type") != "text/event-stream" {
			res.Body.Close()
			t.Fatal("SSE unavailable")
		}
		return res, bufio.NewScanner(res.Body)
	}
	read := func(s *bufio.Scanner) monitor.Snapshot {
		t.Helper()
		var frame monitor.Snapshot
		if !s.Scan() || s.Text() != "event: state" || !s.Scan() {
			t.Fatalf("missing state event: %v", s.Err())
		}
		if err := json.Unmarshal([]byte(strings.TrimPrefix(s.Text(), "data: ")), &frame); err != nil {
			t.Fatal(err)
		}
		if !s.Scan() || s.Text() != "" {
			t.Fatal("unterminated event")
		}
		return frame
	}
	publish := func(status monitor.Status, at time.Time) {
		t.Helper()
		err := e.Apply(monitor.Observation{At: at, ID: "STC-01", Status: status, Reason: "첫째\n둘째"}, at)
		if err != nil {
			t.Fatal(err)
		}
		stream.Publish(e.Snapshot(at, ""))
	}
	res, sc := connect()
	defer res.Body.Close()
	if read(sc).Devices[0].Status != monitor.Unknown {
		t.Fatal("initial state not unknown")
	}
	publish(monitor.Fault, base)
	if snap := read(sc); snap.Devices[0].Status != monitor.Fault || snap.History[0].To != monitor.Fault {
		t.Fatal("fault not streamed")
	}
	res.Body.Close()
	publish(monitor.Offline, base.Add(time.Second))
	publish(monitor.Normal, base.Add(2*time.Second))
	res, sc = connect()
	defer res.Body.Close()
	snap := read(sc)
	if snap.Devices[0].Status != monitor.Normal || len(snap.History) != 3 || snap.History[1].To != monitor.Offline {
		t.Fatal("reconnect lost transitions")
	}
}
