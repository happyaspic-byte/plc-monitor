// Package feed는 승인된 로컬 JSONL 관측을 읽어 모니터에 전달한다.
package feed

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"plc-monitor/internal/monitor"
)

// PollInterval은 같은 피드 파일을 다시 확인하는 최소 간격이다.
const PollInterval = 2 * time.Second

const (
	maxFileBytes   int64 = 8 << 20
	maxLineBytes         = 32 << 10
	maxRecords           = 20_000
	maxStringBytes       = 1024
	maxSignals           = 64
	sampleBytes          = 128
)

var (
	errPathInvalid    = errors.New("로컬 피드 파일 경로만 사용할 수 있습니다.")
	errNoApply        = errors.New("관측 적용 함수가 필요합니다.")
	errFileNotFound   = errors.New("피드 파일을 찾을 수 없습니다.")
	errFileUnreadable = errors.New("피드 파일을 읽을 수 없습니다.")
	errFileNotRegular = errors.New("피드 파일이 일반 파일이 아닙니다.")
	errFileTooLarge   = errors.New("피드 파일 크기가 허용 상한을 넘었습니다.")
	errLineTooLong    = errors.New("피드 줄 길이가 허용 상한을 넘었습니다.")
	errTooManyRecords = errors.New("피드 관측 건수가 허용 상한을 넘었습니다.")
	errLineInvalid    = errors.New("피드 줄을 해석할 수 없습니다.")
	errLineSchema     = errors.New("피드 줄 형식이 올바르지 않습니다.")
	errEmptyLine      = errors.New("피드에 빈 줄이 있습니다.")
	errInvalidID      = errors.New("피드 관측 식별자가 올바르지 않습니다.")
	errInvalidTime    = errors.New("피드 관측 시각은 RFC3339 형식이어야 합니다.")
	errInvalidStatus  = errors.New("피드 관측 상태 값이 올바르지 않습니다.")
	errInvalidText    = errors.New("피드 문자열에 허용되지 않는 문자가 있습니다.")
	errInvalidSignal  = errors.New("피드 신호 값이 올바르지 않습니다.")
	errStringTooLong  = errors.New("피드 문자열이 허용 상한을 넘었습니다.")
	errTooManySignals = errors.New("피드 신호 개수가 허용 상한을 넘었습니다.")
	errLineSeparator  = errors.New("피드 줄 구분 문자가 올바르지 않습니다.")
)

// File은 명시적으로 선택한 로컬 일반 파일을 읽기 전용으로 추적한다.
// 교체된 파일의 관측도 upsert 입력으로만 전달하며 기존 관측 삭제를 지시하지 않는다.
type File struct {
	path string

	polled   bool
	lastPoll time.Time
	lastErr  error

	haveInfo     bool
	info         os.FileInfo
	offset       int64
	openLine     bool
	records      int
	forceReset   bool
	sampleOffset int64
	headSample   []byte
	tailSample   []byte
}

// New는 주어진 로컬 경로를 읽는 피드 리더를 만든다. 경로 검증은 Read에서 한다.
func New(path string) *File {
	return &File{path: path}
}

// Read는 2초 폴링 간격으로 피드의 새 관측을 한 줄씩 apply에 전달한다.
// apply가 오류를 반환하면 해당 줄을 커밋하지 않아 다음 폴링에서 다시 시도한다.
func (f *File) Read(now time.Time, apply func(monitor.Observation, time.Time) error) error {
	if apply == nil {
		return errNoApply
	}
	if f.polled && !now.Before(f.lastPoll) && now.Sub(f.lastPoll) < PollInterval {
		return f.lastErr
	}
	f.polled = true
	f.lastPoll = now
	f.lastErr = f.poll(now, apply)
	return f.lastErr
}

func (f *File) poll(now time.Time, apply func(monitor.Observation, time.Time) error) error {
	if !isLocalPath(f.path) {
		return errPathInvalid
	}

	linfo, err := os.Lstat(f.path)
	if err != nil {
		f.forceReset = true
		return mapReadError(err)
	}
	if !linfo.Mode().IsRegular() {
		f.forceReset = true
		return errFileNotRegular
	}
	if linfo.Size() > maxFileBytes {
		f.forceReset = true
		return errFileTooLarge
	}

	if f.haveInfo && f.lastErr == nil && os.SameFile(f.info, linfo) &&
		linfo.Mode() == f.info.Mode() && linfo.Size() == f.offset &&
		linfo.ModTime().Equal(f.info.ModTime()) {
		return nil
	}

	file, err := os.Open(f.path)
	if err != nil {
		f.forceReset = true
		return mapReadError(err)
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		f.forceReset = true
		return errFileUnreadable
	}
	if !info.Mode().IsRegular() || !os.SameFile(linfo, info) {
		f.forceReset = true
		return errFileNotRegular
	}
	if info.Size() > maxFileBytes {
		f.forceReset = true
		return errFileTooLarge
	}

	reset := f.forceReset || !f.haveInfo
	if !reset {
		if !os.SameFile(f.info, info) {
			reset = true
		} else {
			oldSize := f.info.Size()
			size := info.Size()
			switch {
			case size < f.offset:
				reset = true
			case size < oldSize:
				reset = true
			case size == oldSize && !info.ModTime().Equal(f.info.ModTime()):
				reset = true
			default:
				reset = false
			}
			if !reset && size > oldSize && f.offset > 0 && !f.samplesMatch(file) {
				reset = true
			}
		}
	}
	f.forceReset = false
	if reset {
		f.offset = 0
		f.openLine = false
		f.records = 0
		f.sampleOffset = 0
		f.headSample = nil
		f.tailSample = nil
	}
	f.haveInfo = true
	f.info = info
	defer func() {
		if f.offset != f.sampleOffset {
			f.captureSamples(file)
		}
	}()

	if f.openLine && f.offset < info.Size() {
		remain := info.Size() - f.offset
		want := 2
		if remain < int64(want) {
			want = int(remain)
		}
		var sep [2]byte
		section := io.NewSectionReader(file, f.offset, int64(want))
		if _, err := io.ReadFull(section, sep[:want]); err != nil {
			f.forceReset = true
			return errFileUnreadable
		}
		switch {
		case sep[0] == '\n':
			f.offset++
			f.openLine = false
		case want == 2 && sep[0] == '\r' && sep[1] == '\n':
			f.offset += 2
			f.openLine = false
		case want == 1 && sep[0] == '\r':
			return errLineSeparator
		default:
			return errLineSeparator
		}
	}

	if f.offset == info.Size() {
		return nil
	}

	section := io.NewSectionReader(file, f.offset, info.Size()-f.offset)
	reader := bufio.NewReaderSize(section, maxLineBytes+4)

	for f.offset < info.Size() {
		if f.records >= maxRecords {
			return errTooManyRecords
		}

		lineStart := f.offset
		frag, readErr := reader.ReadSlice('\n')
		if errors.Is(readErr, bufio.ErrBufferFull) {
			return errLineTooLong
		}
		if readErr != nil && !errors.Is(readErr, io.EOF) {
			f.forceReset = true
			return errFileUnreadable
		}
		if len(frag) == 0 {
			f.forceReset = true
			return errFileUnreadable
		}

		readLen := len(frag)
		hasNewline := frag[readLen-1] == '\n'
		if hasNewline {
			frag = frag[:readLen-1]
		}
		if len(frag) > 0 && frag[len(frag)-1] == '\r' {
			frag = frag[:len(frag)-1]
		}
		if len(frag) > maxLineBytes {
			return errLineTooLong
		}
		if len(frag) == 0 {
			return errEmptyLine
		}

		obs, err := parseObservation(frag)
		if err == nil {
			err = apply(obs, now)
		}
		if err != nil {
			return fmt.Errorf("%d행: %w", f.records+1, err)
		}

		f.offset = lineStart + int64(readLen)
		f.openLine = !hasNewline
		f.records++
	}

	return nil
}

func (f *File) captureSamples(file *os.File) {
	if f.offset <= 0 {
		f.sampleOffset = 0
		f.headSample = nil
		f.tailSample = nil
		return
	}
	headLen := int(f.offset)
	if headLen > sampleBytes {
		headLen = sampleBytes
	}
	if cap(f.headSample) < headLen {
		f.headSample = make([]byte, headLen)
	} else {
		f.headSample = f.headSample[:headLen]
	}
	if _, err := file.ReadAt(f.headSample, 0); err != nil {
		f.sampleOffset = 0
		f.headSample = nil
		f.tailSample = nil
		return
	}
	tailLen := int(f.offset)
	if tailLen > sampleBytes {
		tailLen = sampleBytes
	}
	if cap(f.tailSample) < tailLen {
		f.tailSample = make([]byte, tailLen)
	} else {
		f.tailSample = f.tailSample[:tailLen]
	}
	if _, err := file.ReadAt(f.tailSample, f.offset-int64(tailLen)); err != nil {
		f.sampleOffset = 0
		f.headSample = nil
		f.tailSample = nil
		return
	}
	f.sampleOffset = f.offset
}

func (f *File) samplesMatch(file *os.File) bool {
	if f.offset == 0 {
		return true
	}
	if f.sampleOffset != f.offset || len(f.headSample) == 0 || len(f.tailSample) == 0 {
		return false
	}
	var head [sampleBytes]byte
	if _, err := file.ReadAt(head[:len(f.headSample)], 0); err != nil {
		return false
	}
	if !bytes.Equal(head[:len(f.headSample)], f.headSample) {
		return false
	}
	var tail [sampleBytes]byte
	if _, err := file.ReadAt(tail[:len(f.tailSample)], f.offset-int64(len(f.tailSample))); err != nil {
		return false
	}
	return bytes.Equal(tail[:len(f.tailSample)], f.tailSample)
}

func mapReadError(err error) error {
	switch {
	case errors.Is(err, os.ErrNotExist):
		return errFileNotFound
	case errors.Is(err, os.ErrPermission):
		return errFileUnreadable
	default:
		return errFileUnreadable
	}
}

func isLocalPath(path string) bool {
	if path == "" || strings.TrimSpace(path) == "" || strings.ContainsRune(path, '\x00') {
		return false
	}
	for _, candidate := range []string{path, strings.TrimSpace(path)} {
		if strings.HasPrefix(strings.ReplaceAll(candidate, `\`, "/"), "//") {
			return false
		}
		lower := strings.ToLower(candidate)
		if strings.HasPrefix(lower, "file:") || strings.Contains(lower, "://") {
			return false
		}
	}
	return true
}

func parseObservation(line []byte) (monitor.Observation, error) {
	var obs monitor.Observation
	if len(line) == 0 {
		return obs, errEmptyLine
	}
	if !utf8.Valid(line) {
		return obs, errLineInvalid
	}

	dec := json.NewDecoder(bytes.NewReader(line))
	tok, err := dec.Token()
	if err != nil {
		return obs, errLineInvalid
	}
	delim, ok := tok.(json.Delim)
	if !ok || delim != '{' {
		return obs, errLineSchema
	}

	var seenID, seenAt, seenStatus, seenReason, seenSignals bool
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return obs, errLineInvalid
		}
		key, ok := keyTok.(string)
		if !ok {
			return obs, errLineSchema
		}

		switch key {
		case "id":
			if seenID {
				return obs, errLineSchema
			}
			seenID = true
			value, err := decodeString(dec)
			if err != nil {
				return obs, err
			}
			if err := validateID(value); err != nil {
				return obs, err
			}
			obs.ID = value
		case "at":
			if seenAt {
				return obs, errLineSchema
			}
			seenAt = true
			value, err := decodeString(dec)
			if err != nil {
				return obs, err
			}
			at, err := time.Parse(time.RFC3339, value)
			if err != nil {
				return obs, errInvalidTime
			}
			// time.Parse accepts +24:00, which cannot be serialized as JSON.
			if _, err := at.MarshalJSON(); err != nil {
				return obs, errInvalidTime
			}
			obs.At = at
		case "status":
			if seenStatus {
				return obs, errLineSchema
			}
			seenStatus = true
			value, err := decodeString(dec)
			if err != nil {
				return obs, err
			}
			status := monitor.Status(value)
			switch status {
			case monitor.Normal, monitor.Warning, monitor.Fault, monitor.Offline:
				obs.Status = status
			default:
				return obs, errInvalidStatus
			}
		case "reason":
			if seenReason {
				return obs, errLineSchema
			}
			seenReason = true
			value, err := decodeString(dec)
			if err != nil {
				return obs, err
			}
			if err := validateText(value); err != nil {
				return obs, err
			}
			obs.Reason = value
		case "signals":
			if seenSignals {
				return obs, errLineSchema
			}
			seenSignals = true
			signals, err := decodeSignals(dec)
			if err != nil {
				return obs, err
			}
			obs.Signals = signals
		default:
			return obs, errLineSchema
		}
	}

	endTok, err := dec.Token()
	if err != nil {
		return obs, errLineInvalid
	}
	if endDelim, ok := endTok.(json.Delim); !ok || endDelim != '}' {
		return obs, errLineSchema
	}
	if _, err := dec.Token(); err == nil {
		return obs, errLineSchema
	} else if !errors.Is(err, io.EOF) {
		return obs, errLineInvalid
	}

	if !seenID || !seenAt || !seenStatus {
		return obs, errLineSchema
	}
	return obs, nil
}

func decodeString(dec *json.Decoder) (string, error) {
	tok, err := dec.Token()
	if err != nil {
		return "", errLineInvalid
	}
	value, ok := tok.(string)
	if !ok {
		return "", errLineSchema
	}
	if len(value) > maxStringBytes {
		return "", errStringTooLong
	}
	return value, nil
}

func decodeSignals(dec *json.Decoder) (map[string]string, error) {
	tok, err := dec.Token()
	if err != nil {
		return nil, errLineInvalid
	}
	delim, ok := tok.(json.Delim)
	if !ok || delim != '{' {
		return nil, errLineSchema
	}

	var signals map[string]string
	count := 0
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return nil, errLineInvalid
		}
		key, ok := keyTok.(string)
		if !ok {
			return nil, errLineSchema
		}
		if len(key) > maxStringBytes {
			return nil, errStringTooLong
		}
		if strings.TrimSpace(key) == "" {
			return nil, errInvalidSignal
		}
		if err := validateText(key); err != nil {
			return nil, err
		}
		if count >= maxSignals {
			return nil, errTooManySignals
		}
		if _, exists := signals[key]; exists {
			return nil, errLineSchema
		}

		valueTok, err := dec.Token()
		if err != nil {
			return nil, errLineInvalid
		}
		value, ok := valueTok.(string)
		if !ok {
			return nil, errLineSchema
		}
		if len(value) > maxStringBytes {
			return nil, errStringTooLong
		}
		if err := validateText(value); err != nil {
			return nil, err
		}
		if signals == nil {
			signals = make(map[string]string)
		}
		signals[key] = value
		count++
	}

	endTok, err := dec.Token()
	if err != nil {
		return nil, errLineInvalid
	}
	if endDelim, ok := endTok.(json.Delim); !ok || endDelim != '}' {
		return nil, errLineSchema
	}
	return signals, nil
}

func validateID(id string) error {
	if id == "" {
		return errInvalidID
	}
	for _, r := range id {
		if unicode.IsSpace(r) || unicode.IsControl(r) {
			return errInvalidID
		}
	}
	return nil
}

func validateText(value string) error {
	for _, r := range value {
		if unicode.IsControl(r) {
			return errInvalidText
		}
	}
	return nil
}
