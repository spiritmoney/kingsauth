package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Metering. A project that has a project key reports how many wallet
// transactions it sends to the hosted wallet service, which counts them
// against the plan. Each transaction that is handed to the chain or the
// bundler becomes one usage event, keyed by its wallet_tx id, so a report
// that is repeated, or made by two processes at once, is counted once.
//
// Events wait in the store (wallet_usage) and go out in batches through the
// host's HTTP, signed with a key derived from the project key (usageKey),
// so the service can check them without ever holding the key itself. The
// service sees only ids, times and kinds: no addresses, amounts or users.
// A service that cannot be reached never stops a send: events wait and are
// sent later.

const (
	usageModel     = "wallet_usage"
	usageBatch     = 100
	usageFlushAt   = 20               // events waiting that trigger a send
	usageFlushOld  = 5 * time.Minute  // or the oldest this old
	usageRetry     = 30 * time.Second // between failed tries, per process
	usageSkewLimit = 5 * time.Minute
)

// usageKey is the key usage reports are signed with: SHA-256 of a label
// and the secret part of the project key. The service stores the same
// value when the project is made, not the secret itself.
func usageKey(projectKey string) []byte {
	parts := strings.Split(projectKey, "_")
	if len(parts) != 3 {
		return nil
	}
	h := sha256.Sum256([]byte("kingsauth usage v1\x00" + parts[2]))
	return h[:]
}

// UsageSignature is the value of the X-KingsAuth-Signature header for a
// report body sent at t (milliseconds).
func UsageSignature(key []byte, t int64, body string) string {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(strconv.FormatInt(t, 10) + "." + body))
	return "t=" + strconv.FormatInt(t, 10) + ",v1=" + hex.EncodeToString(m.Sum(nil))
}

// noteUsage records that a wallet transaction went out.
func (s *Service) noteUsage(ctx context.Context, txID, kind string) {
	if s.cfg.ProjectKey == "" || txID == "" {
		return
	}
	if _, err := s.host.Store().Create(ctx, usageModel, hostapi.Row{"id": txID, "kind": kind, "at": millis(s.host.Now())}); err != nil {
		s.host.Log("warn", "could not note wallet usage", map[string]any{"error": err.Error()})
	}
}

// flushUsage sends waiting usage events to the wallet service, when there
// are enough or the oldest has waited long enough.
func (s *Service) flushUsage(ctx context.Context, now time.Time) {
	if s.cfg.ProjectKey == "" || now.Sub(s.lastUsageTry) < usageRetry {
		return
	}
	store := s.host.Store()
	rows, err := store.FindMany(ctx, usageModel, hostapi.Query{OrderBy: "at", Limit: usageBatch})
	if err != nil || len(rows) == 0 {
		return
	}
	oldest := rowTime(rows[0], "at")
	if len(rows) < usageFlushAt && now.Sub(oldest) < usageFlushOld {
		return
	}
	s.lastUsageTry = now
	type event struct {
		ID   string `json:"id"`
		At   int64  `json:"at"`
		Kind string `json:"kind"`
	}
	events := make([]event, 0, len(rows))
	for _, r := range rows {
		events = append(events, event{ID: rowString(r, "id"), At: rowTime(r, "at").UnixMilli(), Kind: rowString(r, "kind")})
	}
	body, _ := json.Marshal(map[string]any{"events": events})
	id, _ := projectID(s.cfg.ProjectKey)
	res, err := s.host.HTTP().Do(ctx, hostapi.HTTPRequest{
		Method: "POST", URL: strings.TrimRight(s.cfg.EntitlementURL, "/") + "/v1/usage",
		Headers: map[string]string{
			"content-type": "application/json", "x-kingsauth-project": id,
			"x-kingsauth-signature": UsageSignature(usageKey(s.cfg.ProjectKey), now.UnixMilli(), string(body)),
		},
		Body: string(body),
	})
	if err != nil || res.Status != 200 {
		code := 0
		if err == nil {
			code = res.Status
		}
		s.host.Log("warn", "the wallet service did not take the usage report", map[string]any{"status": code})
		return
	}
	for _, e := range events {
		_ = store.Delete(ctx, usageModel, hostapi.Where{"id": e.ID})
	}
}
