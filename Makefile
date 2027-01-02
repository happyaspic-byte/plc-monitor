APP := plc-monitor
BUILD := CGO_ENABLED=0 go build -trimpath -ldflags="-s -w"
BLENDER ?= blender

.PHONY: build build-windows run-demo test
build:
	$(BUILD) -o bin/$(APP) ./cmd/$(APP)

build-windows:
	GOOS=windows GOARCH=amd64 $(BUILD) -o bin/$(APP).exe ./cmd/$(APP)

run-demo:
	go run ./cmd/$(APP) -demo

test:
	go test -race ./...

# Development only: Blender 4.5 LTS and Node 22+. Docker embeds the checked-in GLB.
# Save manual edits to a copy, then use make models BLEND_SOURCE=path/to/copy.blend.
# Regenerate after changing the fixed rack, rail or cargo geometry.
.PHONY: rack-light models
rack-light:
	node tools/bake-racks.mjs

models: rack-light
	mkdir -p bin
ifeq ($(BLEND_SOURCE),)
	node tools/export-machines.mjs bin/machines-base.glb
endif
	"$(BLENDER)" --background --factory-startup --offline-mode --disable-autoexec \
		--python-exit-code 1 --python tools/blender_machines.py -- \
		"$(or $(BLEND_SOURCE),bin/machines-base.glb)" bin/machines.glb
	PLC_MODEL_FILE=bin/machines.glb node --test tests/warehouse.test.mjs
	mv bin/machines.glb internal/web/static/machines.glb
