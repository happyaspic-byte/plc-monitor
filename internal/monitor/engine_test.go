package monitor

import (
	"strings"
	"testing"
	"time"
)

var testBase = time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

func testAt(seconds int) time.Time {
	return testBase.Add(time.Duration(seconds) * time.Second)
}

func mustApply(t *testing.T, engine *Engine, observation Observation, now time.Time) {
	t.Helper()
	if err := engine.Apply(observation, now); err != nil {
		t.Fatalf("Apply(%s) 실패: %v", observation.ID, err)
	}
}

func deviceByID(t *testing.T, snapshot Snapshot, id string) Device {
	t.Helper()
	for _, device := range snapshot.Devices {
		if device.ID == id {
			return device
		}
	}
	t.Fatalf("설비 %s 없음", id)
	return Device{}
}

func assertTimePtr(t *testing.T, label string, got *time.Time, want time.Time) {
	t.Helper()
	if got == nil {
		t.Fatalf("%s: 시각 없음", label)
	}
	if !got.Equal(want) {
		t.Fatalf("%s: %s, 기대 %s", label, got.Format(time.RFC3339Nano), want.Format(time.RFC3339Nano))
	}
}

func containsHangul(text string) bool {
	for _, r := range text {
		if r >= '가' && r <= '힣' {
			return true
		}
	}
	return false
}

func TestInventoryFixedLayout(t *testing.T) {
	assets := Inventory()
	if len(assets) != 14 {
		t.Fatalf("설비 수: %d, 기대 14", len(assets))
	}

	wantIDs := []string{
		"STC-01", "STC-02", "STC-03", "STC-04",
		"CNV-01", "CNV-02", "CNV-03", "CNV-04",
		"RGV-01", "RGV-02", "GTR-01", "BAR-01",
		"PLC-01", "PLC-02",
	}
	wantZones := map[string]string{
		"STC-01": "보관 구역", "STC-02": "보관 구역", "STC-03": "보관 구역", "STC-04": "보관 구역",
		"CNV-01": "입고 구역", "CNV-02": "입고 구역", "CNV-03": "출고 구역", "CNV-04": "출고 구역",
		"RGV-01": "이송 구역", "RGV-02": "이송 구역", "GTR-01": "이송 구역", "BAR-01": "입고 구역",
		"PLC-01": "제어 구역", "PLC-02": "제어 구역",
	}
	wantKinds := map[string]string{
		"STC-01": "스태커 크레인", "STC-02": "스태커 크레인", "STC-03": "스태커 크레인", "STC-04": "스태커 크레인",
		"CNV-01": "컨베이어", "CNV-02": "컨베이어", "CNV-03": "컨베이어", "CNV-04": "컨베이어",
		"RGV-01": "레일 이송차", "RGV-02": "레일 이송차", "GTR-01": "갠트리", "BAR-01": "바코드 리더",
		"PLC-01": "제어기", "PLC-02": "제어기",
	}

	for i, asset := range assets {
		if asset.ID != wantIDs[i] {
			t.Fatalf("설비 순서 %d: %q, 기대 %q", i, asset.ID, wantIDs[i])
		}
		if asset.Zone != wantZones[asset.ID] {
			t.Fatalf("%s 구역: %q, 기대 %q", asset.ID, asset.Zone, wantZones[asset.ID])
		}
		if asset.Kind != wantKinds[asset.ID] {
			t.Fatalf("%s 종류: %q, 기대 %q", asset.ID, asset.Kind, wantKinds[asset.ID])
		}
		if !strings.Contains(asset.Name, wantKinds[asset.ID]) || !strings.Contains(asset.Name, asset.ID[len(asset.ID)-2:]) {
			t.Fatalf("%s 이름이 부족함: %q", asset.ID, asset.Name)
		}
	}

	assets[0].Name = "변조"
	assets[0].Zone = "변조 구역"
	again := Inventory()
	if again[0].Name != "스태커 크레인 01" || again[0].Zone != "보관 구역" {
		t.Fatalf("Inventory가 내부 목록을 공유함: %+v", again[0])
	}
}

func TestInitialSnapshotAndMode(t *testing.T) {
	engine := New("demo", 30*time.Second)
	snapshot := engine.Snapshot(testBase, "파일 읽기 오류")

	if !snapshot.At.Equal(testBase) {
		t.Fatalf("Snapshot.At: %s", snapshot.At.Format(time.RFC3339Nano))
	}
	if snapshot.Mode != "demo" {
		t.Fatalf("Mode: %q", snapshot.Mode)
	}
	if snapshot.StaleSeconds != 30 {
		t.Fatalf("StaleSeconds: %v", snapshot.StaleSeconds)
	}
	if snapshot.SourceError != "파일 읽기 오류" {
		t.Fatalf("SourceError: %q", snapshot.SourceError)
	}
	if len(snapshot.Devices) != 14 {
		t.Fatalf("장치 수: %d", len(snapshot.Devices))
	}
	if len(snapshot.History) != 0 {
		t.Fatalf("초기 이력 수: %d", len(snapshot.History))
	}
	for _, device := range snapshot.Devices {
		if device.Status != Unknown {
			t.Fatalf("%s 초기 상태: %q", device.ID, device.Status)
		}
		if strings.TrimSpace(device.Reason) == "" {
			t.Fatalf("%s 초기 사유 없음", device.ID)
		}
		if device.Since != nil || device.LastAttempt != nil || device.LastSuccess != nil {
			t.Fatalf("%s 초기 시각 필드가 nil이 아님", device.ID)
		}
		if device.LastStatus != "" || device.LastReason != "" || len(device.Signals) != 0 {
			t.Fatalf("%s 초기 성공값이 비어 있지 않음: %+v", device.ID, device)
		}
	}

	if got := New("", time.Second).Snapshot(testBase, "").Mode; got != "idle" {
		t.Fatalf("빈 모드: %q", got)
	}
	if got := New("알 수 없음", time.Second).Snapshot(testBase, "").Mode; got != "idle" {
		t.Fatalf("잘못된 모드: %q", got)
	}
	if got := New("file", -time.Second).Snapshot(testBase, "").StaleSeconds; got != 0 {
		t.Fatalf("음수 만료 시간: %v", got)
	}
	if got := New("file", 1500*time.Millisecond).Snapshot(testBase, "").StaleSeconds; got != 1.5 {
		t.Fatalf("만료 초: %v", got)
	}
}

func TestApplyValidationIsSafeAndKorean(t *testing.T) {
	engine := New("file", time.Hour)
	now := testAt(100)
	future := now.Add(time.Second)

	assertRejected := func(observation Observation, rawPieces ...string) {
		t.Helper()
		err := engine.Apply(observation, now)
		if err == nil {
			t.Fatalf("잘못된 관측이 허용됨: %+v", observation)
		}
		if !containsHangul(err.Error()) {
			t.Fatalf("한국어 오류 아님: %q", err.Error())
		}
		for _, piece := range rawPieces {
			if piece != "" && strings.Contains(err.Error(), piece) {
				t.Fatalf("오류가 원문 값을 노출함: %q", err.Error())
			}
		}
	}

	assertRejected(Observation{})
	assertRejected(Observation{ID: "STC-99-비밀", At: testBase, Status: Normal}, "STC-99-비밀")
	assertRejected(Observation{ID: "STC-01", At: testBase, Status: Unknown}, "unknown")
	assertRejected(Observation{ID: "STC-01", At: testBase, Status: Stale}, "stale")
	assertRejected(Observation{ID: "STC-01", At: testBase, Status: Status("고장원문")}, "고장원문")
	assertRejected(Observation{ID: "STC-01", Status: Normal})
	assertRejected(
		Observation{ID: "STC-01", At: future, Status: Normal},
		future.Format(time.RFC3339Nano),
	)
	assertRejected(
		Observation{
			ID:      "STC-01",
			At:      testBase,
			Status:  Offline,
			Signals: map[string]string{"비밀키": "비밀값"},
		},
		"비밀키",
		"비밀값",
	)

	before := engine.Snapshot(now, "")
	if len(before.History) != 0 {
		t.Fatalf("거절된 입력이 이력을 만듦: %d", len(before.History))
	}
	for _, device := range before.Devices {
		if device.Status != Unknown || device.LastAttempt != nil || device.LastSuccess != nil {
			t.Fatalf("거절된 입력이 상태를 바꿈: %+v", device)
		}
	}

	mustApply(t, engine, Observation{ID: "STC-01", At: testBase, Status: Normal}, now)
	after := engine.Snapshot(now, "")
	if got := deviceByID(t, after, "STC-01"); got.Status != Normal {
		t.Fatalf("거절 뒤 정상 관측 실패: %q", got.Status)
	}
}

func TestApplyIdempotentPerAssetAndClonesSignals(t *testing.T) {
	engine := New("file", time.Hour)
	now := testAt(60)
	signals := map[string]string{"전류": "12.5"}

	mustApply(t, engine, Observation{
		ID:      "STC-01",
		At:      testAt(0),
		Status:  Normal,
		Signals: signals,
	}, now)
	signals["전류"] = "0"

	snapshot := engine.Snapshot(now, "")
	device := deviceByID(t, snapshot, "STC-01")
	if device.Status != Normal || device.Reason != "정상 동작" {
		t.Fatalf("첫 정상 관측: %+v", device)
	}
	assertTimePtr(t, "Since", device.Since, testAt(0))
	assertTimePtr(t, "LastAttempt", device.LastAttempt, testAt(0))
	assertTimePtr(t, "LastSuccess", device.LastSuccess, testAt(0))
	if device.LastStatus != Normal || device.LastReason != "정상 동작" {
		t.Fatalf("마지막 성공값: %+v", device)
	}
	if device.Signals["전류"] != "12.5" {
		t.Fatalf("신호 복사 실패: %+v", device.Signals)
	}
	if len(snapshot.History) != 0 {
		t.Fatalf("unknown→normal 이력 기록됨: %+v", snapshot.History)
	}

	// 동일 시각과 과거 시각은 다른 상태여도 멱등하게 무시한다.
	mustApply(t, engine, Observation{
		ID:      "STC-01",
		At:      testAt(0),
		Status:  Fault,
		Signals: map[string]string{"전류": "0"},
	}, now)
	mustApply(t, engine, Observation{
		ID:     "STC-01",
		At:     testAt(-1),
		Status: Warning,
	}, now)

	snapshot = engine.Snapshot(now, "")
	device = deviceByID(t, snapshot, "STC-01")
	if device.Status != Normal || device.LastStatus != Normal || device.Signals["전류"] != "12.5" {
		t.Fatalf("중복 관측이 상태를 바꿈: %+v", device)
	}
	if len(snapshot.History) != 0 {
		t.Fatalf("중복 관측이 이력을 만듦: %+v", snapshot.History)
	}

	// 같은 상태의 새 관측은 성공값을 갱신하지만 알람과 Since를 바꾸지 않는다.
	mustApply(t, engine, Observation{
		ID:     "STC-01",
		At:     testAt(20),
		Status: Normal,
		Reason: "정상 운전",
	}, testAt(30))
	snapshot = engine.Snapshot(testAt(30), "")
	device = deviceByID(t, snapshot, "STC-01")
	assertTimePtr(t, "Since 유지", device.Since, testAt(0))
	assertTimePtr(t, "LastAttempt 갱신", device.LastAttempt, testAt(20))
	assertTimePtr(t, "LastSuccess 갱신", device.LastSuccess, testAt(20))
	if device.Reason != "정상 운전" || device.LastReason != "정상 운전" {
		t.Fatalf("사유 갱신 실패: %+v", device)
	}
	if len(device.Signals) != 0 {
		t.Fatalf("신호 없는 성공 관측이 이전 신호를 남김: %+v", device.Signals)
	}
	if len(snapshot.History) != 0 {
		t.Fatalf("같은 상태 반복이 알람을 만듦: %+v", snapshot.History)
	}

	// 다른 설비는 더 이른 시각도 독립적으로 받아들인다.
	mustApply(t, engine, Observation{ID: "STC-02", At: testAt(-10), Status: Fault}, now)
	mustApply(t, engine, Observation{ID: "STC-02", At: testAt(-10), Status: Fault}, now)
	mustApply(t, engine, Observation{ID: "STC-02", At: testAt(-20), Status: Normal}, now)

	snapshot = engine.Snapshot(now, "")
	device = deviceByID(t, snapshot, "STC-02")
	if device.Status != Fault || device.Reason != "설비 장애 감지" {
		t.Fatalf("다른 설비 관측 실패: %+v", device)
	}
	assertTimePtr(t, "STC-02 Since", device.Since, testAt(-10))
	if len(snapshot.History) != 1 {
		t.Fatalf("STC-02 이력 수: %d", len(snapshot.History))
	}
	event := snapshot.History[0]
	if event.ID != "STC-02" || event.From != Unknown || event.To != Fault || !event.At.Equal(testAt(-10)) {
		t.Fatalf("STC-02 이벤트: %+v", event)
	}
}

func TestApplyOfflinePreservesLastSuccess(t *testing.T) {
	engine := New("file", 10*time.Second)
	t0 := testBase
	mustApply(t, engine, Observation{
		ID:      "STC-01",
		At:      t0,
		Status:  Warning,
		Reason:  "온도 상승",
		Signals: map[string]string{"온도": "80"},
	}, t0)

	offlineAt := t0.Add(5 * time.Second)
	mustApply(t, engine, Observation{ID: "STC-01", At: offlineAt, Status: Offline}, offlineAt)
	snapshot := engine.Snapshot(offlineAt, "")
	device := deviceByID(t, snapshot, "STC-01")
	if device.Status != Offline || device.Reason != "통신 실패" {
		t.Fatalf("오프라인 상태: %+v", device)
	}
	assertTimePtr(t, "Offline Since", device.Since, offlineAt)
	assertTimePtr(t, "Offline LastAttempt", device.LastAttempt, offlineAt)
	assertTimePtr(t, "Offline LastSuccess", device.LastSuccess, t0)
	if device.LastStatus != Warning || device.LastReason != "온도 상승" || device.Signals["온도"] != "80" {
		t.Fatalf("오프라인이 마지막 성공값을 덮음: %+v", device)
	}
	if len(snapshot.History) != 2 {
		t.Fatalf("이력 수: %d", len(snapshot.History))
	}
	if snapshot.History[0].From != Warning || snapshot.History[0].To != Offline ||
		!snapshot.History[0].At.Equal(offlineAt) {
		t.Fatalf("오프라인 이벤트: %+v", snapshot.History[0])
	}

	// 같은 오프라인 상태 반복은 통신 시각과 사유만 갱신한다.
	secondOffline := offlineAt.Add(time.Second)
	mustApply(t, engine, Observation{
		ID:     "STC-01",
		At:     secondOffline,
		Status: Offline,
		Reason: "케이블 단선",
	}, secondOffline)
	snapshot = engine.Snapshot(secondOffline, "")
	device = deviceByID(t, snapshot, "STC-01")
	if device.Status != Offline || device.Reason != "케이블 단선" {
		t.Fatalf("반복 오프라인 사유: %+v", device)
	}
	assertTimePtr(t, "오프라인 Since 유지", device.Since, offlineAt)
	assertTimePtr(t, "오프라인 LastAttempt 갱신", device.LastAttempt, secondOffline)
	assertTimePtr(t, "오프라인 LastSuccess 유지", device.LastSuccess, t0)
	if device.LastStatus != Warning || device.LastReason != "온도 상승" || device.Signals["온도"] != "80" {
		t.Fatalf("반복 오프라인이 성공값을 덮음: %+v", device)
	}
	if len(snapshot.History) != 2 {
		t.Fatalf("반복 오프라인 알람: %+v", snapshot.History)
	}

	// 명시적 오프라인은 만료보다 우선하고 sourceError와 별개다.
	snapshot = engine.Snapshot(t0.Add(100*time.Second), "파일 읽기 오류")
	device = deviceByID(t, snapshot, "STC-01")
	if device.Status != Offline || device.Reason != "케이블 단선" {
		t.Fatalf("만료가 오프라인을 덮음: %+v", device)
	}
	if snapshot.SourceError != "파일 읽기 오류" {
		t.Fatalf("SourceError: %q", snapshot.SourceError)
	}
	assertTimePtr(t, "오프라인 Since 유지", device.Since, offlineAt)
	if device.LastStatus != Warning || device.LastReason != "온도 상승" || device.Signals["온도"] != "80" {
		t.Fatalf("만료가 성공값을 덮음: %+v", device)
	}
	if len(snapshot.History) != 2 {
		t.Fatalf("오프라인 만료 이력 생성: %+v", snapshot.History)
	}

	// 성공 이력이 없는 설비의 첫 오프라인도 안전하다.
	firstOffline := offlineAt.Add(2 * time.Second)
	mustApply(t, engine, Observation{ID: "RGV-01", At: firstOffline, Status: Offline}, firstOffline)
	snapshot = engine.Snapshot(firstOffline, "")
	device = deviceByID(t, snapshot, "RGV-01")
	if device.Status != Offline || device.LastSuccess != nil || device.LastStatus != "" ||
		device.LastReason != "" || len(device.Signals) != 0 {
		t.Fatalf("첫 오프라인 상태: %+v", device)
	}
	assertTimePtr(t, "첫 오프라인 LastAttempt", device.LastAttempt, firstOffline)
	if len(snapshot.History) != 3 || snapshot.History[0].ID != "RGV-01" ||
		snapshot.History[0].From != Unknown || snapshot.History[0].To != Offline {
		t.Fatalf("첫 오프라인 이력: %+v", snapshot.History)
	}
}

func TestSnapshotStaleRecoveryAndSince(t *testing.T) {
	engine := New("file", 30*time.Second)
	t0 := testBase
	mustApply(t, engine, Observation{
		ID:      "STC-01",
		At:      t0,
		Status:  Fault,
		Reason:  "베어링 과열",
		Signals: map[string]string{"진동": "높음"},
	}, t0)

	snapshot := engine.Snapshot(t0.Add(29*time.Second), "")
	device := deviceByID(t, snapshot, "STC-01")
	if device.Status != Fault {
		t.Fatalf("만료 전 상태: %q", device.Status)
	}
	assertTimePtr(t, "만료 전 Since", device.Since, t0)
	if len(snapshot.History) != 1 {
		t.Fatalf("만료 전 이력: %+v", snapshot.History)
	}

	expiredAt := t0.Add(30 * time.Second)
	snapshot = engine.Snapshot(expiredAt, "")
	device = deviceByID(t, snapshot, "STC-01")
	if device.Status != Stale || device.Reason != "관측값 만료" {
		t.Fatalf("만료 상태: %+v", device)
	}
	assertTimePtr(t, "Stale Since", device.Since, expiredAt)
	assertTimePtr(t, "Stale LastAttempt", device.LastAttempt, t0)
	assertTimePtr(t, "Stale LastSuccess", device.LastSuccess, t0)
	if device.LastStatus != Fault || device.LastReason != "베어링 과열" || device.Signals["진동"] != "높음" {
		t.Fatalf("만료가 마지막 성공값을 덮음: %+v", device)
	}
	if len(snapshot.History) != 2 {
		t.Fatalf("만료 이력 수: %d", len(snapshot.History))
	}
	event := snapshot.History[0]
	if event.ID != "STC-01" || event.From != Fault || event.To != Stale ||
		event.Reason != "관측값 만료" || !event.At.Equal(expiredAt) {
		t.Fatalf("만료 이벤트: %+v", event)
	}

	later := engine.Snapshot(t0.Add(90*time.Second), "")
	device = deviceByID(t, later, "STC-01")
	if device.Status != Stale {
		t.Fatalf("지연 스냅샷 상태: %q", device.Status)
	}
	assertTimePtr(t, "Stale Since 유지", device.Since, expiredAt)
	if len(later.History) != 2 {
		t.Fatalf("만료 반복 이력: %+v", later.History)
	}

	recoveryAt := t0.Add(100 * time.Second)
	mustApply(t, engine, Observation{ID: "STC-01", At: recoveryAt, Status: Normal}, recoveryAt)
	snapshot = engine.Snapshot(recoveryAt.Add(time.Second), "")
	device = deviceByID(t, snapshot, "STC-01")
	if device.Status != Normal || device.Reason != "정상 동작" {
		t.Fatalf("복구 상태: %+v", device)
	}
	assertTimePtr(t, "복구 Since", device.Since, recoveryAt)
	assertTimePtr(t, "복구 LastSuccess", device.LastSuccess, recoveryAt)
	if device.LastStatus != Normal || device.LastReason != "정상 동작" || len(device.Signals) != 0 {
		t.Fatalf("복구 성공값: %+v", device)
	}
	if len(snapshot.History) != 3 {
		t.Fatalf("복구 이력 수: %d", len(snapshot.History))
	}
	event = snapshot.History[0]
	if event.From != Stale || event.To != Normal || !event.At.Equal(recoveryAt) || event.Reason != "정상 동작" {
		t.Fatalf("복구 이벤트: %+v", event)
	}
}

func TestOfflineAfterStaleRecoversExplicitly(t *testing.T) {
	engine := New("file", 10*time.Second)
	t0 := testBase
	mustApply(t, engine, Observation{ID: "STC-01", At: t0, Status: Normal}, t0)

	snapshot := engine.Snapshot(t0.Add(20*time.Second), "")
	device := deviceByID(t, snapshot, "STC-01")
	if device.Status != Stale || len(snapshot.History) != 1 {
		t.Fatalf("선행 만료 실패: %+v", device)
	}

	offlineAt := t0.Add(25 * time.Second)
	mustApply(t, engine, Observation{
		ID:     "STC-01",
		At:     offlineAt,
		Status: Offline,
		Reason: "현장 통신 두절",
	}, offlineAt)
	snapshot = engine.Snapshot(t0.Add(100*time.Second), "파일 읽기 오류")
	device = deviceByID(t, snapshot, "STC-01")
	if device.Status != Offline || device.Reason != "현장 통신 두절" {
		t.Fatalf("만료 뒤 오프라인: %+v", device)
	}
	assertTimePtr(t, "오프라인 Since", device.Since, offlineAt)
	assertTimePtr(t, "오프라인 LastSuccess", device.LastSuccess, t0)
	if device.LastStatus != Normal || device.LastReason != "정상 동작" {
		t.Fatalf("오프라인이 이전 성공값을 덮음: %+v", device)
	}
	if len(snapshot.History) != 2 {
		t.Fatalf("이력 수: %d", len(snapshot.History))
	}
	if snapshot.History[0].From != Stale || snapshot.History[0].To != Offline ||
		!snapshot.History[0].At.Equal(offlineAt) {
		t.Fatalf("오프라인 이벤트: %+v", snapshot.History[0])
	}

	recoveryAt := t0.Add(110 * time.Second)
	mustApply(t, engine, Observation{ID: "STC-01", At: recoveryAt, Status: Normal}, recoveryAt)
	snapshot = engine.Snapshot(recoveryAt, "")
	device = deviceByID(t, snapshot, "STC-01")
	if device.Status != Normal {
		t.Fatalf("오프라인 복구 상태: %q", device.Status)
	}
	assertTimePtr(t, "오프라인 복구 Since", device.Since, recoveryAt)
	if len(snapshot.History) != 3 || snapshot.History[0].From != Offline ||
		snapshot.History[0].To != Normal || !snapshot.History[0].At.Equal(recoveryAt) {
		t.Fatalf("오프라인 복구 이력: %+v", snapshot.History)
	}
}

func TestHistoryOrderingGapAndCap(t *testing.T) {
	t.Run("정렬과 공백", func(t *testing.T) {
		engine := New("file", time.Hour)
		now := testAt(600)
		mustApply(t, engine, Observation{ID: "STC-01", At: testAt(10), Status: Fault}, now)
		mustApply(t, engine, Observation{ID: "STC-02", At: testAt(5), Status: Warning}, now)
		mustApply(t, engine, Observation{ID: "CNV-01", At: testAt(8), Status: Fault}, now)
		mustApply(t, engine, Observation{ID: "STC-01", At: testAt(12), Status: Normal}, now)
		mustApply(t, engine, Observation{ID: "STC-03", At: testAt(11), Status: Normal}, now)

		snapshot := engine.Snapshot(now, "")
		if len(snapshot.History) != 4 {
			t.Fatalf("이력 수: %d", len(snapshot.History))
		}
		wantAt := []time.Time{testAt(12), testAt(10), testAt(8), testAt(5)}
		for i, want := range wantAt {
			if !snapshot.History[i].At.Equal(want) {
				t.Fatalf("이력 %d 시각: %s, 기대 %s", i,
					snapshot.History[i].At.Format(time.RFC3339Nano), want.Format(time.RFC3339Nano))
			}
		}
		if snapshot.History[0].ID != "STC-01" || snapshot.History[0].From != Fault || snapshot.History[0].To != Normal {
			t.Fatalf("최신 이력: %+v", snapshot.History[0])
		}

		// 같은 상태의 먼 간격 재생은 임의의 장애를 만들지 않는다.
		mustApply(t, engine, Observation{ID: "STC-01", At: testAt(500), Status: Normal}, now)
		snapshot = engine.Snapshot(now, "")
		if len(snapshot.History) != 4 {
			t.Fatalf("공백 재생이 이력을 만듦: %+v", snapshot.History)
		}
		if got := deviceByID(t, snapshot, "STC-01"); got.Status != Normal {
			t.Fatalf("공백 재생 상태: %q", got.Status)
		}
	})

	t.Run("상한 200", func(t *testing.T) {
		engine := New("file", time.Hour)
		now := testAt(300)
		for i := 1; i <= 205; i++ {
			status := Fault
			if i%2 == 0 {
				status = Normal
			}
			mustApply(t, engine, Observation{ID: "STC-01", At: testAt(i), Status: status}, now)
		}

		snapshot := engine.Snapshot(now, "")
		if len(snapshot.History) != 200 {
			t.Fatalf("이력 상한: %d, 기대 200", len(snapshot.History))
		}
		if !snapshot.History[0].At.Equal(testAt(205)) || !snapshot.History[199].At.Equal(testAt(6)) {
			t.Fatalf("이력 범위: %s ~ %s",
				snapshot.History[0].At.Format(time.RFC3339Nano),
				snapshot.History[199].At.Format(time.RFC3339Nano))
		}
		for i := 1; i < len(snapshot.History); i++ {
			if snapshot.History[i-1].At.Before(snapshot.History[i].At) {
				t.Fatalf("이력 정렬 깨짐: %d", i)
			}
		}
		if snapshot.History[0].To != Fault || snapshot.History[199].To != Normal {
			t.Fatalf("이력 양 끝 상태: %+v / %+v", snapshot.History[0], snapshot.History[199])
		}
	})
}

func TestPastFilePlaybackStaysTimeConsistent(t *testing.T) {
	engine := New("file", 10*time.Second)
	nowCall := testBase.Add(time.Hour)

	lines := []Observation{
		{ID: "STC-01", At: testAt(30), Status: Fault, Reason: "원격 장애"},
		{ID: "STC-02", At: testAt(10), Status: Warning},
		{ID: "STC-01", At: testAt(50), Status: Normal},
	}
	for _, line := range lines {
		mustApply(t, engine, line, nowCall)
	}

	snapshot := engine.Snapshot(nowCall, "")
	wantOffsets := []int{60, 50, 30, 20, 10}
	if len(snapshot.History) != len(wantOffsets) {
		t.Fatalf("재생 이력 수: %d", len(snapshot.History))
	}
	for i, offset := range wantOffsets {
		if got := snapshot.History[i].At.Sub(testBase); got != time.Duration(offset)*time.Second {
			t.Fatalf("재생 이력 %d 오프셋: %s", i, got)
		}
	}
	if snapshot.History[0].From != Normal || snapshot.History[0].To != Stale || snapshot.History[0].ID != "STC-01" {
		t.Fatalf("재생 만료 이벤트: %+v", snapshot.History[0])
	}

	device := deviceByID(t, snapshot, "STC-01")
	if device.Status != Stale || device.LastStatus != Normal || device.LastReason != "정상 동작" {
		t.Fatalf("재생 STC-01: %+v", device)
	}
	assertTimePtr(t, "재생 STC-01 Since", device.Since, testAt(60))
	assertTimePtr(t, "재생 STC-01 LastSuccess", device.LastSuccess, testAt(50))

	second := deviceByID(t, snapshot, "STC-02")
	if second.Status != Stale || second.LastStatus != Warning || second.LastReason != "설비 경고 감지" {
		t.Fatalf("재생 STC-02: %+v", second)
	}
	assertTimePtr(t, "재생 STC-02 Since", second.Since, testAt(20))

	// 같은 파일을 다시 읽어도 이력과 상태가 변하지 않는다.
	for _, line := range lines {
		mustApply(t, engine, line, nowCall)
	}
	replayed := engine.Snapshot(nowCall, "")
	if len(replayed.History) != len(snapshot.History) {
		t.Fatalf("재읽기 이력 수: %d", len(replayed.History))
	}
	for i := range replayed.History {
		if replayed.History[i] != snapshot.History[i] {
			t.Fatalf("재읽기 이력 %d 변경: %+v", i, replayed.History[i])
		}
	}

	// 재생 뒤 새 관측은 과거 만료 시각보다 뒤에 정렬되어 복구된다.
	liveAt := testBase.Add(2 * time.Hour)
	snapshotNow := liveAt.Add(5 * time.Second)
	mustApply(t, engine, Observation{ID: "STC-01", At: liveAt, Status: Normal}, snapshotNow)
	snapshot = engine.Snapshot(snapshotNow, "")
	device = deviceByID(t, snapshot, "STC-01")
	if device.Status != Normal {
		t.Fatalf("재생 뒤 복구 상태: %q", device.Status)
	}
	assertTimePtr(t, "재생 뒤 복구 Since", device.Since, liveAt)
	if len(snapshot.History) != 6 {
		t.Fatalf("재생 뒤 이력 수: %d", len(snapshot.History))
	}
	if !snapshot.History[0].At.Equal(liveAt) || snapshot.History[0].From != Stale ||
		snapshot.History[0].To != Normal {
		t.Fatalf("재생 뒤 복구 이벤트: %+v", snapshot.History[0])
	}
	for i := 1; i < len(snapshot.History); i++ {
		if snapshot.History[i-1].At.Before(snapshot.History[i].At) {
			t.Fatalf("재생 뒤 이력 정렬 깨짐: %d", i)
		}
	}
}

func TestSourceErrorDoesNotClearFaultAndSnapshotIsIsolated(t *testing.T) {
	engine := New("file", time.Hour)
	t0 := testBase
	mustApply(t, engine, Observation{
		ID:      "STC-01",
		At:      t0,
		Status:  Fault,
		Reason:  "과열",
		Signals: map[string]string{"온도": "90"},
	}, t0)

	first := engine.Snapshot(t0.Add(time.Second), "파일 읽기 오류")
	firstDevice := deviceByID(t, first, "STC-01")
	if firstDevice.Status != Fault || first.SourceError != "파일 읽기 오류" {
		t.Fatalf("초기 장애 스냅샷: %+v / %q", firstDevice, first.SourceError)
	}

	// 입력이 없고 파일 오류가 있어도 기존 장애를 해제하지 않는다.
	withError := engine.Snapshot(t0.Add(2*time.Second), "파일 읽기 오류")
	withErrorDevice := deviceByID(t, withError, "STC-01")
	if withErrorDevice.Status != Fault || withErrorDevice.LastStatus != Fault ||
		len(withError.History) != 1 {
		t.Fatalf("sourceError가 장애를 해제함: %+v / %+v", withErrorDevice, withError.History)
	}

	// 반환된 스냅샷을 변조해도 엔진 내부 상태는 유지된다.
	mutable := deviceByID(t, first, "STC-01")
	mutablePointer := &first.Devices[0]
	if mutable.ID != "STC-01" {
		t.Fatalf("설비 순서 가정 위반: %s", mutable.ID)
	}
	mutablePointer.Status = Normal
	mutablePointer.Reason = "변조"
	mutablePointer.Asset.Name = "변조"
	mutablePointer.Signals["온도"] = "0"
	if mutablePointer.Since == nil || mutablePointer.LastAttempt == nil || mutablePointer.LastSuccess == nil {
		t.Fatalf("변조할 시각 필드 없음: %+v", mutablePointer)
	}
	*mutablePointer.Since = t0.Add(time.Hour)
	*mutablePointer.LastAttempt = t0.Add(time.Hour)
	*mutablePointer.LastSuccess = t0.Add(time.Hour)
	first.History[0].Reason = "변조"

	second := engine.Snapshot(t0.Add(2*time.Second), "")
	device := deviceByID(t, second, "STC-01")
	if device.Status != Fault || device.Reason != "과열" || device.Asset.Name != "스태커 크레인 01" {
		t.Fatalf("스냅샷 변조가 엔진에 반영됨: %+v", device)
	}
	assertTimePtr(t, "격리 Since", device.Since, t0)
	assertTimePtr(t, "격리 LastAttempt", device.LastAttempt, t0)
	assertTimePtr(t, "격리 LastSuccess", device.LastSuccess, t0)
	if device.LastStatus != Fault || device.LastReason != "과열" || device.Signals["온도"] != "90" {
		t.Fatalf("격리 성공값: %+v", device)
	}
	if len(second.History) != 1 || second.History[0].Reason != "과열" {
		t.Fatalf("격리 이력: %+v", second.History)
	}
	if second.SourceError != "" {
		t.Fatalf("격리 SourceError: %q", second.SourceError)
	}

	// 입력이 전혀 없는 새 엔진은 오류가 있어도 unknown이며 장애를 만들지 않는다.
	empty := New("file", time.Hour)
	emptySnapshot := empty.Snapshot(t0, "파일 읽기 오류")
	if len(emptySnapshot.History) != 0 || len(emptySnapshot.Devices) != 14 {
		t.Fatalf("빈 스냅샷: %+v", emptySnapshot)
	}
	for _, item := range emptySnapshot.Devices {
		if item.Status != Unknown {
			t.Fatalf("빈 스냅샷 상태: %+v", item)
		}
	}
}

func TestDefaultReasonsAndFirstTransitionRules(t *testing.T) {
	engine := New("file", 10*time.Second)
	t0 := testBase
	mustApply(t, engine, Observation{ID: "STC-01", At: t0, Status: Normal}, t0)
	mustApply(t, engine, Observation{ID: "STC-02", At: t0, Status: Warning, Reason: "   "}, t0)
	mustApply(t, engine, Observation{ID: "STC-03", At: t0, Status: Fault}, t0)
	mustApply(t, engine, Observation{ID: "STC-04", At: t0, Status: Offline}, t0)

	snapshot := engine.Snapshot(t0, "")
	wantReasons := map[string]string{
		"STC-01": "정상 동작",
		"STC-02": "설비 경고 감지",
		"STC-03": "설비 장애 감지",
		"STC-04": "통신 실패",
		"PLC-01": "관측 정보 없음",
	}
	for id, want := range wantReasons {
		if got := deviceByID(t, snapshot, id); got.Reason != want {
			t.Fatalf("%s 기본 사유: %q, 기대 %q", id, got.Reason, want)
		}
	}
	if len(snapshot.History) != 3 {
		t.Fatalf("첫 전환 이력 수: %d, %+v", len(snapshot.History), snapshot.History)
	}
	for _, event := range snapshot.History {
		if event.From != Unknown || event.To == Normal {
			t.Fatalf("첫 전환 규칙 위반: %+v", event)
		}
	}

	expired := engine.Snapshot(t0.Add(11*time.Second), "")
	if got := deviceByID(t, expired, "STC-01"); got.Status != Stale || got.Reason != "관측값 만료" {
		t.Fatalf("기본 만료 사유: %+v", got)
	}
	if got := deviceByID(t, expired, "STC-04"); got.Status != Offline || got.Reason != "통신 실패" {
		t.Fatalf("오프라인 우선 규칙: %+v", got)
	}
	if len(expired.History) != 6 {
		t.Fatalf("만료 포함 이력 수: %d, %+v", len(expired.History), expired.History)
	}
}
