package monitor

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"
)

func trendByName(t *testing.T, device Device, name string) Trend {
	t.Helper()
	for _, trend := range device.Trends {
		if trend.Name == name {
			return trend
		}
	}
	t.Fatalf("추이 %s 없음: %+v", name, device.Trends)
	return Trend{}
}

func hasTrendName(device Device, name string) bool {
	for _, trend := range device.Trends {
		if trend.Name == name {
			return true
		}
	}
	return false
}

func assertCompleteTrends(t *testing.T, device Device) {
	t.Helper()
	if len(device.Trends) > maxTrends {
		t.Fatalf("추이 개수 초과: %d", len(device.Trends))
	}
	for _, trend := range device.Trends {
		if trend.Name == "" || len(trend.Points) == 0 {
			t.Fatalf("불완전한 추이: %+v", trend)
		}
		if trend.Points[0].BreakBefore {
			t.Fatalf("첫 점에 선 끊김 표시: %+v", trend)
		}
		for i, point := range trend.Points {
			if point.At.IsZero() {
				t.Fatalf("추이 시각 없음: %+v", trend)
			}
			if i > 0 && !point.At.After(trend.Points[i-1].At) {
				t.Fatalf("추이 시각이 증가하지 않음: %+v", trend)
			}
		}
	}
	if _, err := json.Marshal(device); err != nil {
		t.Fatalf("추이 직렬화 실패: %v", err)
	}
}

func TestTrendPriorityAndLimit(t *testing.T) {
	engine := New("file", time.Hour)
	at := testAt(0)
	mustApply(t, engine, Observation{
		ID: "STC-01", At: at, Status: Normal,
		Signals: map[string]string{
			"인식률":      "99.8 %",
			"레일 위치":    "12 m",
			"이송 속도":    "0.8 m/s",
			"승강 모터 온도": "43 °C",
			"스캔 주기":    "8 ms",
			"위치":       "01 베이 · 1단",
			"오류 코드":    "DEMO-E02",
		},
	}, at)

	device := deviceByID(t, engine.Snapshot(at, ""), "STC-01")
	assertCompleteTrends(t, device)
	if len(device.Trends) != 3 {
		t.Fatalf("추이 개수: %d, 기대 3", len(device.Trends))
	}
	wantNames := []string{"승강 모터 온도", "이송 속도", "레일 위치"}
	wantUnits := []string{"°C", "m/s", "m"}
	wantValues := []float64{43, 0.8, 12}
	for i := range wantNames {
		trend := device.Trends[i]
		if trend.Name != wantNames[i] || trend.Unit != wantUnits[i] {
			t.Fatalf("추이 %d: %+v, 기대 %s %s", i, trend, wantNames[i], wantUnits[i])
		}
		if len(trend.Points) != 1 || !trend.Points[0].At.Equal(at) || trend.Points[0].Value != wantValues[i] {
			t.Fatalf("추이 점 %d: %+v", i, trend.Points)
		}
	}

	otherAt := testAt(1)
	mustApply(t, engine, Observation{
		ID: "STC-02", At: otherAt, Status: Normal,
		Signals: map[string]string{"다": "3", "가": "1", "나": "2"},
	}, otherAt)
	other := deviceByID(t, engine.Snapshot(otherAt, ""), "STC-02")
	assertCompleteTrends(t, other)
	if len(other.Trends) != 3 ||
		other.Trends[0].Name != "가" || other.Trends[1].Name != "나" || other.Trends[2].Name != "다" {
		t.Fatalf("기타 지표 정렬: %+v", other.Trends)
	}
}

func TestTrendRejectsNonNumericAndNonFinite(t *testing.T) {
	engine := New("file", time.Hour)
	at := testAt(0)
	mustApply(t, engine, Observation{
		ID: "STC-01", At: at, Status: Normal,
		Signals: map[string]string{
			"위치":    "01 베이 · 1단",
			"오류 코드": "DEMO-E02",
			"감지 구간": "입고 2열",
			"진동":    "NaN",
			"압력":    "Inf Pa",
			"유량":    "-Inf m3/h",
			"전압":    "+Inf V",
			"공백":    "   ",
			"접미":    "42 °C extra",
			"온도":    " 42.5 °C ",
			"전류":    "-1.5 A",
			"회전수":   "1200 rpm",
		},
	}, at)

	device := deviceByID(t, engine.Snapshot(at, ""), "STC-01")
	assertCompleteTrends(t, device)
	if device.Signals["위치"] != "01 베이 · 1단" || device.Signals["오류 코드"] != "DEMO-E02" {
		t.Fatalf("원본 신호가 보존되지 않음: %+v", device.Signals)
	}
	if len(device.Trends) != 3 {
		t.Fatalf("유효 추이 개수: %d, 기대 3", len(device.Trends))
	}
	for _, name := range []string{"위치", "오류 코드", "감지 구간", "진동", "압력", "유량", "전압", "공백", "접미"} {
		if hasTrendName(device, name) {
			t.Fatalf("숫자가 아닌 신호가 추이로 남음: %s", name)
		}
	}
	temp := trendByName(t, device, "온도")
	if temp.Unit != "°C" || len(temp.Points) != 1 || temp.Points[0].Value != 42.5 || !temp.Points[0].At.Equal(at) {
		t.Fatalf("온도 추이: %+v", temp)
	}
	current := trendByName(t, device, "전류")
	if current.Unit != "A" || current.Points[0].Value != -1.5 {
		t.Fatalf("전류 추이: %+v", current)
	}
	rpm := trendByName(t, device, "회전수")
	if rpm.Unit != "rpm" || rpm.Points[0].Value != 1200 {
		t.Fatalf("회전수 추이: %+v", rpm)
	}
}

func TestTrendUnitSyntax(t *testing.T) {
	for input, want := range map[string]bool{"12 m3/h": true, "-3.1 °C": true, "1 2m": false, "2 V?": false, "42 <b>": false} {
		if _, _, ok := parseNumericSignal(input); ok != want {
			t.Errorf("%s: 숫자 신호 판정 = %v, 기대 %v", input, ok, want)
		}
	}
}

func TestTrendKeepsLatestThirtyPoints(t *testing.T) {
	engine := New("file", time.Hour)
	for i := range 35 {
		at := testAt(i)
		mustApply(t, engine, Observation{
			ID: "STC-01", At: at, Status: Normal,
			Signals: map[string]string{"승강 모터 온도": fmt.Sprintf("%d °C", i)},
		}, at)
	}
	device := deviceByID(t, engine.Snapshot(testAt(34), ""), "STC-01")
	assertCompleteTrends(t, device)
	if len(device.Trends) != 1 || device.Trends[0].Name != "승강 모터 온도" {
		t.Fatalf("추이: %+v", device.Trends)
	}
	points := device.Trends[0].Points
	if len(points) != maxTrendPoints {
		t.Fatalf("추이 점 개수: %d, 기대 %d", len(points), maxTrendPoints)
	}
	for i, point := range points {
		wantAt := testAt(5 + i)
		if !point.At.Equal(wantAt) || point.Value != float64(5+i) || point.BreakBefore {
			t.Fatalf("점 %d: %+v, 기대 시각 %s 값 %d", i, point, wantAt, 5+i)
		}
	}
}

func TestTrendRetainsOnOfflineAndStaleAndBreaksOnRecovery(t *testing.T) {
	engine := New("file", 10*time.Second)
	applyTemp := func(sec int, value string) {
		t.Helper()
		at := testAt(sec)
		mustApply(t, engine, Observation{
			ID: "STC-01", At: at, Status: Normal,
			Signals: map[string]string{"승강 모터 온도": value},
		}, at)
	}

	applyTemp(0, "40 °C")
	applyTemp(5, "41 °C")
	mustApply(t, engine, Observation{ID: "STC-01", At: testAt(6), Status: Offline, Reason: "통신 실패"}, testAt(6))

	offline := deviceByID(t, engine.Snapshot(testAt(6), ""), "STC-01")
	assertCompleteTrends(t, offline)
	if offline.Status != Offline || offline.Signals["승강 모터 온도"] != "41 °C" {
		t.Fatalf("통신 실패 보존: %+v", offline)
	}
	trend := trendByName(t, offline, "승강 모터 온도")
	if len(trend.Points) != 2 || trend.Points[1].Value != 41 {
		t.Fatalf("통신 실패 중 추이 변경: %+v", trend.Points)
	}

	applyTemp(7, "42 °C")
	recovered := deviceByID(t, engine.Snapshot(testAt(7), ""), "STC-01")
	trend = trendByName(t, recovered, "승강 모터 온도")
	if len(trend.Points) != 3 || !trend.Points[2].BreakBefore {
		t.Fatalf("통신 복구 선 끊김: %+v", trend.Points)
	}

	applyTemp(8, "43 °C")
	stale := deviceByID(t, engine.Snapshot(testAt(20), ""), "STC-01")
	if stale.Status != Stale {
		t.Fatalf("만료 상태: %s", stale.Status)
	}
	trend = trendByName(t, stale, "승강 모터 온도")
	if len(trend.Points) != 4 || !trend.Points[3].At.Equal(testAt(8)) {
		t.Fatalf("만료 중 추이 변경: %+v", trend.Points)
	}

	applyTemp(21, "44 °C")
	afterStale := deviceByID(t, engine.Snapshot(testAt(21), ""), "STC-01")
	trend = trendByName(t, afterStale, "승강 모터 온도")
	if len(trend.Points) != 5 || !trend.Points[4].BreakBefore {
		t.Fatalf("만료 후 선 끊김: %+v", trend.Points)
	}

	applyTemp(40, "45 °C")
	gapped := deviceByID(t, engine.Snapshot(testAt(40), ""), "STC-01")
	trend = trendByName(t, gapped, "승강 모터 온도")
	if len(trend.Points) != 6 || trend.Points[5].Value != 45 {
		t.Fatalf("공백 후 추이: %+v", trend.Points)
	}
	wantBreaks := []bool{false, false, true, false, true, true}
	for i, want := range wantBreaks {
		if trend.Points[i].BreakBefore != want {
			t.Fatalf("점 %d 선 끊김: %v, 기대 %v (%+v)", i, trend.Points[i].BreakBefore, want, trend.Points)
		}
	}
}

func TestTrendResetsOnMissingInvalidAndUnitChange(t *testing.T) {
	engine := New("file", time.Hour)
	apply := func(sec int, signals map[string]string) Device {
		t.Helper()
		at := testAt(sec)
		mustApply(t, engine, Observation{ID: "STC-01", At: at, Status: Normal, Signals: signals}, at)
		device := deviceByID(t, engine.Snapshot(at, ""), "STC-01")
		assertCompleteTrends(t, device)
		return device
	}

	device := apply(0, map[string]string{"온도": "40 °C", "습도": "50 %"})
	if len(device.Trends) != 2 {
		t.Fatalf("초기 추이: %+v", device.Trends)
	}

	device = apply(1, map[string]string{"온도": "41 °C"})
	if len(device.Trends) != 1 || device.Trends[0].Name != "온도" {
		t.Fatalf("사라진 채널이 남음: %+v", device.Trends)
	}
	if len(device.Trends[0].Points) != 2 || device.Trends[0].Points[0].Value != 40 || device.Trends[0].Points[1].Value != 41 {
		t.Fatalf("연속 온도 점: %+v", device.Trends[0].Points)
	}

	device = apply(2, map[string]string{"온도": "N/A"})
	if len(device.Trends) != 0 {
		t.Fatalf("숫자 아닌 값이 추이를 남김: %+v", device.Trends)
	}

	device = apply(3, map[string]string{"온도": "42 °C"})
	trend := trendByName(t, device, "온도")
	if len(trend.Points) != 1 || trend.Points[0].Value != 42 || trend.Points[0].BreakBefore {
		t.Fatalf("무효 값 뒤 재시작: %+v", trend.Points)
	}

	device = apply(4, map[string]string{"온도": "43 °F"})
	trend = trendByName(t, device, "온도")
	if trend.Unit != "°F" || len(trend.Points) != 1 || trend.Points[0].Value != 43 {
		t.Fatalf("단위 변경 초기화: %+v", trend)
	}

	device = apply(5, map[string]string{"온도": "44 °F"})
	trend = trendByName(t, device, "온도")
	if len(trend.Points) != 2 || trend.Points[1].Value != 44 || trend.Points[1].BreakBefore {
		t.Fatalf("같은 단위 연속: %+v", trend.Points)
	}

	device = apply(6, map[string]string{"습도": "55 %"})
	if len(device.Trends) != 1 || device.Trends[0].Name != "습도" {
		t.Fatalf("다른 채널만 남아야 함: %+v", device.Trends)
	}

	device = apply(7, map[string]string{"온도": "45 °C"})
	trend = trendByName(t, device, "온도")
	if len(trend.Points) != 1 || trend.Points[0].Value != 45 || trend.Points[0].BreakBefore {
		t.Fatalf("누락 채널 뒤 재시작: %+v", trend.Points)
	}
}

func TestTrendDropsOldSignalKeys(t *testing.T) {
	engine := New("file", time.Hour)
	for i := range 60 {
		at := testAt(i)
		mustApply(t, engine, Observation{
			ID: "STC-01", At: at, Status: Normal,
			Signals: map[string]string{fmt.Sprintf("채널%02d", i): fmt.Sprintf("%d V", i)},
		}, at)
	}
	device := deviceByID(t, engine.Snapshot(testAt(59), ""), "STC-01")
	assertCompleteTrends(t, device)
	if len(device.Trends) != 1 || device.Trends[0].Name != "채널59" || device.Trends[0].Unit != "V" {
		t.Fatalf("오래된 키가 남음: %+v", device.Trends)
	}
	if len(device.Trends[0].Points) != 1 || device.Trends[0].Points[0].Value != 59 {
		t.Fatalf("최신 키 점: %+v", device.Trends[0].Points)
	}
}

func TestTrendSnapshotIsolation(t *testing.T) {
	engine := New("file", time.Hour)
	for i, value := range []string{"40 °C", "41 °C"} {
		at := testAt(i)
		mustApply(t, engine, Observation{
			ID: "STC-01", At: at, Status: Normal,
			Signals: map[string]string{"승강 모터 온도": value},
		}, at)
	}

	first := engine.Snapshot(testAt(1), "")
	firstDevice := deviceByID(t, first, "STC-01")
	assertCompleteTrends(t, firstDevice)
	if len(firstDevice.Trends) != 1 || len(firstDevice.Trends[0].Points) != 2 {
		t.Fatalf("초기 스냅샷 추이: %+v", firstDevice.Trends)
	}
	firstDevice.Trends[0].Name = "변조"
	firstDevice.Trends[0].Unit = "변조"
	firstDevice.Trends[0].Points[0].Value = 999
	firstDevice.Trends[0].Points[1].At = testAt(999)
	firstDevice.Trends[0].Points[0].BreakBefore = true
	first.Devices[0].Trends = append(first.Devices[0].Trends, Trend{
		Name:   "추가",
		Points: []TrendPoint{{At: testAt(2), Value: 1}},
	})

	second := engine.Snapshot(testAt(1), "")
	secondDevice := deviceByID(t, second, "STC-01")
	assertCompleteTrends(t, secondDevice)
	if len(secondDevice.Trends) != 1 {
		t.Fatalf("스냅샷 변조가 추이를 추가함: %+v", secondDevice.Trends)
	}
	trend := trendByName(t, secondDevice, "승강 모터 온도")
	if trend.Unit != "°C" || len(trend.Points) != 2 {
		t.Fatalf("스냅샷 변조가 추이에 반영됨: %+v", trend)
	}
	if trend.Points[0].Value != 40 || trend.Points[1].Value != 41 ||
		trend.Points[0].BreakBefore || trend.Points[1].BreakBefore {
		t.Fatalf("스냅샷 변조가 점에 반영됨: %+v", trend.Points)
	}
	if !trend.Points[0].At.Equal(testAt(0)) || !trend.Points[1].At.Equal(testAt(1)) {
		t.Fatalf("스냅샷 변조가 시각에 반영됨: %+v", trend.Points)
	}

	secondDevice.Trends[0].Points[1].Value = -1
	third := engine.Snapshot(testAt(1), "")
	thirdDevice := deviceByID(t, third, "STC-01")
	if trendByName(t, thirdDevice, "승강 모터 온도").Points[1].Value != 41 {
		t.Fatal("스냅샷 점 변조가 엔진에 반영됨")
	}
}
