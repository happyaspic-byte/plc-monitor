package feed

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"plc-monitor/internal/monitor"
)

type delivered struct {
	obs monitor.Observation
	now time.Time
}

func mustJSON(t *testing.T, value any) string {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("JSON 생성 실패: %v", err)
	}
	return string(data)
}

func writeFeed(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("피드 작성 실패: %v", err)
	}
}

func appendFeed(t *testing.T, path, content string) {
	t.Helper()
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		t.Fatalf("피드 열기 실패: %v", err)
	}
	if _, err := file.WriteString(content); err != nil {
		file.Close()
		t.Fatalf("피드 추가 실패: %v", err)
	}
	if err := file.Close(); err != nil {
		t.Fatalf("피드 닫기 실패: %v", err)
	}
}

func collect(dst *[]delivered) func(monitor.Observation, time.Time) error {
	return func(obs monitor.Observation, now time.Time) error {
		*dst = append(*dst, delivered{obs: obs, now: now})
		return nil
	}
}

func assertHidden(t *testing.T, err error, forbidden ...string) {
	t.Helper()
	if err == nil {
		t.Fatal("오류가 nil입니다")
	}
	message := err.Error()
	for _, item := range forbidden {
		if item != "" && strings.Contains(message, item) {
			t.Fatalf("오류에 숨겨야 할 값이 노출됨: %q in %q", item, message)
		}
	}
}

func TestReadParsesFeedAndPreservesFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "feed.jsonl")
	at1 := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	at2 := at1.Add(2 * time.Second)
	first := monitor.Observation{
		ID:      "STC-01",
		At:      at1,
		Status:  monitor.Normal,
		Reason:  "정상 동작",
		Signals: map[string]string{"온도": "24.5", "속도": "0"},
	}
	second := monitor.Observation{
		ID:     "CNV-02",
		At:     at2,
		Status: monitor.Offline,
		Reason: "통신 실패",
	}
	content := mustJSON(t, first) + "\n" + mustJSON(t, second)
	writeFeed(t, path, content)
	before, err := os.Stat(path)
	if err != nil {
		t.Fatalf("초기 파일 정보 실패: %v", err)
	}

	var got []delivered
	now := time.Date(2027, 1, 1, 11, 0, 0, 0, time.UTC) // 관측 시각보다 이른 시각이어도 리더는 거절하지 않는다.
	reader := New(path)
	if err := reader.Read(now, collect(&got)); err != nil {
		t.Fatalf("읽기 실패: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("전달 건수 = %d, want 2", len(got))
	}
	if got[0].obs.ID != first.ID || !got[0].obs.At.Equal(at1) ||
		got[0].obs.Status != monitor.Normal || got[0].obs.Reason != first.Reason ||
		!reflect.DeepEqual(got[0].obs.Signals, first.Signals) {
		t.Fatalf("첫 관측 불일치: %+v", got[0].obs)
	}
	if !got[0].now.Equal(now) || !got[1].now.Equal(now) {
		t.Fatalf("전달 시각 불일치: %+v", got)
	}
	if got[1].obs.ID != second.ID || !got[1].obs.At.Equal(at2) ||
		got[1].obs.Status != monitor.Offline || got[1].obs.Reason != second.Reason {
		t.Fatalf("둘째 관측 불일치: %+v", got[1].obs)
	}

	afterBytes, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("원본 재읽기 실패: %v", err)
	}
	after, err := os.Stat(path)
	if err != nil {
		t.Fatalf("원본 정보 실패: %v", err)
	}
	if string(afterBytes) != content || after.Mode().Perm() != before.Mode().Perm() ||
		!after.ModTime().Equal(before.ModTime()) {
		t.Fatal("원본 파일이 변경됨")
	}

	if err := reader.Read(now.Add(PollInterval), collect(&got)); err != nil {
		t.Fatalf("변경 없는 재읽기 실패: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("변경 없는 tick에서 중복 전달: %d", len(got))
	}
}

func TestReadPassesDuplicateObservations(t *testing.T) {
	path := filepath.Join(t.TempDir(), "feed.jsonl")
	line := mustJSON(t, monitor.Observation{
		ID:     "STC-01",
		At:     time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC),
		Status: monitor.Normal,
	})
	writeFeed(t, path, line+"\n"+line+"\n")

	var got []delivered
	if err := New(path).Read(time.Date(2027, 1, 1, 12, 0, 1, 0, time.UTC), collect(&got)); err != nil {
		t.Fatalf("읽기 실패: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("중복 줄 전달 건수 = %d, want 2", len(got))
	}
}

func TestReadAppendsIncrementallyAndHandlesOpenFinalLine(t *testing.T) {
	path := filepath.Join(t.TempDir(), "feed.jsonl")
	at := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	line1 := mustJSON(t, monitor.Observation{ID: "STC-01", At: at, Status: monitor.Normal})
	line2 := mustJSON(t, monitor.Observation{ID: "CNV-01", At: at.Add(time.Second), Status: monitor.Warning})
	line3 := mustJSON(t, monitor.Observation{ID: "RGV-01", At: at.Add(2 * time.Second), Status: monitor.Fault})
	writeFeed(t, path, line1)

	var got []delivered
	now := at.Add(time.Minute)
	reader := New(path)
	if err := reader.Read(now, collect(&got)); err != nil {
		t.Fatalf("첫 읽기 실패: %v", err)
	}
	if len(got) != 1 || got[0].obs.ID != "STC-01" {
		t.Fatalf("첫 전달 불일치: %+v", got)
	}

	appendFeed(t, path, "\n"+line2)
	if err := reader.Read(now.Add(PollInterval), collect(&got)); err != nil {
		t.Fatalf("추가 읽기 실패: %v", err)
	}
	if len(got) != 2 || got[1].obs.ID != "CNV-01" {
		t.Fatalf("추가 전달 불일치: %+v", got)
	}

	appendFeed(t, path, "\n"+line3+"\n")
	if err := reader.Read(now.Add(2*PollInterval), collect(&got)); err != nil {
		t.Fatalf("둘째 추가 읽기 실패: %v", err)
	}
	if len(got) != 3 || got[2].obs.ID != "RGV-01" {
		t.Fatalf("둘째 추가 전달 불일치: %+v", got)
	}

	if err := reader.Read(now.Add(3*PollInterval), collect(&got)); err != nil {
		t.Fatalf("변경 없는 읽기 실패: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("변경 없는 tick에서 중복 전달: %d", len(got))
	}
}

func TestReadRejectsAppendWithoutSeparatorAndRecoversOnRewrite(t *testing.T) {
	path := filepath.Join(t.TempDir(), "feed.jsonl")
	at := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	line1 := mustJSON(t, monitor.Observation{ID: "STC-01", At: at, Status: monitor.Normal})
	line2 := mustJSON(t, monitor.Observation{ID: "CNV-01", At: at.Add(time.Second), Status: monitor.Warning})
	writeFeed(t, path, line1)

	var got []delivered
	now := at.Add(time.Minute)
	reader := New(path)
	if err := reader.Read(now, collect(&got)); err != nil {
		t.Fatalf("첫 읽기 실패: %v", err)
	}

	appendFeed(t, path, line2)
	err := reader.Read(now.Add(PollInterval), collect(&got))
	if !errors.Is(err, errLineSeparator) {
		t.Fatalf("줄 구분 오류 = %v, want %v", err, errLineSeparator)
	}
	assertHidden(t, err, path, "CNV-01")
	if len(got) != 1 {
		t.Fatalf("오류 줄이 적용됨: %d", len(got))
	}

	writeFeed(t, path, line1+"\n"+line2+"\n")
	if err := reader.Read(now.Add(2*PollInterval), collect(&got)); err != nil {
		t.Fatalf("재작성 복구 실패: %v", err)
	}
	if len(got) != 2 || got[1].obs.ID != "CNV-01" {
		t.Fatalf("복구 전달 불일치: %+v", got)
	}
}

func TestReadTruncatedLastLineRecoversNextPoll(t *testing.T) {
	path := filepath.Join(t.TempDir(), "feed.jsonl")
	at := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	line1 := mustJSON(t, monitor.Observation{ID: "STC-01", At: at, Status: monitor.Normal})
	line2 := mustJSON(t, monitor.Observation{ID: "CNV-02", At: at.Add(time.Second), Status: monitor.Warning, Reason: "점검"})
	cut := len(line2) / 2
	partial := line2[:cut]
	writeFeed(t, path, line1+"\n"+partial)

	var got []delivered
	now := at.Add(time.Minute)
	reader := New(path)
	err := reader.Read(now, collect(&got))
	if !errors.Is(err, errLineInvalid) {
		t.Fatalf("잘린 줄 오류 = %v, want %v", err, errLineInvalid)
	}
	assertHidden(t, err, path, "CNV-02", partial)
	if len(got) != 1 || got[0].obs.ID != "STC-01" {
		t.Fatalf("잘린 줄 이전 전달 불일치: %+v", got)
	}

	appendFeed(t, path, line2[cut:])
	if err := reader.Read(now.Add(PollInterval), collect(&got)); err != nil {
		t.Fatalf("복구 읽기 실패: %v", err)
	}
	if len(got) != 2 || got[1].obs.ID != "CNV-02" {
		t.Fatalf("복구 전달 불일치: %+v", got)
	}

	if err := reader.Read(now.Add(2*PollInterval), collect(&got)); err != nil {
		t.Fatalf("변경 없는 읽기 실패: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("복구 후 중복 전달: %d", len(got))
	}
}

func TestReadApplyErrorRetriesSameLineOnNextPoll(t *testing.T) {
	path := filepath.Join(t.TempDir(), "feed.jsonl")
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	line1 := mustJSON(t, monitor.Observation{ID: "STC-01", At: now.Add(-time.Minute), Status: monitor.Normal})
	line2 := mustJSON(t, monitor.Observation{ID: "CNV-02", At: now.Add(time.Hour), Status: monitor.Warning})
	line3 := mustJSON(t, monitor.Observation{ID: "RGV-01", At: now.Add(-time.Second), Status: monitor.Fault})
	writeFeed(t, path, line1+"\n"+line2+"\n"+line3+"\n")

	errFuture := errors.New("관측 시각이 현재보다 미래입니다.")
	var attempts []string
	var got []delivered
	apply := func(obs monitor.Observation, callNow time.Time) error {
		attempts = append(attempts, obs.ID)
		if obs.At.After(callNow) {
			return errFuture
		}
		got = append(got, delivered{obs: obs, now: callNow})
		return nil
	}

	reader := New(path)
	err := reader.Read(now, apply)
	if !errors.Is(err, errFuture) {
		t.Fatalf("apply 오류 = %v, want %v", err, errFuture)
	}
	if !reflect.DeepEqual(attempts, []string{"STC-01", "CNV-02"}) || len(got) != 1 {
		t.Fatalf("첫 시도 불일치: attempts=%v got=%d", attempts, len(got))
	}

	err = reader.Read(now.Add(PollInterval-time.Millisecond), apply)
	if !errors.Is(err, errFuture) {
		t.Fatalf("폴링 간격 내 오류 = %v, want %v", err, errFuture)
	}
	if len(attempts) != 2 {
		t.Fatalf("폴링 간격 내 재시도됨: %v", attempts)
	}

	retryNow := now.Add(time.Hour + PollInterval)
	if err := reader.Read(retryNow, apply); err != nil {
		t.Fatalf("재시도 실패: %v", err)
	}
	wantAttempts := []string{"STC-01", "CNV-02", "CNV-02", "RGV-01"}
	if !reflect.DeepEqual(attempts, wantAttempts) {
		t.Fatalf("재시도 순서 = %v, want %v", attempts, wantAttempts)
	}
	if len(got) != 3 || got[1].obs.ID != "CNV-02" || got[2].obs.ID != "RGV-01" {
		t.Fatalf("재시도 전달 불일치: %+v", got)
	}
	if !got[1].now.Equal(retryNow) || !got[2].now.Equal(retryNow) {
		t.Fatalf("재시도 시각 불일치: %+v", got)
	}
}

func TestReadReplacementKeepsUpsertInputs(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "feed.jsonl")
	at := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	old1 := monitor.Observation{ID: "STC-01", At: at, Status: monitor.Normal, Reason: "초기"}
	old2 := monitor.Observation{ID: "CNV-01", At: at, Status: monitor.Fault, Reason: "고장"}
	writeFeed(t, path, mustJSON(t, old1)+"\n"+mustJSON(t, old2)+"\n")

	store := map[string]monitor.Observation{}
	apply := func(obs monitor.Observation, _ time.Time) error {
		store[obs.ID] = obs
		return nil
	}
	now := at.Add(time.Minute)
	reader := New(path)
	if err := reader.Read(now, apply); err != nil {
		t.Fatalf("첫 읽기 실패: %v", err)
	}
	if len(store) != 2 {
		t.Fatalf("초기 저장 건수 = %d, want 2", len(store))
	}

	new1 := monitor.Observation{ID: "STC-01", At: at.Add(time.Second), Status: monitor.Warning, Reason: "교체"}
	new2 := monitor.Observation{ID: "RGV-01", At: at.Add(time.Second), Status: monitor.Normal, Reason: "신규"}
	tmp := filepath.Join(dir, "feed.next")
	writeFeed(t, tmp, mustJSON(t, new1)+"\n"+mustJSON(t, new2)+"\n")
	if err := os.Rename(tmp, path); err != nil {
		t.Fatalf("파일 교체 실패: %v", err)
	}
	if err := reader.Read(now.Add(PollInterval), apply); err != nil {
		t.Fatalf("교체 읽기 실패: %v", err)
	}
	if len(store) != 3 {
		t.Fatalf("교체 후 저장 건수 = %d, want 3", len(store))
	}
	if store["STC-01"].Status != monitor.Warning || store["STC-01"].Reason != "교체" {
		t.Fatalf("갱신 관측 불일치: %+v", store["STC-01"])
	}
	if store["CNV-01"].Status != monitor.Fault {
		t.Fatalf("교체로 기존 관측이 삭제됨: %+v", store["CNV-01"])
	}
	if store["RGV-01"].Status != monitor.Normal {
		t.Fatalf("신규 관측 불일치: %+v", store["RGV-01"])
	}
}

func TestReadDetectsSameSizeRewriteAndTruncation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "feed.jsonl")
	at := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	now := at.Add(time.Minute)
	base := monitor.Observation{ID: "STC-01", At: at, Status: monitor.Fault, Reason: "AAAA"}
	updated := base
	updated.Reason = "BBBB"
	oldLine := mustJSON(t, base)
	newLine := mustJSON(t, updated)
	if len(oldLine) != len(newLine) {
		t.Fatalf("동일 크기 시험 준비 실패: %d != %d", len(oldLine), len(newLine))
	}

	writeFeed(t, path, oldLine+"\n")
	if err := os.Chtimes(path, now, now); err != nil {
		t.Fatalf("시각 설정 실패: %v", err)
	}
	store := map[string]monitor.Observation{}
	apply := func(obs monitor.Observation, _ time.Time) error {
		store[obs.ID] = obs
		return nil
	}
	reader := New(path)
	if err := reader.Read(now, apply); err != nil {
		t.Fatalf("첫 읽기 실패: %v", err)
	}
	if store["STC-01"].Reason != "AAAA" {
		t.Fatalf("초기 관측 불일치: %+v", store["STC-01"])
	}

	writeFeed(t, path, newLine+"\n")
	if err := os.Chtimes(path, now, now.Add(PollInterval)); err != nil {
		t.Fatalf("시각 변경 실패: %v", err)
	}
	if err := reader.Read(now.Add(PollInterval), apply); err != nil {
		t.Fatalf("동일 크기 재작성 읽기 실패: %v", err)
	}
	if store["STC-01"].Reason != "BBBB" {
		t.Fatalf("동일 크기 재작성 미반영: %+v", store["STC-01"])
	}

	shorter := monitor.Observation{ID: "CNV-01", At: at, Status: monitor.Normal}
	writeFeed(t, path, mustJSON(t, shorter)+"\n")
	if err := os.Chtimes(path, now, now.Add(2*PollInterval)); err != nil {
		t.Fatalf("시각 변경 실패: %v", err)
	}
	if err := reader.Read(now.Add(2*PollInterval), apply); err != nil {
		t.Fatalf("축소 재작성 읽기 실패: %v", err)
	}
	if store["CNV-01"].Status != monitor.Normal {
		t.Fatalf("축소 재작성 관측 불일치: %+v", store["CNV-01"])
	}
	if store["STC-01"].Status != monitor.Fault {
		t.Fatalf("축소 재작성으로 기존 관측이 삭제됨: %+v", store["STC-01"])
	}

	large1 := monitor.Observation{ID: "STC-01", At: at.Add(2 * time.Second), Status: monitor.Warning, Reason: "큰 재작성"}
	large2 := monitor.Observation{ID: "BAR-01", At: at.Add(2 * time.Second), Status: monitor.Normal}
	writeFeed(t, path, mustJSON(t, large1)+"\n"+mustJSON(t, large2)+"\n")
	if err := os.Chtimes(path, now, now.Add(3*PollInterval)); err != nil {
		t.Fatalf("시각 변경 실패: %v", err)
	}
	if err := reader.Read(now.Add(3*PollInterval), apply); err != nil {
		t.Fatalf("확대 재작성 읽기 실패: %v", err)
	}
	if store["STC-01"].Status != monitor.Warning || store["STC-01"].Reason != "큰 재작성" {
		t.Fatalf("확대 재작성 관측 불일치: %+v", store["STC-01"])
	}
	if _, ok := store["BAR-01"]; !ok {
		t.Fatalf("확대 재작성 신규 관측 누락: %+v", store)
	}
	if store["CNV-01"].Status != monitor.Normal {
		t.Fatalf("확대 재작성으로 기존 관측이 삭제됨: %+v", store["CNV-01"])
	}
}

func TestReadPollsEveryTwoSecondsAndRecoversClockRollback(t *testing.T) {
	if PollInterval != 2*time.Second {
		t.Fatalf("PollInterval = %v, want 2s", PollInterval)
	}
	path := filepath.Join(t.TempDir(), "feed.jsonl")
	writeFeed(t, path, "")
	at := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	now := at.Add(time.Minute)
	var got []delivered
	reader := New(path)
	if err := reader.Read(now, collect(&got)); err != nil {
		t.Fatalf("빈 파일 읽기 실패: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("빈 파일 전달 건수 = %d, want 0", len(got))
	}

	line1 := mustJSON(t, monitor.Observation{ID: "STC-01", At: at, Status: monitor.Normal})
	appendFeed(t, path, line1+"\n")
	if err := reader.Read(now.Add(PollInterval-time.Nanosecond), collect(&got)); err != nil {
		t.Fatalf("간격 내 읽기 실패: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("폴링 간격 전에 읽힘: %d", len(got))
	}
	if err := reader.Read(now.Add(PollInterval), collect(&got)); err != nil {
		t.Fatalf("폴링 읽기 실패: %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("폴링 후 전달 건수 = %d, want 1", len(got))
	}

	line2 := mustJSON(t, monitor.Observation{ID: "CNV-01", At: at.Add(time.Second), Status: monitor.Warning})
	appendFeed(t, path, line2+"\n")
	if err := reader.Read(now, collect(&got)); err != nil {
		t.Fatalf("시각 역행 복구 실패: %v", err)
	}
	if len(got) != 2 || got[1].obs.ID != "CNV-01" {
		t.Fatalf("시각 역행 후 전달 불일치: %+v", got)
	}

	line3 := mustJSON(t, monitor.Observation{ID: "RGV-01", At: at.Add(2 * time.Second), Status: monitor.Fault})
	appendFeed(t, path, line3+"\n")
	if err := reader.Read(now, collect(&got)); err != nil {
		t.Fatalf("동일 시각 읽기 실패: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("동일 시각에 읽힘: %d", len(got))
	}
	if err := reader.Read(now.Add(PollInterval), collect(&got)); err != nil {
		t.Fatalf("복구 후 폴링 실패: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("복구 후 전달 건수 = %d, want 3", len(got))
	}
}

func TestReadEnforcesFileLineAndRecordCaps(t *testing.T) {
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)

	t.Run("file size", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "feed.jsonl")
		file, err := os.Create(path)
		if err != nil {
			t.Fatalf("파일 생성 실패: %v", err)
		}
		if err := file.Truncate(maxFileBytes + 1); err != nil {
			file.Close()
			t.Fatalf("크기 설정 실패: %v", err)
		}
		if err := file.Close(); err != nil {
			t.Fatalf("파일 닫기 실패: %v", err)
		}
		applied := 0
		err = New(path).Read(now, func(monitor.Observation, time.Time) error {
			applied++
			return nil
		})
		if !errors.Is(err, errFileTooLarge) {
			t.Fatalf("파일 크기 오류 = %v, want %v", err, errFileTooLarge)
		}
		assertHidden(t, err, path)
		if applied != 0 {
			t.Fatalf("초과 파일 적용 건수 = %d, want 0", applied)
		}
	})

	t.Run("line length", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "feed.jsonl")
		writeFeed(t, path, strings.Repeat("x", maxLineBytes+1)+"\n")
		applied := 0
		err := New(path).Read(now, func(monitor.Observation, time.Time) error {
			applied++
			return nil
		})
		if !errors.Is(err, errLineTooLong) {
			t.Fatalf("줄 길이 오류 = %v, want %v", err, errLineTooLong)
		}
		assertHidden(t, err, path, strings.Repeat("x", 32))
		if applied != 0 {
			t.Fatalf("초과 줄 적용 건수 = %d, want 0", applied)
		}
	})

	t.Run("line length boundary", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "feed.jsonl")
		base := mustJSON(t, monitor.Observation{ID: "STC-01", At: now, Status: monitor.Normal})
		padded := base + strings.Repeat(" ", maxLineBytes-len(base))
		if len(padded) != maxLineBytes {
			t.Fatalf("시험 줄 길이 = %d, want %d", len(padded), maxLineBytes)
		}
		writeFeed(t, path, padded+"\n")
		var got []delivered
		if err := New(path).Read(now, collect(&got)); err != nil {
			t.Fatalf("경계 줄 읽기 실패: %v", err)
		}
		if len(got) != 1 {
			t.Fatalf("경계 줄 전달 건수 = %d, want 1", len(got))
		}
	})

	t.Run("record count", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "feed.jsonl")
		line := mustJSON(t, monitor.Observation{ID: "STC-01", At: now, Status: monitor.Normal})
		var builder strings.Builder
		builder.Grow((len(line) + 1) * (maxRecords + 1))
		for range maxRecords + 1 {
			builder.WriteString(line)
			builder.WriteByte('\n')
		}
		if int64(builder.Len()) > maxFileBytes {
			t.Fatalf("시험 파일이 크기 상한을 넘음: %d", builder.Len())
		}
		writeFeed(t, path, builder.String())
		applied := 0
		err := New(path).Read(now, func(monitor.Observation, time.Time) error {
			applied++
			return nil
		})
		if !errors.Is(err, errTooManyRecords) {
			t.Fatalf("건수 오류 = %v, want %v", err, errTooManyRecords)
		}
		assertHidden(t, err, path)
		if applied != maxRecords {
			t.Fatalf("상한 전 적용 건수 = %d, want %d", applied, maxRecords)
		}
	})
}

func TestReadStringAndSignalCaps(t *testing.T) {
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)

	t.Run("string boundary", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "feed.jsonl")
		obs := monitor.Observation{
			ID:     "STC-01",
			At:     now,
			Status: monitor.Normal,
			Reason: strings.Repeat("a", maxStringBytes),
		}
		writeFeed(t, path, mustJSON(t, obs)+"\n")
		var got []delivered
		if err := New(path).Read(now, collect(&got)); err != nil {
			t.Fatalf("경계 문자열 읽기 실패: %v", err)
		}
		if len(got) != 1 || len(got[0].obs.Reason) != maxStringBytes {
			t.Fatalf("경계 문자열 불일치: %+v", got)
		}
	})

	t.Run("signal count boundary", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "feed.jsonl")
		signals := make(map[string]string, maxSignals)
		for i := range maxSignals {
			signals[fmt.Sprintf("k%02d", i)] = "v"
		}
		obs := monitor.Observation{ID: "STC-01", At: now, Status: monitor.Normal, Signals: signals}
		writeFeed(t, path, mustJSON(t, obs)+"\n")
		var got []delivered
		if err := New(path).Read(now, collect(&got)); err != nil {
			t.Fatalf("경계 신호 읽기 실패: %v", err)
		}
		if len(got) != 1 || len(got[0].obs.Signals) != maxSignals {
			t.Fatalf("경계 신호 불일치: %+v", got)
		}
	})

	t.Run("signal count exceeded", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "feed.jsonl")
		signals := make(map[string]string, maxSignals+1)
		for i := range maxSignals + 1 {
			signals[fmt.Sprintf("k%02d", i)] = "v"
		}
		obs := monitor.Observation{ID: "STC-01", At: now, Status: monitor.Normal, Signals: signals}
		writeFeed(t, path, mustJSON(t, obs)+"\n")
		applied := 0
		err := New(path).Read(now, func(monitor.Observation, time.Time) error {
			applied++
			return nil
		})
		if !errors.Is(err, errTooManySignals) {
			t.Fatalf("신호 개수 오류 = %v, want %v", err, errTooManySignals)
		}
		assertHidden(t, err, path, "k00")
		if applied != 0 {
			t.Fatalf("초과 신호 적용 건수 = %d, want 0", applied)
		}
	})
}

func TestReadRejectsInvalidSchemaAndValues(t *testing.T) {
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	valid := mustJSON(t, monitor.Observation{ID: "STC-01", At: now, Status: monitor.Normal})
	tooManySignals := make(map[string]string, maxSignals+1)
	for i := range maxSignals + 1 {
		tooManySignals[fmt.Sprintf("k%02d", i)] = "v"
	}
	longMarker := "RAW_LONG_MARKER_"
	longValue := longMarker + strings.Repeat("x", maxStringBytes)

	tests := []struct {
		name    string
		content string
		want    error
		marker  string
	}{
		{
			name:    "broken JSON",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","reason":"RAW_BROKEN_MARKER"`,
			want:    errLineInvalid,
			marker:  "RAW_BROKEN_MARKER",
		},
		{
			name:    "non object",
			content: `[{"id":"RAW_ARRAY_MARKER"}]`,
			want:    errLineSchema,
			marker:  "RAW_ARRAY_MARKER",
		},
		{
			name:    "unknown field",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","memo":"RAW_UNKNOWN_MARKER"}`,
			want:    errLineSchema,
			marker:  "RAW_UNKNOWN_MARKER",
		},
		{
			name:    "case variant field",
			content: `{"ID":"RAW_CASE_MARKER","at":"2027-01-01T12:00:00Z","status":"normal"}`,
			want:    errLineSchema,
			marker:  "RAW_CASE_MARKER",
		},
		{
			name:    "duplicate field",
			content: `{"id":"STC-01","id":"RAW_DUP_MARKER","at":"2027-01-01T12:00:00Z","status":"normal"}`,
			want:    errLineSchema,
			marker:  "RAW_DUP_MARKER",
		},
		{
			name:    "missing status",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z"}`,
			want:    errLineSchema,
			marker:  "STC-01",
		},
		{
			name:    "wrong field type",
			content: `{"id":7,"at":"2027-01-01T12:00:00Z","status":"normal"}`,
			want:    errLineSchema,
		},
		{
			name:    "null reason",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","reason":null}`,
			want:    errLineSchema,
		},
		{
			name:    "trailing object",
			content: valid + `{"id":"RAW_TRAIL_MARKER"}`,
			want:    errLineSchema,
			marker:  "RAW_TRAIL_MARKER",
		},
		{
			name:    "trailing garbage",
			content: valid + ` RAW_GARBAGE_MARKER`,
			want:    errLineInvalid,
			marker:  "RAW_GARBAGE_MARKER",
		},
		{
			name:    "derived status unknown",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"unknown"}`,
			want:    errInvalidStatus,
			marker:  "unknown",
		},
		{
			name:    "derived status stale",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"stale"}`,
			want:    errInvalidStatus,
			marker:  "stale",
		},
		{
			name:    "bad timestamp",
			content: `{"id":"STC-01","at":"2027/01/01 RAW_TIME_MARKER","status":"normal"}`,
			want:    errInvalidTime,
			marker:  "RAW_TIME_MARKER",
		},
		{
			name:    "unrepresentable timezone",
			content: `{"id":"STC-01","at":"2026-12-01T12:00:00+24:00","status":"normal"}`,
			want:    errInvalidTime,
		},
		{
			name:    "missing timezone",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00","status":"normal"}`,
			want:    errInvalidTime,
			marker:  "2027-01-01T12:00:00",
		},
		{
			name:    "empty id",
			content: `{"id":"","at":"2027-01-01T12:00:00Z","status":"normal"}`,
			want:    errInvalidID,
		},
		{
			name:    "space in id",
			content: `{"id":" RAW_ID_MARKER","at":"2027-01-01T12:00:00Z","status":"normal"}`,
			want:    errInvalidID,
			marker:  "RAW_ID_MARKER",
		},
		{
			name:    "control reason",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","reason":"RAW_REASON\nMARKER"}`,
			want:    errInvalidText,
			marker:  "RAW_REASON",
		},
		{
			name:    "control signal value",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","signals":{"temp":"RAW_SIGNAL\nMARKER"}}`,
			want:    errInvalidText,
			marker:  "RAW_SIGNAL",
		},
		{
			name:    "empty signal key",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","signals":{"":"v"}}`,
			want:    errInvalidSignal,
		},
		{
			name:    "duplicate signal key",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","signals":{"temp":"1","temp":"RAW_SIGNAL_DUP"}}`,
			want:    errLineSchema,
			marker:  "RAW_SIGNAL_DUP",
		},
		{
			name:    "wrong signals type",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","signals":[]}`,
			want:    errLineSchema,
		},
		{
			name:    "null signals",
			content: `{"id":"STC-01","at":"2027-01-01T12:00:00Z","status":"normal","signals":null}`,
			want:    errLineSchema,
		},
		{
			name: "too long reason",
			content: mustJSON(t, monitor.Observation{
				ID: "STC-01", At: now, Status: monitor.Normal, Reason: longValue,
			}),
			want:   errStringTooLong,
			marker: longMarker,
		},
		{
			name: "too long signal key",
			content: mustJSON(t, monitor.Observation{
				ID: "STC-01", At: now, Status: monitor.Normal,
				Signals: map[string]string{longValue: "v"},
			}),
			want:   errStringTooLong,
			marker: longMarker,
		},
		{
			name: "too long signal value",
			content: mustJSON(t, monitor.Observation{
				ID: "STC-01", At: now, Status: monitor.Normal,
				Signals: map[string]string{"temp": longValue},
			}),
			want:   errStringTooLong,
			marker: longMarker,
		},
		{
			name: "too many signals",
			content: mustJSON(t, monitor.Observation{
				ID: "STC-01", At: now, Status: monitor.Normal, Signals: tooManySignals,
			}),
			want:   errTooManySignals,
			marker: "k00",
		},
		{
			name:    "blank line",
			content: "\n",
			want:    errEmptyLine,
		},
		{
			name:    "invalid utf8",
			content: string([]byte{'{', '"', 'i', 'd', '"', ':', '"', 0xff, '"', '}'}),
			want:    errLineInvalid,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "feed.jsonl")
			writeFeed(t, path, tc.content)
			applied := 0
			err := New(path).Read(now, func(monitor.Observation, time.Time) error {
				applied++
				return nil
			})
			if err == nil {
				t.Fatalf("오류가 발생하지 않음, want %v", tc.want)
			}
			if !errors.Is(err, tc.want) {
				t.Fatalf("오류 = %v, want %v", err, tc.want)
			}
			assertHidden(t, err, path, tc.marker)
			if applied != 0 {
				t.Fatalf("잘못된 입력 적용 건수 = %d, want 0", applied)
			}
		})
	}
}

func TestReadRejectsRemoteAndNonRegularPaths(t *testing.T) {
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	noop := func(monitor.Observation, time.Time) error { return nil }

	remotePaths := []string{
		`\\server\share\feed.jsonl`,
		`//server/share/feed.jsonl`,
		"https://example.invalid/feed.jsonl",
		"SMB://server/share/feed.jsonl",
		"file:///tmp/feed.jsonl",
		"",
		"   ",
		"feed\x00.jsonl",
	}
	for i, path := range remotePaths {
		t.Run(fmt.Sprintf("remote-%d", i), func(t *testing.T) {
			err := New(path).Read(now, noop)
			if !errors.Is(err, errPathInvalid) {
				t.Fatalf("원격 경로 오류 = %v, want %v", err, errPathInvalid)
			}
			if strings.TrimSpace(path) != "" {
				assertHidden(t, err, path, "server", "example.invalid")
			}
		})
	}

	missing := filepath.Join(t.TempDir(), "secret-feed-name.jsonl")
	err := New(missing).Read(now, noop)
	if !errors.Is(err, errFileNotFound) {
		t.Fatalf("없는 파일 오류 = %v, want %v", err, errFileNotFound)
	}
	assertHidden(t, err, missing, "secret-feed-name.jsonl")

	dir := t.TempDir()
	err = New(dir).Read(now, noop)
	if !errors.Is(err, errFileNotRegular) {
		t.Fatalf("디렉터리 오류 = %v, want %v", err, errFileNotRegular)
	}
	assertHidden(t, err, dir)

	root := t.TempDir()
	target := filepath.Join(root, "feed.jsonl")
	writeFeed(t, target, mustJSON(t, monitor.Observation{ID: "STC-01", At: now, Status: monitor.Normal})+"\n")
	link := filepath.Join(root, "link.jsonl")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("심볼릭 링크를 만들 수 없음: %v", err)
	}
	err = New(link).Read(now, noop)
	if !errors.Is(err, errFileNotRegular) {
		t.Fatalf("심볼릭 링크 오류 = %v, want %v", err, errFileNotRegular)
	}
	assertHidden(t, err, link)
}

func TestReadRecoversAfterMissingFile(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "secret-feed-name.jsonl")
	at := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	now := at.Add(time.Minute)
	reader := New(path)
	var got []delivered

	err := reader.Read(now, collect(&got))
	if !errors.Is(err, errFileNotFound) {
		t.Fatalf("초기 없음 오류 = %v, want %v", err, errFileNotFound)
	}
	assertHidden(t, err, path, "secret-feed-name.jsonl")

	line1 := mustJSON(t, monitor.Observation{ID: "STC-01", At: at, Status: monitor.Normal})
	writeFeed(t, path, line1+"\n")
	if err := os.Chtimes(path, now, now); err != nil {
		t.Fatalf("시각 설정 실패: %v", err)
	}
	if err := reader.Read(now.Add(PollInterval), collect(&got)); err != nil {
		t.Fatalf("파일 생성 복구 실패: %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("복구 전달 건수 = %d, want 1", len(got))
	}

	if err := os.Remove(path); err != nil {
		t.Fatalf("파일 삭제 실패: %v", err)
	}
	err = reader.Read(now.Add(2*PollInterval), collect(&got))
	if !errors.Is(err, errFileNotFound) {
		t.Fatalf("재삭제 오류 = %v, want %v", err, errFileNotFound)
	}
	assertHidden(t, err, path, "secret-feed-name.jsonl")

	line2 := mustJSON(t, monitor.Observation{ID: "CNV-01", At: at.Add(time.Second), Status: monitor.Warning})
	writeFeed(t, path, line2+"\n")
	if err := os.Chtimes(path, now, now.Add(3*PollInterval)); err != nil {
		t.Fatalf("시각 변경 실패: %v", err)
	}
	if err := reader.Read(now.Add(3*PollInterval), collect(&got)); err != nil {
		t.Fatalf("재생성 복구 실패: %v", err)
	}
	if len(got) != 2 || got[1].obs.ID != "CNV-01" {
		t.Fatalf("재생성 전달 불일치: %+v", got)
	}
}
