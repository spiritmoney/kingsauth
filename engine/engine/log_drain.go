//go:build enterprise

package engine

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Log drains: every audit event is also put in an outbox in the same
// database, and Drain posts the outbox to the developer's endpoint in
// signed batches. An event leaves the outbox only after the endpoint
// answered with a 2xx. Delivery is at least once: every event has a stable
// id and every batch a stable batch id, so the receiver can drop repeats.

const (
	drainMaxBatches = 5
	drainLease      = 15 * time.Second
)

func (e *Engine) checkDrainConfig() error {
	c := &e.cfg.LogDrains
	if !c.Enabled {
		return nil
	}
	u, err := url.Parse(c.URL)
	local := u != nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
	if err != nil || u.Host == "" || (u.Scheme != "https" && !(u.Scheme == "http" && local)) {
		return &ConfigError{"logDrains.url", "Use the https address that should receive the audit events."}
	}
	if len(c.Secret) < 32 {
		return &ConfigError{"logDrains.secret", "Use a secret of at least 32 random characters. It signs every batch, so your endpoint can tell the batches are ours."}
	}
	if c.BatchSize <= 0 {
		c.BatchSize = 100
	}
	if c.BatchSize > 500 {
		return &ConfigError{"logDrains.batchSize", "Use at most 500 events in a batch."}
	}
	if c.MaxDelaySeconds <= 0 {
		c.MaxDelaySeconds = 30
	}
	if c.KeepDays <= 0 {
		c.KeepDays = 7
	}
	return nil
}

// queueDrain is called for every audit event.
func (e *Engine) queueDrain(ctx context.Context, id, userID, kind string, meta map[string]any, at float64) {
	if !e.cfg.LogDrains.Enabled {
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"id": id, "type": kind, "userId": nilIfEmpty(userID), "metadata": meta,
		"at": time.UnixMilli(int64(at)).UTC().Format("2006-01-02T15:04:05.000Z"),
	})
	if _, err := e.host.Store().Create(ctx, "log_outbox", hostapi.Row{"id": id, "payload": string(payload), "createdAt": at}); err != nil {
		e.host.Log("warn", "an audit event could not be queued for the log drain", map[string]any{"error": err.Error()})
	}
}

// DrainSignature is what the endpoint checks: the hex HMAC-SHA256, with
// the secret, of "<t>.<body>", sent as x-kingsauth-signature: t=<t>,v1=<hex>.
func DrainSignature(secret string, t int64, body string) string {
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte(strconv.FormatInt(t, 10) + "." + body))
	return "t=" + strconv.FormatInt(t, 10) + ",v1=" + hex.EncodeToString(m.Sum(nil))
}

// Drain posts waiting events. It sends full batches at once and a small
// one when its oldest event has waited MaxDelaySeconds. After a failure it
// backs off (30 seconds, doubling, up to an hour). It is safe to run from
// many servers at once: a short lease means one of them sends at a time.
func (e *Engine) Drain(ctx context.Context) (DrainReport, error) {
	var rep DrainReport
	c := e.cfg.LogDrains
	if !c.Enabled {
		return rep, nil
	}
	store := e.host.Store()
	now := e.host.Now()

	// Events nobody could deliver for too long are dropped, and counted.
	if n, err := store.DeleteBefore(ctx, "log_outbox", "createdAt", now.Add(-time.Duration(c.KeepDays)*day)); err != nil {
		return rep, err
	} else if n > 0 {
		rep.Dropped = n
		e.host.Log("error", "audit events were dropped because the log drain could not deliver them", map[string]any{"count": n})
	}
	state, err := store.FindOne(ctx, "log_drain", hostapi.Where{"id": "state"})
	if err != nil {
		return rep, err
	}
	pending, err := store.Count(ctx, "log_outbox", nil)
	if err != nil {
		return rep, err
	}
	rep.Pending = pending
	if state != nil {
		rep.Failing = state["nextAt"] != nil
		rep.Error = rowString(state, "lastError")
		if next := rowTime(state, "nextAt"); state["nextAt"] != nil && now.Before(next) {
			return rep, nil
		}
	}
	if pending == 0 {
		return rep, nil
	}
	// One server at a time.
	lease, err := store.Increment(ctx, "verification", fmt.Sprintf("drain-lease-%d", now.UnixMilli()/drainLease.Milliseconds()), "attempts", hostapi.Row{
		"id": fmt.Sprintf("drain-lease-%d", now.UnixMilli()/drainLease.Milliseconds()), "identifier": "drain-lease", "value": "lease", "data": "{}",
		"createdAt": millis(now), "expiresAt": millis(now.Add(2 * drainLease)),
	})
	if err != nil {
		return rep, err
	}
	if n, _ := lease["attempts"].(float64); n > 1 {
		return rep, nil
	}

	for i := 0; i < drainMaxBatches; i++ {
		rows, err := store.FindMany(ctx, "log_outbox", hostapi.Query{OrderBy: "createdAt", Limit: c.BatchSize})
		if err != nil {
			return rep, err
		}
		if len(rows) == 0 {
			break
		}
		oldest := rowTime(rows[0], "createdAt")
		if len(rows) < c.BatchSize && now.Sub(oldest) < time.Duration(c.MaxDelaySeconds)*time.Second {
			break // a small batch still waiting for company
		}
		events := make([]json.RawMessage, 0, len(rows))
		h := sha256.New()
		for _, r := range rows {
			events = append(events, json.RawMessage(rowString(r, "payload")))
			h.Write([]byte(rowString(r, "id")))
		}
		batchID := hex.EncodeToString(h.Sum(nil))[:32]
		body, _ := json.Marshal(map[string]any{"batchId": batchID, "events": events})
		client := e.host.HTTP()
		if client == nil {
			return rep, fmt.Errorf("the host has no HTTP client for the log drain")
		}
		attempt := 1
		if state != nil {
			if n, ok := state["attempts"].(float64); ok {
				attempt = int(n) + 1
			}
		}
		resp, err := client.Do(ctx, hostapi.HTTPRequest{Method: "POST", URL: c.URL, Body: string(body), Headers: map[string]string{
			"content-type":                 "application/json",
			"x-kingsauth-signature":        DrainSignature(c.Secret, now.Unix(), string(body)),
			"x-kingsauth-batch":            batchID,
			"x-kingsauth-delivery-attempt": strconv.Itoa(attempt),
		}})
		if err == nil && (resp.Status < 200 || resp.Status > 299) {
			err = fmt.Errorf("the endpoint answered %d", resp.Status)
		}
		if err != nil {
			return e.drainFailed(ctx, rep, state, attempt, err), nil
		}
		for _, r := range rows {
			if err := store.Delete(ctx, "log_outbox", hostapi.Where{"id": r["id"]}); err != nil {
				return rep, err
			}
		}
		rep.Sent += len(rows)
		rep.Batches++
		rep.Pending -= len(rows)
		rep.Failing, rep.Error = false, ""
		if err := e.saveDrainState(ctx, state, hostapi.Row{"attempts": float64(0), "nextAt": nil, "lastError": "", "lastSuccessAt": millis(now)}); err != nil {
			return rep, err
		}
		state, _ = store.FindOne(ctx, "log_drain", hostapi.Where{"id": "state"})
	}
	return rep, nil
}

func (e *Engine) drainFailed(ctx context.Context, rep DrainReport, state hostapi.Row, attempt int, cause error) DrainReport {
	wait := 30 * time.Second
	for i := 1; i < attempt && wait < time.Hour; i++ {
		wait *= 2
	}
	wait = min(wait, time.Hour)
	msg := cause.Error()
	if len(msg) > 300 {
		msg = msg[:300]
	}
	e.host.Log("warn", "the log drain could not deliver a batch", map[string]any{"error": msg, "attempt": attempt, "retryInSeconds": int(wait.Seconds())})
	_ = e.saveDrainState(ctx, state, hostapi.Row{"attempts": float64(attempt), "nextAt": millis(e.host.Now().Add(wait)), "lastError": msg})
	rep.Failing, rep.Error = true, msg
	return rep
}

func (e *Engine) saveDrainState(ctx context.Context, state hostapi.Row, data hostapi.Row) error {
	store := e.host.Store()
	data["updatedAt"] = millis(e.host.Now())
	if state == nil {
		data["id"] = "state"
		for k, v := range map[string]any{"attempts": float64(0), "lastError": "", "nextAt": nil, "lastSuccessAt": nil} {
			if _, ok := data[k]; !ok {
				data[k] = v
			}
		}
		_, err := store.Create(ctx, "log_drain", data)
		return err
	}
	_, err := store.Update(ctx, "log_drain", hostapi.Where{"id": "state"}, data)
	return err
}
