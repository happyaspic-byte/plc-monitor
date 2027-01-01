// Package monitor projects approved, normalized observations onto a read-only inventory.
package monitor

import "time"

type Status string

const (
	Normal  Status = "normal"
	Warning Status = "warning"
	Fault   Status = "fault"
	Offline Status = "offline" // observation explicitly reported a communication failure
	Unknown Status = "unknown" // no observation
	Stale   Status = "stale"   // last successful observation is too old
)

// Observation is one line of the local JSONL feed. Offline is a failed attempt,
// not an equipment condition. Unknown and Stale are derived, never input.
type Observation struct {
	ID      string            `json:"id"`
	At      time.Time         `json:"at"`
	Status  Status            `json:"status"`
	Reason  string            `json:"reason,omitempty"`
	Signals map[string]string `json:"signals,omitempty"`
}

type Asset struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	Name string `json:"name"`
	Zone string `json:"zone"`
}

type Device struct {
	Asset
	Status      Status            `json:"status"`
	Reason      string            `json:"reason"`
	Since       *time.Time        `json:"since"` // current state began
	LastAttempt *time.Time        `json:"lastAttempt"`
	LastSuccess *time.Time        `json:"lastSuccess"`
	LastStatus  Status            `json:"lastStatus,omitempty"` // at LastSuccess only
	LastReason  string            `json:"lastReason,omitempty"`
	Signals     map[string]string `json:"signals,omitempty"` // at LastSuccess only
	Trends      []Trend           `json:"trends,omitempty"`  // at LastSuccess only
}

type TrendPoint struct {
	At          time.Time `json:"at"`
	Value       float64   `json:"value"`
	BreakBefore bool      `json:"breakBefore,omitempty"`
}

type Trend struct {
	Name   string       `json:"name"`
	Unit   string       `json:"unit"`
	Points []TrendPoint `json:"points"`
}

type Event struct {
	At     time.Time `json:"at"`
	ID     string    `json:"id"`
	From   Status    `json:"from"`
	To     Status    `json:"to"`
	Reason string    `json:"reason"`
}

type Snapshot struct {
	At           time.Time `json:"at"`
	Mode         string    `json:"mode"` // idle, file, demo
	SourceError  string    `json:"sourceError,omitempty"`
	StaleSeconds float64   `json:"staleSeconds"`
	Devices      []Device  `json:"devices"`
	History      []Event   `json:"history"` // newest first
}
