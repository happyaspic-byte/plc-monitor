FROM golang:1.26 AS build
WORKDIR /src
COPY go.mod ./
COPY cmd/plc-monitor/ ./cmd/plc-monitor/
COPY internal/ ./internal/
RUN CGO_ENABLED=0 GOPROXY=off go build -trimpath -ldflags="-s -w" -o /out/plc-monitor ./cmd/plc-monitor

FROM scratch
COPY --from=build /out/plc-monitor /plc-monitor
USER 65532:65532
EXPOSE 8090
ENTRYPOINT ["/plc-monitor", "-bind", "0.0.0.0"]
