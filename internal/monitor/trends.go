package monitor

import (
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	maxTrends      = 3
	maxTrendPoints = 30
)

type trendSample struct {
	name  string
	unit  string
	value float64
}

// recordTrends는 성공 관측의 수치 신호만으로 추이를 갱신한다.
// 실패·만료 관측은 호출되지 않으므로 마지막 성공 추이를 그대로 보존한다.
func (e *Engine) recordTrends(state *deviceState, o Observation) {
	selected := selectTrendSignals(o.Signals)
	if len(selected) == 0 {
		state.trends = nil
		return
	}

	staleGap := state.hasSuccess && e.staleAfter > 0 && o.At.Sub(state.lastSuccess) >= e.staleAfter
	broken := staleGap || state.status == Offline || state.status == Stale

	next := make([]Trend, 0, len(selected))
	for _, sample := range selected {
		trend := Trend{Name: sample.name, Unit: sample.unit}
		if previous, ok := findTrend(state.trends, sample.name); ok && previous.Unit == sample.unit {
			trend.Points = appendTrendPoint(previous.Points, o.At, sample.value, broken)
		} else {
			trend.Points = []TrendPoint{{At: o.At, Value: sample.value}}
		}
		next = append(next, trend)
	}
	state.trends = next
}

func appendTrendPoint(points []TrendPoint, at time.Time, value float64, breakBefore bool) []TrendPoint {
	for len(points) >= maxTrendPoints {
		copy(points, points[1:])
		points = points[:len(points)-1]
	}
	point := TrendPoint{At: at, Value: value, BreakBefore: breakBefore && len(points) > 0}
	points = append(points, point)
	points[0].BreakBefore = false
	return points
}

func findTrend(trends []Trend, name string) (Trend, bool) {
	for _, trend := range trends {
		if trend.Name == name {
			return trend, true
		}
	}
	return Trend{}, false
}

func selectTrendSignals(signals map[string]string) []trendSample {
	if len(signals) == 0 {
		return nil
	}
	candidates := make([]trendSample, 0, len(signals))
	for name, raw := range signals {
		if strings.TrimSpace(name) == "" {
			continue
		}
		value, unit, ok := parseNumericSignal(raw)
		if !ok {
			continue
		}
		candidates = append(candidates, trendSample{name: name, unit: unit, value: value})
	}
	sort.Slice(candidates, func(i, j int) bool {
		ri, rj := trendRank(candidates[i].name), trendRank(candidates[j].name)
		if ri != rj {
			return ri < rj
		}
		return candidates[i].name < candidates[j].name
	})
	if len(candidates) > maxTrends {
		candidates = candidates[:maxTrends]
	}
	return candidates
}

func trendRank(name string) int {
	switch name {
	case "승강 모터 온도":
		return 0
	case "이송 속도":
		return 1
	case "레일 위치":
		return 2
	case "스캔 주기":
		return 3
	case "인식률":
		return 4
	default:
		return 5
	}
}

func parseNumericSignal(raw string) (float64, string, bool) {
	fields := strings.Fields(raw)
	if len(fields) == 0 || len(fields) > 2 {
		return 0, "", false
	}
	value, err := strconv.ParseFloat(fields[0], 64)
	if err != nil || math.IsNaN(value) || math.IsInf(value, 0) {
		return 0, "", false
	}
	if len(fields) == 1 {
		return value, "", true
	}
	unit := fields[1]
	if !validTrendUnit(unit) {
		return 0, "", false
	}
	return value, unit, true
}

func validTrendUnit(unit string) bool {
	if unit == "" || len(unit) > 24 {
		return false
	}
	for i, r := range unit {
		if unicode.IsLetter(r) || strings.ContainsRune("°%‰℃℉", r) {
			continue
		}
		if i == 0 || !(unicode.IsNumber(r) || strings.ContainsRune("/^-", r)) {
			return false
		}
	}
	return true
}

func cloneTrends(source []Trend) []Trend {
	if len(source) == 0 {
		return nil
	}
	clone := make([]Trend, len(source))
	for i, trend := range source {
		clone[i] = Trend{Name: trend.Name, Unit: trend.Unit}
		if len(trend.Points) > 0 {
			clone[i].Points = make([]TrendPoint, len(trend.Points))
			copy(clone[i].Points, trend.Points)
		}
	}
	return clone
}
