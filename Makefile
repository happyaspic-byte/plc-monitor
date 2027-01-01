APP := plc-monitor
BUILD := CGO_ENABLED=0 go build -trimpath -ldflags="-s -w"

.PHONY: build build-windows run-demo test
build:
	$(BUILD) -o bin/$(APP) ./cmd/$(APP)

build-windows:
	GOOS=windows GOARCH=amd64 $(BUILD) -o bin/$(APP).exe ./cmd/$(APP)

run-demo:
	go run ./cmd/$(APP) -demo

test:
	go test -race ./...
