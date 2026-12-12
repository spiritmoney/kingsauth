package service

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Pro entitlement.
//
// Pro features (paymaster sponsorship, fees in tokens, session keys) work
// only with an entitlement: a short-lived statement, signed by the hosted
// wallet service with an Ed25519 key, that this project is on the Pro plan.
// The key is pinned in this file at build time. The wallets.plan setting
// only says what the developer wants; without a valid entitlement it
// unlocks nothing.
//
// An entitlement names the project, the plan, the features and when it was
// issued and expires. The service asks the hosted service for a fresh one
// (through the host's HTTP, with the project key) about once an hour and
// keeps the latest in the store, so any process sees it. If the hosted
// service cannot be reached, the last entitlement keeps working until it
// expires plus a short grace (entitlementGrace). After that the features
// switch off cleanly: sends carry on with ordinary fees, new session keys
// are refused, and existing ones are ended and queued for removal.
//
// Format: "ke1." + base64url(payload JSON) + "." + base64url(signature).
// The signature is Ed25519 over "kingsauth entitlement v1\x00" + payload.

// pinnedKeys is "id:hex public key" pairs, comma separated. Release builds
// replace it with -ldflags "-X .../service.pinnedKeys=...". The default is
// the development key, whose private half is public (see
// services/wallet): builds that ship must not use it.
var pinnedKeys = "dev:f27228fbf8a7aee32d10675241d24bd28614819d737b0361d3f77480bad0961d"

// DevelopmentKey reports whether this build trusts only the development
// key.
func DevelopmentKey() bool { return strings.HasPrefix(pinnedKeys, "dev:") }

const (
	entitlementPrefix  = "ke1."
	entitlementDomain  = "kingsauth entitlement v1\x00"
	entitlementGrace   = 24 * time.Hour
	entitlementRefresh = time.Hour
	entitlementRetry   = time.Minute
	entitlementCache   = 30 * time.Second
	entitlementModel   = "wallet_entitlement"
	maxEntitlementSize = 4096
)

// Features an entitlement can name.
const (
	FeaturePaymaster   = "paymaster"
	FeatureFeeToken    = "feeToken"
	FeatureSessionKeys = "sessionKeys"
)

// Entitlement is the signed statement.
type Entitlement struct {
	V       int    `json:"v"`
	KID     string `json:"kid"`
	Project string `json:"project"`
	Plan    string `json:"plan"` // "free" or "pro"
	// Blocked and Reason: the project is over its free quota
	// ("quota"), or the service's kill switch is on ("disabled", which
	// turns Pro features off and never stops sends).
	Blocked  bool     `json:"blocked"`
	Reason   string   `json:"reason"`
	Features []string `json:"features"`
	IssuedAt int64    `json:"issuedAt"`  // milliseconds
	Expires  int64    `json:"expiresAt"` // milliseconds
}

func (e *Entitlement) has(feature string) bool {
	for _, f := range e.Features {
		if f == feature {
			return true
		}
	}
	return false
}

func pinnedKeyMap() map[string]ed25519.PublicKey {
	out := map[string]ed25519.PublicKey{}
	for _, part := range strings.Split(pinnedKeys, ",") {
		id, h, ok := strings.Cut(strings.TrimSpace(part), ":")
		b, err := hex.DecodeString(h)
		if ok && err == nil && len(b) == ed25519.PublicKeySize {
			out[id] = ed25519.PublicKey(b)
		}
	}
	return out
}

var (
	errEntitlement = errors.New("entitlement not valid")
	errExpired     = errors.New("entitlement expired")
)

// VerifyEntitlement checks a token's format, key id, signature and project,
// and that it is not from the future. It does not look at the expiry: see
// Entitlement.live.
func VerifyEntitlement(token string, keys map[string]ed25519.PublicKey, project string, now time.Time) (*Entitlement, error) {
	rest, ok := strings.CutPrefix(token, entitlementPrefix)
	if !ok || len(token) > maxEntitlementSize {
		return nil, errEntitlement
	}
	p, sig, ok := strings.Cut(rest, ".")
	if !ok {
		return nil, errEntitlement
	}
	payload, err1 := base64.RawURLEncoding.DecodeString(p)
	sigBytes, err2 := base64.RawURLEncoding.DecodeString(sig)
	if err1 != nil || err2 != nil || len(sigBytes) != ed25519.SignatureSize {
		return nil, errEntitlement
	}
	var e Entitlement
	if json.Unmarshal(payload, &e) != nil || e.V != 1 {
		return nil, errEntitlement
	}
	key, ok := keys[e.KID]
	if !ok || !ed25519.Verify(key, append([]byte(entitlementDomain), payload...), sigBytes) {
		return nil, errEntitlement
	}
	if e.Project == "" || e.Project != project || (e.Plan != "free" && e.Plan != "pro") {
		return nil, errEntitlement
	}
	if e.IssuedAt > now.Add(5*time.Minute).UnixMilli() || e.Expires <= e.IssuedAt {
		return nil, errEntitlement
	}
	return &e, nil
}

// live reports whether the entitlement still counts at now: not expired,
// or expired for less than the grace.
func (e *Entitlement) live(now time.Time) bool {
	return now.Before(time.UnixMilli(e.Expires).Add(entitlementGrace))
}

// projectID reads the id out of a project key "kwp_<id>_<secret>".
func projectID(key string) (string, bool) {
	parts := strings.Split(key, "_")
	if len(parts) != 3 || parts[0] != "kwp" || len(parts[1]) < 8 || len(parts[2]) < 16 {
		return "", false
	}
	return parts[1], true
}

// entState is this process's view of the entitlement.
type entState struct {
	mu       sync.Mutex
	ent      *Entitlement
	loaded   time.Time // when the store was last read
	fetched  time.Time // when the stored entitlement came from the hosted service
	lastTry  time.Time // when the hosted service was last asked
	keys     map[string]ed25519.PublicKey
	project  string
	hadValue bool
}

func (s *Service) entKeys() map[string]ed25519.PublicKey {
	if s.cfg.EntitlementKeys != nil {
		return s.cfg.EntitlementKeys
	}
	return pinnedKeyMap()
}

// entitlement returns the current entitlement, refreshing it when it is
// old. It is nil without one.
func (s *Service) entitlement(ctx context.Context) *Entitlement {
	if s.cfg.ProjectKey == "" {
		return nil
	}
	st := &s.ent
	st.mu.Lock()
	defer st.mu.Unlock()
	now := s.host.Now()
	if st.keys == nil {
		st.keys = s.entKeys()
		st.project, _ = projectID(s.cfg.ProjectKey)
	}
	if now.Sub(st.loaded) >= entitlementCache || st.loaded.IsZero() {
		st.loaded = now
		if row, err := s.host.Store().FindOne(ctx, entitlementModel, hostapi.Where{"id": "current"}); err == nil && row != nil {
			if e, err := VerifyEntitlement(rowString(row, "token"), st.keys, st.project, now); err == nil {
				st.ent, st.fetched = e, rowTime(row, "fetchedAt")
			}
		}
	}
	stale := st.ent == nil || now.Sub(st.fetched) >= entitlementRefresh || !st.ent.live(now) || now.After(time.UnixMilli(st.ent.Expires).Add(-entitlementRefresh))
	if stale && now.Sub(st.lastTry) >= entitlementRetry {
		st.lastTry = now
		s.fetchEntitlement(ctx, st, now)
	}
	if st.ent != nil && st.ent.live(now) {
		return st.ent
	}
	return nil
}

// fetchEntitlement asks the hosted service for a fresh entitlement. A
// failure keeps what there is.
func (s *Service) fetchEntitlement(ctx context.Context, st *entState, now time.Time) {
	res, err := s.host.HTTP().Do(ctx, hostapi.HTTPRequest{
		Method: "POST", URL: strings.TrimRight(s.cfg.EntitlementURL, "/") + "/v1/entitlement",
		Headers: map[string]string{"authorization": "Bearer " + s.cfg.ProjectKey, "accept": "application/json"},
	})
	if err != nil || res.Status != 200 {
		code := 0
		if err == nil {
			code = res.Status
		}
		s.host.Log("warn", "the wallet service did not give an entitlement", map[string]any{"status": code})
		return
	}
	var body struct {
		Entitlement string `json:"entitlement"`
	}
	if json.Unmarshal([]byte(res.Body), &body) != nil {
		return
	}
	e, err := VerifyEntitlement(body.Entitlement, st.keys, st.project, now)
	if err != nil {
		s.host.Log("warn", "the wallet service gave an entitlement that did not check out", nil)
		return
	}
	before := ""
	if st.ent != nil {
		before = st.ent.Plan
	}
	st.ent, st.fetched = e, now
	row := hostapi.Row{"token": body.Entitlement, "fetchedAt": millis(now)}
	if n, err := s.host.Store().Update(ctx, entitlementModel, hostapi.Where{"id": "current"}, row); err != nil || n == nil {
		row["id"] = "current"
		if _, err := s.host.Store().Create(ctx, entitlementModel, row); err != nil {
			s.host.Log("warn", "could not keep the entitlement", map[string]any{"error": err.Error()})
		}
	}
	if before != e.Plan {
		s.host.Log("info", "wallet plan", map[string]any{"plan": e.Plan})
	}
}

// entitled reports whether a Pro feature may be used now.
func (s *Service) entitled(ctx context.Context, feature string) bool {
	if s.cfg.Plan != "pro" {
		return false
	}
	e := s.entitlement(ctx)
	return e != nil && e.Plan == "pro" && e.has(feature)
}

// overQuota reports that the wallet service says this project is over its
// free quota. Sends then wait for the next month or an upgrade. Only a
// project that has a project key can be over quota, and a service that
// cannot be reached never blocks anything.
func (s *Service) overQuota(ctx context.Context) bool {
	e := s.entitlement(ctx)
	return e != nil && e.Blocked && e.Reason == "quota"
}

func quotaReached() Response {
	return errorResponse(403, "quota_reached", "This project has used its free wallet transactions for the month. Upgrade the project's plan, or wait for the month to end.")
}

func planRequired() Response {
	return errorResponse(403, "plan_required", "This is a Pro feature and this project has no current Pro entitlement. Check wallets.projectKey and the project's plan.")
}

// planJSON is what GET /wallets says about the plan.
func (s *Service) planJSON(ctx context.Context) map[string]any {
	out := map[string]any{"configured": s.cfg.Plan, "active": false}
	if s.cfg.Plan != "pro" {
		out["configured"] = "free"
	}
	if e := s.entitlement(ctx); e != nil {
		out["active"] = s.cfg.Plan == "pro" && e.Plan == "pro"
		out["expiresAt"] = e.Expires
		out["features"] = e.Features
		out["service"] = e.Plan
		if e.Reason != "" {
			out["reason"] = e.Reason
		}
		out["blocked"] = e.Blocked
	}
	if s.cfg.ProjectKey != "" {
		out["metered"] = true
	}
	if s.cfg.ProjectKey != "" && DevelopmentKey() && s.cfg.EntitlementKeys == nil {
		out["developmentKey"] = true
	}
	return out
}
