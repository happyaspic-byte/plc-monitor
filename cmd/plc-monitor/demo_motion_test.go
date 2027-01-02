package main

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"plc-monitor/internal/monitor"
)

func TestDemoRoute(t *testing.T) {
	assets := monitor.Inventory()
	now := time.Unix(1700000000, 0)
	stations := strings.Split(demoRoute, ">")
	last := 0
	for step := -demoCycle; step < demoCycle; step++ {
		owners := 0
		for i, asset := range assets {
			o := demoObservation(asset, i, step, now)
			s := o.Signals
			if o.ID == "CNV-02" && (o.Status != monitor.Fault || s["이송 속도"] != "0.0 m/s") {
				t.Fatalf("faulty belt changed: %+v", o)
			}
			if s["적재"] != "있음" {
				if s["작업 ID"] != "" || s["화물 위치"] != "" {
					t.Fatalf("empty deck has cargo data: %+v", o)
				}
				continue
			}
			owners++
			var n int
			if _, err := fmt.Sscanf(s["작업 순번"], "%d", &n); err != nil || n < 1 || n > len(stations) || stations[n-1] != o.ID || s["작업 경로"] != demoRoute || o.Status == monitor.Fault {
				t.Fatalf("step %d: wrong carrier: %+v", step, o)
			}
			if n != last && n != last+1 {
				t.Fatalf("step %d: skipped station %d -> %d", step, last, n)
			}
			last = n
			want := "DEMO-0042"
			if step < 0 {
				want = "DEMO-0041"
			}
			if s["작업 ID"] != want {
				t.Fatalf("step %d: job changed at handoff: %v", step, s)
			}
		}
		if owners != 1 {
			t.Fatalf("step %d: %d loads", step, owners)
		}
		if (step+1)%demoCycle == 0 {
			if last != len(stations) {
				t.Fatal("cycle ended before outbound conveyor")
			}
			last = 0
		}
	}
}

func TestDemoStops(t *testing.T) {
	for _, id := range []string{"STC-01", "STC-02", "STC-03"} {
		prev := demoCranePose(id, demoCycle-1)
		for step := range demoCycle {
			p := demoCranePose(id, step)
			travel := p.bay != prev.bay || p.level != prev.level
			if travel && (p.fork != 0 || prev.fork != 0 || id == "STC-03" && step >= 20 && step <= 22) {
				t.Fatalf("%s step %d: unsafe demo travel %+v -> %+v", id, step, prev, p)
			}
			prev = p
		}
	}
	for _, tc := range []struct{ step, pos int }{{0, 0}, {4, 100}, {28, 0}, {30, 100}, {31, 0}, {33, 100}} {
		_, station := demoActiveStation(tc.step)
		pos, speed := demoConveyor(station, tc.step)
		if pos != tc.pos || (pos == 100) != (speed == "0.0 m/s") {
			t.Fatalf("belt handoff step %d: %d at %s", tc.step, pos, speed)
		}
	}
	for id, stops := range map[string][]int{"RGV-01": {5, 8, 15, 22}, "RGV-02": {22, 28}} {
		for _, step := range stops {
			if demoRGVRail(id, step) != demoRGVRail(id, step-1) {
				t.Fatalf("%s moving at handoff %d", id, step)
			}
		}
	}
}
