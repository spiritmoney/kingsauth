//go:build enterprise

package engine

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

const drainSecret = "drain-secret-drain-secret-drain-secret"

type drainSink struct {
	status  int
	err     error
	batches []hostapi.HTTPRequest
}

func drainEngine(t *testing.T, size int) (*Engine, *fakeHost, *drainSink) {
	t.Helper()
	sink := &drainSink{status: 200}
	e, h := testEngine2(t, func(c *Config) {
		c.LogDrains = LogDrainConfig{Enabled: true, URL: "https://logs.example.com/in", Secret: drainSecret, BatchSize: size, MaxDelaySeconds: 30}
	})
	h.http = func(r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
		if sink.err != nil {
			return hostapi.HTTPResponse{}, sink.err
		}
		if sink.status == 200 {
			sink.batches = append(sink.batches, r)
		}
		return hostapi.HTTPResponse{Status: sink.status}, nil
	}
	return e, h, sink
}

func testEngine2(t *testing.T, change func(*Config)) (*Engine, *fakeHost) {
	t.Helper()
	h := newFakeHost()
	c := Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, EmailPassword: true}
	change(&c)
	e, err := New(c, h)
	if err != nil {
		t.Fatal(err)
	}
	return e, h
}

func TestLogDrainBatchesSignsAndRemoves(t *testing.T) {
	e, h, sink := drainEngine(t, 5)
	ctx := context.Background()
	for i := 0; i < 7; i++ {
		e.audit(ctx, "u1", "test.event", map[string]any{"n": i})
	}
	if n, _ := h.Count(ctx, "log_outbox", nil); n != 7 {
		t.Fatalf("outbox has %d", n)
	}
	// A full batch goes at once; two events wait for company.
	rep, err := e.Drain(ctx)
	if err != nil || rep.Sent != 5 || rep.Batches != 1 || rep.Pending != 2 {
		t.Fatalf("first run: %+v %v", rep, err)
	}
	req := sink.batches[0]
	var body struct {
		BatchID string `json:"batchId"`
		Events  []struct {
			ID, Type string
			UserID   string         `json:"userId"`
			Metadata map[string]any `json:"metadata"`
			At       string
		}
	}
	if err := json.Unmarshal([]byte(req.Body), &body); err != nil || len(body.Events) != 5 || body.Events[0].Type != "test.event" || body.Events[0].UserID != "u1" {
		t.Fatalf("body: %v %s", err, req.Body)
	}
	// Events from the same millisecond have no fixed order; the time is in each event.
	if _, ok := body.Events[0].Metadata["n"].(float64); !ok || body.Events[0].At != "2027-01-04T09:00:00.000Z" {
		t.Fatalf("metadata or time: %v", body.Events)
	}
	// The signature checks against the secret and the body, and nothing else.
	t0 := h.now.Unix()
	if req.Headers["x-kingsauth-signature"] != DrainSignature(drainSecret, t0, req.Body) {
		t.Fatalf("signature %s", req.Headers["x-kingsauth-signature"])
	}
	if req.Headers["x-kingsauth-signature"] == DrainSignature(drainSecret, t0, req.Body+" ") || req.Headers["x-kingsauth-batch"] != body.BatchID {
		t.Fatal("signature does not cover the body, or the batch header is wrong")
	}
	// The small batch waits, then goes after MaxDelaySeconds.
	h.now = h.now.Add(20 * time.Second)
	if rep, _ := e.Drain(ctx); rep.Sent != 0 || rep.Pending != 2 {
		t.Fatalf("too early: %+v", rep)
	}
	h.now = h.now.Add(20 * time.Second)
	rep, err = e.Drain(ctx)
	if err != nil || rep.Sent != 2 || rep.Pending != 0 {
		t.Fatalf("second run: %+v %v", rep, err)
	}
	if n, _ := h.Count(ctx, "log_outbox", nil); n != 0 {
		t.Fatalf("outbox has %d", n)
	}
}

func TestLogDrainRetriesWithBackoffAndLosesNothing(t *testing.T) {
	e, h, sink := drainEngine(t, 3)
	ctx := context.Background()
	for i := 0; i < 3; i++ {
		e.audit(ctx, "", "test.event", map[string]any{"n": i})
	}
	sink.status = 503
	rep, _ := e.Drain(ctx)
	if !rep.Failing || rep.Sent != 0 || !strings.Contains(rep.Error, "503") {
		t.Fatalf("a failing endpoint: %+v", rep)
	}
	if n, _ := h.Count(ctx, "log_outbox", nil); n != 3 {
		t.Fatalf("events lost: %d", n)
	}
	// Backing off: nothing is sent for 30 seconds even though the endpoint is back.
	sink.status = 200
	if rep, _ := e.Drain(ctx); rep.Sent != 0 || !rep.Failing {
		t.Fatalf("no backoff: %+v", rep)
	}
	h.now = h.now.Add(31 * time.Second)
	rep, err := e.Drain(ctx)
	if err != nil || rep.Sent != 3 || rep.Failing {
		t.Fatalf("recovered: %+v %v", rep, err)
	}
	// The delivery attempt is counted; the batch id is the same on a repeat.
	sink.err = errors.New("connection refused")
	e.audit(ctx, "", "test.event", nil)
	e.audit(ctx, "", "test.event", nil)
	e.audit(ctx, "", "test.event", nil)
	h.now = h.now.Add(time.Minute)
	if rep, _ := e.Drain(ctx); !rep.Failing || !strings.Contains(rep.Error, "connection refused") {
		t.Fatalf("%+v", rep)
	}
	h.now = h.now.Add(31 * time.Second)
	sink.err = nil
	rep, _ = e.Drain(ctx)
	if rep.Sent != 3 || sink.batches[len(sink.batches)-1].Headers["x-kingsauth-delivery-attempt"] != "2" {
		t.Fatalf("attempt: %+v %v", rep, sink.batches[len(sink.batches)-1].Headers)
	}
}

func TestLogDrainDropsOldEventsAndNeedsGoodConfig(t *testing.T) {
	e, h, sink := drainEngine(t, 100)
	ctx := context.Background()
	e.audit(ctx, "", "test.old", nil)
	sink.status = 500
	h.now = h.now.Add(8 * 24 * time.Hour)
	rep, _ := e.Drain(ctx)
	if rep.Dropped != 1 {
		t.Fatalf("old events: %+v", rep)
	}
	for i, c := range []LogDrainConfig{
		{Enabled: true, URL: "http://logs.example.com", Secret: drainSecret},
		{Enabled: true, URL: "https://logs.example.com", Secret: "short"},
		{Enabled: true, URL: "https://logs.example.com", Secret: drainSecret, BatchSize: 1000},
	} {
		if _, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, LogDrains: c}, newFakeHost()); err == nil {
			t.Errorf("case %d: expected a configuration error", i)
		}
	}
}
