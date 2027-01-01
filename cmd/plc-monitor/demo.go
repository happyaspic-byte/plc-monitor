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
	offset := index * 5
	o := monitor.Observation{
		ID:      asset.ID,
		At:      at,
		Status:  monitor.Normal,
		Signals: map[string]string{"운전 모드": "자동"},
	}
	switch asset.Kind {
	case "스태커 크레인":
		o.Signals["위치"] = fmt.Sprintf("%02d 베이 · %d단", 1+triangle(step+offset, 29), 1+triangle(step+offset, 4))
		o.Signals["승강 모터 온도"] = fmt.Sprintf("%d °C", 43+triangle(step+offset, 4))
	case "컨베이어":
		o.Signals["이송 속도"] = fmt.Sprintf("%.1f m/s", 0.6+0.1*float64(triangle(step+offset, 4)))
	case "레일 이송차":
		o.Signals["레일 위치"] = fmt.Sprintf("%d m", triangle(step+offset, 84))
	case "제어기":
		o.Signals = map[string]string{
			"CPU 모드": "RUN",
			"스캔 주기":  fmt.Sprintf("%d ms", 7+triangle(step+offset, 2)),
		}
	case "바코드 리더":
		o.Signals = map[string]string{
			"인식률": fmt.Sprintf("%.1f %%", 99.5+0.1*float64(triangle(step+offset, 4))),
		}
	}
	switch asset.ID {
	case "STC-02":
		o.Status, o.Reason = monitor.Warning, "승강 모터 온도 상승"
		o.Signals["승강 모터 온도"] = fmt.Sprintf("%d °C", 70+triangle(step+offset, 4))
	case "CNV-02":
		o.Status, o.Reason = monitor.Fault, "이송 구간 센서 이상"
		o.Signals = map[string]string{
			"오류 코드": "DEMO-E02",
			"감지 구간": "입고 2열",
			"이송 속도": "0.0 m/s",
		}
	case "RGV-01":
		if step >= 0 && step%30 >= 20 {
			o.Status, o.Reason = monitor.Warning, "배터리 잔량 낮음"
			o.Signals["배터리"] = "18 %"
		}
	}
	return o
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
