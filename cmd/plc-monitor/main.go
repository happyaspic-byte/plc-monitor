package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"syscall"
	"time"

	"plc-monitor/internal/feed"
	"plc-monitor/internal/monitor"
	"plc-monitor/internal/web"
)

const poll = feed.PollInterval

type options struct {
	port  int
	bind  string
	input string
	demo  bool
	stale time.Duration
}

func (o options) validate() error {
	switch {
	case o.port < 1 || o.port > 65535:
		return errors.New("-port는 1~65535 사이여야 합니다")
	case net.ParseIP(o.bind).To4() == nil:
		return errors.New("-bind에는 IPv4 주소를 지정하세요")
	case o.input != "" && o.demo:
		return errors.New("-demo와 -input은 함께 사용할 수 없습니다")
	case o.stale < poll || o.stale > 24*time.Hour:
		return errors.New("-stale-after는 2s~24h 사이여야 합니다")
	}
	return nil
}

func main() {
	var o options
	flag.IntVar(&o.port, "port", 8090, "HTTP 포트")
	flag.StringVar(&o.bind, "bind", "127.0.0.1", "수신 IPv4 주소 (컨테이너 내부에서는 0.0.0.0)")
	flag.StringVar(&o.input, "input", "", "승인된 로컬 관측 JSONL 파일 경로 (읽기 전용)")
	flag.BoolVar(&o.demo, "demo", false, "가상 설비 시나리오로 시작 (-input과 함께 사용 불가)")
	flag.DurationVar(&o.stale, "stale-after", time.Minute, "마지막 성공 이후 오래된 값으로 판정하는 기준 (2s~24h)")
	flag.Usage = func() {
		fmt.Fprintln(flag.CommandLine.Output(), `PLC Monitor · 읽기 전용 자동창고 관제
입력 없음: 전부 미수집. 예시 설비 ID: STC-01~04, CNV-01~04, RGV-01~02, GTR-01, BAR-01, PLC-01~02.
JSONL 예 (UTF-8, 시각은 실제 관측의 RFC3339로 교체):
{"id":"STC-01","at":"2026-12-01T12:00:00+09:00","status":"warning","reason":"점검 필요","signals":{"운전 모드":"자동"}}
status: normal, warning, fault 또는 offline(통신 실패, signals 없음). 설비별로 시각이 증가해야 갱신됩니다.`)
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	if err := o.validate(); err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	handler, mode := dashboard(ctx, o)
	server := &http.Server{
		Addr: net.JoinHostPort(o.bind, strconv.Itoa(o.port)), Handler: handler,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: time.Minute,
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	go func() {
		<-ctx.Done()
		_ = server.Close()
	}()
	log.Printf("PLC Monitor · %s · http://%s/", mode, server.Addr)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func dashboard(ctx context.Context, o options) (http.Handler, string) {
	if o.input != "" {
		return web.Handler(run(ctx, "file", o.stale, feed.New(o.input)), nil), "관측 파일 · 읽기 전용"
	}
	demo := sync.OnceValue(func() *web.Stream {
		return run(ctx, "demo", o.stale, &scenario{stale: o.stale})
	})
	if o.demo {
		return web.Handler(demo(), demo), "데모 · 가상 데이터"
	}
	idle := &web.Stream{}
	idle.Publish(monitor.New("idle", o.stale).Snapshot(time.Now(), ""))
	return web.Handler(idle, demo), "입력 없음 · 미수집"
}

type source interface {
	Read(time.Time, func(monitor.Observation, time.Time) error) error
}

func run(ctx context.Context, mode string, stale time.Duration, input source) *web.Stream {
	e := monitor.New(mode, stale)
	stream := &web.Stream{}
	update := func() {
		now := time.Now()
		var problem string
		if err := input.Read(now, e.Apply); err != nil {
			problem = err.Error()
		}
		stream.Publish(e.Snapshot(time.Now(), problem))
	}
	update()
	go func() {
		tick := time.NewTimer(poll)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				update()
				tick.Reset(poll)
			}
		}
	}()
	return stream
}
