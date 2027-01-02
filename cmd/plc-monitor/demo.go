package main

import (
	"fmt"
	"sort"
	"time"

	"plc-monitor/internal/monitor"
)

const (
	demoStep        = 2 * time.Second
	demoSeedSamples = 15
	demoCycle       = 34
	demoRoute       = "CNV-01>RGV-01>STC-01>RGV-01>RGV-02>CNV-03>CNV-04"
)

// scenario supplies fictional, already-normalized events. It has no connection
// to file input, a PLC driver, or a live warehouse layout.
type scenario struct {
	stale  time.Duration
	tick   int
	assets []monitor.Asset
}

func (s *scenario) Read(now time.Time, apply func(monitor.Observation, time.Time) error) error {
	if s.tick == 0 {
		s.assets = monitor.Inventory()
		if err := s.seed(now, apply); err != nil {
			return err
		}
	}
	for i, a := range s.assets {
		if a.ID == "STC-04" || a.ID == "GTR-01" || a.ID == "PLC-02" {
			continue
		}
		if err := apply(demoObservation(a, i, s.tick, now), now); err != nil {
			return err
		}
	}
	s.tick++
	return nil
}

func (s *scenario) seed(now time.Time, apply func(monitor.Observation, time.Time) error) error {
	index := make(map[string]int, len(s.assets))
	for i, asset := range s.assets {
		index[asset.ID] = i
	}
	at := func(id string, step int, when time.Time) monitor.Observation {
		i := index[id]
		return demoObservation(s.assets[i], i, step, when)
	}

	seeds := []monitor.Observation{
		{ID: "CNV-03", At: now.Add(-6 * time.Minute), Status: monitor.Warning, Reason: "이송 소요 시간 증가"},
		{ID: "CNV-03", At: now.Add(-5 * time.Minute), Status: monitor.Normal, Reason: "이송 시간 정상 범위 복귀"},
	}

	oldSuccess := now.Add(-s.stale - 3*time.Minute)
	for k := 10; k >= 0; k-- {
		seeds = append(seeds, at("STC-04", -k, oldSuccess.Add(-time.Duration(k)*demoStep)))
	}

	plcSuccess := now.Add(-139 * time.Second)
	for k := 8; k >= 0; k-- {
		seeds = append(seeds, at("PLC-02", -k, plcSuccess.Add(-time.Duration(k)*demoStep)))
	}
	seeds = append(seeds, monitor.Observation{
		ID: "PLC-02", At: now.Add(-118 * time.Second), Status: monitor.Offline, Reason: "관측 채널 응답 시간 초과",
	})

	seeds = append(seeds, at("STC-02", -41, now.Add(-81*time.Second)))
	for k := 40; k >= 1; k-- {
		seeds = append(seeds, at("STC-02", -k, now.Add(-time.Duration(k)*demoStep)))
	}

	seeds = append(seeds, at("CNV-02", -17, now.Add(-33*time.Second)))
	for k := 16; k >= 1; k-- {
		seeds = append(seeds, at("CNV-02", -k, now.Add(-time.Duration(k)*demoStep)))
	}

	recent := []string{"STC-01", "STC-03", "CNV-01", "CNV-03", "CNV-04", "RGV-01", "RGV-02", "BAR-01", "PLC-01"}
	for k := demoSeedSamples; k >= 1; k-- {
		when := now.Add(-time.Duration(k) * demoStep)
		for _, id := range recent {
			seeds = append(seeds, at(id, -k, when))
		}
	}

	sort.SliceStable(seeds, func(i, j int) bool {
		return seeds[i].At.Before(seeds[j].At)
	})
	for _, observation := range seeds {
		if err := apply(observation, now); err != nil {
			return err
		}
	}
	return nil
}

func demoObservation(asset monitor.Asset, index, step int, at time.Time) monitor.Observation {
	t := demoMod(step, demoCycle)
	offset := index * 5
	owner, station := demoActiveStation(t)
	o := monitor.Observation{
		ID:      asset.ID,
		At:      at,
		Status:  monitor.Normal,
		Signals: map[string]string{"운전 모드": "자동"},
	}
	switch asset.Kind {
	case "스태커 크레인":
		pose := demoCranePose(asset.ID, t)
		o.Signals["위치"] = fmt.Sprintf("%02d 베이 · %d단", pose.bay, pose.level)
		o.Signals["포크 인출"] = fmt.Sprintf("%d %%", pose.fork)
		temp := 43 + triangle(step+offset, 4)
		if asset.ID == "STC-02" {
			o.Status, o.Reason = monitor.Warning, "승강 모터 온도 상승"
			temp = 70 + triangle(step+offset, 4)
		} else if asset.ID == "STC-03" && step >= 0 && t >= 20 && t <= 22 {
			// A brief independent fault during a dwell, never on the active route.
			o.Status, o.Reason = monitor.Fault, "주행 센서 응답 지연"
		}
		o.Signals["승강 모터 온도"] = fmt.Sprintf("%d °C", temp)
	case "컨베이어":
		o.Signals["이송 속도"] = "0.0 m/s"
		if asset.ID == owner {
			pos, speed := demoConveyor(station, t)
			o.Signals["이송 속도"] = speed
			o.Signals["화물 위치"] = fmt.Sprintf("%d %%", pos)
		}
	case "레일 이송차":
		o.Signals["레일 위치"] = fmt.Sprintf("%d m", demoRGVRail(asset.ID, t))
		if asset.ID == "RGV-01" && step >= 0 && t >= 20 && t < 30 {
			o.Status, o.Reason = monitor.Warning, "배터리 잔량 낮음"
			o.Signals["배터리"] = "18 %"
		}
	case "제어기":
		o.Signals = map[string]string{
			"CPU 모드": "RUN",
			"스캔 주기":  fmt.Sprintf("%d ms", 7+triangle(t+offset, 2)),
		}
	case "바코드 리더":
		o.Signals = map[string]string{
			"인식률": fmt.Sprintf("%.1f %%", 99.5+0.1*float64(triangle(t+offset, 4))),
		}
	}
	if asset.ID == "CNV-02" {
		o.Status, o.Reason = monitor.Fault, "이송 구간 센서 이상"
		o.Signals = map[string]string{
			"오류 코드": "DEMO-E02",
			"감지 구간": "입고 2열",
			"이송 속도": "0.0 m/s",
		}
	}
	if asset.ID == owner {
		o.Signals["적재"] = "있음"
		o.Signals["작업 ID"] = demoJobID(step)
		o.Signals["작업 경로"] = demoRoute
		o.Signals["작업 순번"] = fmt.Sprintf("%d", station)
	} else if asset.Kind == "스태커 크레인" || asset.Kind == "컨베이어" || asset.Kind == "레일 이송차" {
		o.Signals["적재"] = "없음"
	}
	return o
}

func demoMod(step, period int) int {
	x := step % period
	if x < 0 {
		x += period
	}
	return x
}

func demoJobID(step int) string {
	cycle := (step - demoMod(step, demoCycle)) / demoCycle
	return fmt.Sprintf("DEMO-%04d", 42+cycle)
}

// demoActiveStation maps a cycle tick to the single job owner and its
// 1-based position along demoRoute.
func demoActiveStation(t int) (string, int) {
	switch {
	case t < 5:
		return "CNV-01", 1
	case t < 8:
		return "RGV-01", 2
	case t < 15:
		return "STC-01", 3
	case t < 22:
		return "RGV-01", 4
	case t < 28:
		return "RGV-02", 5
	case t < 31:
		return "CNV-03", 6
	default:
		return "CNV-04", 7
	}
}

type cranePose struct {
	bay, level, fork int
}

// Handoff at bay 1, level 1. Extension only changes at a stationary pose.
func demoCranePose(id string, t int) cranePose {
	if id == "STC-01" {
		switch t {
		case 7, 8, 14:
			return cranePose{1, 1, 100}
		case 10, 12:
			return cranePose{9, 4, 0}
		case 11:
			return cranePose{9, 4, 100}
		default:
			return cranePose{1, 1, 0}
		}
	}
	// Keep the two empty cranes out of phase. STC-03 dwells on ticks 19–23.
	if id == "STC-02" {
		t = (t + 11) % demoCycle
	}
	stop := triangle(t-4, demoCycle/2)
	if stop >= 15 {
		return cranePose{26, 5, 0}
	}
	if stop <= 2 {
		if stop == 0 {
			return cranePose{2, 1, 100}
		}
		return cranePose{2, 1, 0}
	}
	return cranePose{2 + 2*(stop-2), 1 + (stop-2)/3, 0}
}

// Each rail has a different local origin. Stop under the discharge end of
// CNV-01 (46 m), the STC-01 aisle (21 m), and the feed end of CNV-03 (15 m).
var demoRGV01Rail = [demoCycle]int{
	46, 46, 46, 46, 46, 46, 34, 21,
	21, 21, 21, 21, 21, 21, 21, 21,
	28, 43, 62, 77, 84, 84, 84, 84,
	81, 74, 64, 55, 49, 46, 46, 46, 46, 46,
}

var demoRGV02Rail = [demoCycle]int{
	15, 15, 15, 15, 15, 15, 15, 15,
	13, 10, 5, 2, 0, 0, 0, 0,
	0, 0, 0, 0, 0, 0, 0, 2,
	6, 11, 14, 15, 15, 15, 15, 15, 15, 15,
}

func demoRGVRail(id string, t int) int {
	if id == "RGV-01" {
		return demoRGV01Rail[t]
	}
	return demoRGV02Rail[t]
}

// Conveyor position is a sample of one pallet, not derived from belt speed.
func demoConveyor(station, t int) (int, string) {
	pos, speed := 25*t, "0.5 m/s"
	if station >= 6 {
		pos, speed = ((t-28)%3)*50, "1.0 m/s"
	}
	if pos == 100 {
		speed = "0.0 m/s"
	}
	return pos, speed
}

// triangle은 0..span 구간을 이탈 없이 왕복한다. 인접 값 차이는 1이다.
func triangle(step, span int) int {
	if span <= 0 {
		return 0
	}
	period := 2 * span
	x := step % period
	if x < 0 {
		x += period
	}
	if x > span {
		return period - x
	}
	return x
}
