package monitor

import (
	"errors"
	"sort"
	"strings"
	"time"
)

const maxHistory = 200

var (
	errInvalidAssetID = errors.New("설비 ID가 올바르지 않습니다.")
	errInvalidStatus  = errors.New("관측 상태가 올바르지 않습니다.")
	errMissingTime    = errors.New("관측 시각이 필요합니다.")
	errFutureTime     = errors.New("관측 시각은 현재 시각보다 늦을 수 없습니다.")
	errOfflineSignals = errors.New("통신 실패 관측에는 신호 값을 담을 수 없습니다.")
)

// Inventory는 고정 예시 설비 배치의 새 목록을 반환한다.
func Inventory() []Asset {
	return []Asset{
		{ID: "STC-01", Kind: "스태커 크레인", Name: "스태커 크레인 01", Zone: "보관 구역"},
		{ID: "STC-02", Kind: "스태커 크레인", Name: "스태커 크레인 02", Zone: "보관 구역"},
		{ID: "STC-03", Kind: "스태커 크레인", Name: "스태커 크레인 03", Zone: "보관 구역"},
		{ID: "STC-04", Kind: "스태커 크레인", Name: "스태커 크레인 04", Zone: "보관 구역"},
		{ID: "CNV-01", Kind: "컨베이어", Name: "컨베이어 01", Zone: "입고 구역"},
		{ID: "CNV-02", Kind: "컨베이어", Name: "컨베이어 02", Zone: "입고 구역"},
		{ID: "CNV-03", Kind: "컨베이어", Name: "컨베이어 03", Zone: "출고 구역"},
		{ID: "CNV-04", Kind: "컨베이어", Name: "컨베이어 04", Zone: "출고 구역"},
		{ID: "RGV-01", Kind: "레일 이송차", Name: "레일 이송차 01", Zone: "이송 구역"},
		{ID: "RGV-02", Kind: "레일 이송차", Name: "레일 이송차 02", Zone: "이송 구역"},
		{ID: "GTR-01", Kind: "갠트리", Name: "갠트리 01", Zone: "이송 구역"},
		{ID: "BAR-01", Kind: "바코드 리더", Name: "바코드 리더 01", Zone: "입고 구역"},
		{ID: "PLC-01", Kind: "제어기", Name: "제어기 01", Zone: "제어 구역"},
		{ID: "PLC-02", Kind: "제어기", Name: "제어기 02", Zone: "제어 구역"},
	}
}

// Engine은 정규화된 관측을 설비별 현재 상태와 제한된 이력으로 투영한다.
// 단일 goroutine에서 순차 호출하는 용도이며 내부 상태를 출력하지 않는다.
type Engine struct {
	mode       string
	staleAfter time.Duration
	states     []*deviceState
	byID       map[string]*deviceState
	history    []Event
}

type deviceState struct {
	asset Asset

	status   Status
	reason   string
	since    time.Time
	hasSince bool

	lastAttempt time.Time
	hasAttempt  bool

	lastSuccess time.Time
	hasSuccess  bool
	lastStatus  Status
	lastReason  string
	signals     map[string]string
	trends      []Trend
}

// New는 빈 관측 상태의 엔진을 만든다.
func New(mode string, staleAfter time.Duration) *Engine {
	switch mode {
	case "idle", "file", "demo":
	default:
		mode = "idle"
	}
	if staleAfter < 0 {
		staleAfter = 0
	}

	assets := Inventory()
	e := &Engine{
		mode:       mode,
		staleAfter: staleAfter,
		states:     make([]*deviceState, 0, len(assets)),
		byID:       make(map[string]*deviceState, len(assets)),
		history:    make([]Event, 0),
	}
	for _, asset := range assets {
		state := &deviceState{
			asset:  asset,
			status: Unknown,
			reason: defaultReason(Unknown),
		}
		e.states = append(e.states, state)
		e.byID[asset.ID] = state
	}
	return e
}

// Apply는 관측 한 건을 반영한다. 검증에 실패한 입력은 상태를 바꾸지 않는다.
func (e *Engine) Apply(o Observation, now time.Time) error {
	state, ok := e.byID[o.ID]
	if !ok {
		return errInvalidAssetID
	}
	if !isObservedStatus(o.Status) {
		return errInvalidStatus
	}
	if o.At.IsZero() {
		return errMissingTime
	}
	if o.At.After(now) {
		return errFutureTime
	}
	if o.Status == Offline && len(o.Signals) > 0 {
		return errOfflineSignals
	}

	// 같은 설비의 과거 시각이나 동일 시각 재입력은 멱등하게 무시한다.
	if state.hasAttempt && !o.At.After(state.lastAttempt) {
		return nil
	}

	reason := observationReason(o.Status, o.Reason)
	state.lastAttempt = o.At
	state.hasAttempt = true

	if o.Status == Offline {
		// 통신 실패는 성공값(LastStatus, LastReason, Signals)을 덮지 않는다.
		e.transition(state, o.At, Offline, reason)
		return nil
	}

	e.recordTrends(state, o)
	state.lastSuccess = o.At
	state.hasSuccess = true
	state.lastStatus = o.Status
	state.lastReason = reason
	state.signals = cloneSignals(o.Signals)
	e.transition(state, o.At, o.Status, reason)
	return nil
}

// Snapshot은 현재 시각 기준의 읽기 전용 사본을 반환한다.
func (e *Engine) Snapshot(now time.Time, sourceError string) Snapshot {
	for _, state := range e.states {
		e.refreshStale(state, now)
	}

	devices := make([]Device, 0, len(e.states))
	for _, state := range e.states {
		device := Device{
			Asset:  state.asset,
			Status: state.status,
			Reason: state.reason,
			Trends: cloneTrends(state.trends),
		}
		if state.hasSince {
			device.Since = cloneTime(state.since)
		}
		if state.hasAttempt {
			device.LastAttempt = cloneTime(state.lastAttempt)
		}
		if state.hasSuccess {
			device.LastSuccess = cloneTime(state.lastSuccess)
			device.LastStatus = state.lastStatus
			device.LastReason = state.lastReason
			device.Signals = cloneSignals(state.signals)
		}
		devices = append(devices, device)
	}

	history := make([]Event, len(e.history))
	copy(history, e.history)

	return Snapshot{
		At:           now,
		Mode:         e.mode,
		SourceError:  sourceError,
		StaleSeconds: e.staleAfter.Seconds(),
		Devices:      devices,
		History:      history,
	}
}

func (e *Engine) refreshStale(state *deviceState, now time.Time) {
	if e.staleAfter <= 0 || !state.hasSuccess {
		return
	}
	if state.status == Offline || state.status == Stale {
		return
	}

	expiredAt := state.lastSuccess.Add(e.staleAfter)
	if now.Before(expiredAt) {
		return
	}
	e.transition(state, expiredAt, Stale, defaultReason(Stale))
}

func (e *Engine) transition(state *deviceState, at time.Time, to Status, reason string) {
	from := state.status
	state.status = to
	state.reason = reason
	if from == to {
		return
	}

	state.since = at
	state.hasSince = true

	if from == Unknown && to == Normal {
		return
	}
	e.addEvent(Event{
		At:     at,
		ID:     state.asset.ID,
		From:   from,
		To:     to,
		Reason: reason,
	})
}

// addEvent는 최신순 정렬을 유지하며 최근 maxHistory건만 보관한다.
func (e *Engine) addEvent(event Event) {
	pos := sort.Search(len(e.history), func(i int) bool {
		return e.history[i].At.Before(event.At)
	})
	if pos >= maxHistory {
		return
	}
	if len(e.history) < maxHistory {
		e.history = append(e.history, Event{})
	}
	copy(e.history[pos+1:], e.history[pos:])
	e.history[pos] = event
}

func isObservedStatus(status Status) bool {
	switch status {
	case Normal, Warning, Fault, Offline:
		return true
	default:
		return false
	}
}

func observationReason(status Status, reason string) string {
	if strings.TrimSpace(reason) != "" {
		return reason
	}
	return defaultReason(status)
}

func defaultReason(status Status) string {
	switch status {
	case Normal:
		return "정상 동작"
	case Warning:
		return "설비 경고 감지"
	case Fault:
		return "설비 장애 감지"
	case Offline:
		return "통신 실패"
	case Stale:
		return "관측값 만료"
	default:
		return "관측 정보 없음"
	}
}

func cloneSignals(source map[string]string) map[string]string {
	if len(source) == 0 {
		return nil
	}
	clone := make(map[string]string, len(source))
	for key, value := range source {
		clone[key] = value
	}
	return clone
}

func cloneTime(value time.Time) *time.Time {
	clone := value
	return &clone
}
