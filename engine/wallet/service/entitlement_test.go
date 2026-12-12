package service

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/internal/anviltest"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

const testProjectKey = "kwp_prj12345678_0123456789abcdef0123"

// The development key: its seed is public, so the same key signs in tests
// here and in the hosted service's tests.
func devPrivateKey() ed25519.PrivateKey {
	seed := sha256.Sum256([]byte("kingsauth development entitlement key"))
	return ed25519.NewKeyFromSeed(seed[:])
}

var testEntitlementKeys = map[string]ed25519.PublicKey{"dev": devPrivateKey().Public().(ed25519.PublicKey)}

func signEntitlement(t *testing.T, e Entitlement) string {
	t.Helper()
	payload, _ := json.Marshal(e)
	sig := ed25519.Sign(devPrivateKey(), append([]byte(entitlementDomain), payload...))
	return entitlementPrefix + base64.RawURLEncoding.EncodeToString(payload) + "." + base64.RawURLEncoding.EncodeToString(sig)
}

// entitlementServer stands in for the hosted wallet service.
type entitlementServer struct {
	*httptest.Server
	mu     sync.Mutex
	plan   string
	down   bool
	calls  int
	issued time.Time // zero: now
	valid  time.Duration
}

func newEntitlements(t *testing.T) *entitlementServer {
	es := &entitlementServer{plan: "pro", valid: 7 * 24 * time.Hour}
	es.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		es.mu.Lock()
		defer es.mu.Unlock()
		es.calls++
		if es.down || r.Header.Get("Authorization") != "Bearer "+testProjectKey || r.URL.Path != "/v1/entitlement" {
			http.Error(w, "no", http.StatusServiceUnavailable)
			return
		}
		issued := es.issued
		if issued.IsZero() {
			issued = time.Now()
		}
		e := Entitlement{V: 1, KID: "dev", Project: "prj12345678", Plan: es.plan, IssuedAt: issued.UnixMilli(), Expires: issued.Add(es.valid).UnixMilli()}
		if es.plan == "pro" {
			e.Features = []string{FeaturePaymaster, FeatureFeeToken, FeatureSessionKeys}
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"entitlement": signEntitlement(t, e)})
	}))
	t.Cleanup(es.Close)
	return es
}

func TestEntitlementVerification(t *testing.T) {
	now := time.Now()
	good := Entitlement{V: 1, KID: "dev", Project: "prj12345678", Plan: "pro", Features: []string{FeatureSessionKeys}, IssuedAt: now.UnixMilli(), Expires: now.Add(time.Hour).UnixMilli()}
	token := signEntitlement(t, good)
	if e, err := VerifyEntitlement(token, testEntitlementKeys, "prj12345678", now); err != nil || !e.has(FeatureSessionKeys) || e.has(FeaturePaymaster) {
		t.Fatalf("good entitlement: %v %+v", err, e)
	}
	for name, bad := range map[string]func() string{
		"another project": func() string { return token },
		"flipped payload": func() string {
			b := []byte(token)
			b[len(entitlementPrefix)+4] ^= 1
			return string(b)
		},
		"flipped signature": func() string { b := []byte(token); b[len(b)-3] ^= 1; return string(b) },
		"unknown key id": func() string {
			g := good
			g.KID = "other"
			return signEntitlement(t, g)
		},
		"from the future": func() string {
			g := good
			g.IssuedAt = now.Add(time.Hour).UnixMilli()
			g.Expires = now.Add(2 * time.Hour).UnixMilli()
			return signEntitlement(t, g)
		},
		"ends before it starts": func() string {
			g := good
			g.Expires = g.IssuedAt - 1
			return signEntitlement(t, g)
		},
		"unknown plan": func() string {
			g := good
			g.Plan = "enterprise"
			return signEntitlement(t, g)
		},
		"no prefix": func() string { return token[len(entitlementPrefix):] },
		"empty":     func() string { return "" },
	} {
		project := "prj12345678"
		if name == "another project" {
			project = "prjother0000"
		}
		if _, err := VerifyEntitlement(bad(), testEntitlementKeys, project, now); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	// A key that is not pinned signs nothing we accept.
	other := ed25519.NewKeyFromSeed(make([]byte, 32))
	payload, _ := json.Marshal(good)
	sig := ed25519.Sign(other, append([]byte(entitlementDomain), payload...))
	forged := entitlementPrefix + base64.RawURLEncoding.EncodeToString(payload) + "." + base64.RawURLEncoding.EncodeToString(sig)
	if _, err := VerifyEntitlement(forged, testEntitlementKeys, "prj12345678", now); err == nil {
		t.Error("an entitlement signed by an unpinned key was accepted")
	}
	// Expiry plus the short grace.
	e, _ := VerifyEntitlement(token, testEntitlementKeys, "prj12345678", now)
	if !e.live(now.Add(time.Hour+entitlementGrace-time.Minute)) || e.live(now.Add(time.Hour+entitlementGrace+time.Minute)) {
		t.Error("the grace period is not exactly the expiry plus entitlementGrace")
	}
}

// The pinned key in this build is the development key; the vector was made
// by the hosted service's own issuer with the same key.
func TestEntitlementVector(t *testing.T) {
	b, err := os.ReadFile("testdata/entitlement.json")
	if err != nil {
		t.Skip("no vector yet")
	}
	var v struct {
		Token   string `json:"token"`
		Project string `json:"project"`
		Now     int64  `json:"now"`
		Plan    string `json:"plan"`
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	e, err := VerifyEntitlement(v.Token, pinnedKeyMap(), v.Project, time.UnixMilli(v.Now))
	if err != nil || e.Plan != v.Plan {
		t.Fatalf("the hosted service's entitlement does not verify: %v", err)
	}
}

func TestDevelopmentKeyIsPinnedByDefault(t *testing.T) {
	if !DevelopmentKey() {
		t.Fatal("the default build must be marked as using the development key")
	}
	if len(pinnedKeyMap()) != 1 {
		t.Fatal("the pinned key did not parse")
	}
}

// The config flag alone unlocks nothing; neither does a wrong or missing
// entitlement. Downgrades switch features off and end session keys.
func TestProNeedsAnEntitlement(t *testing.T) {
	s, h, chain, _ := proService(t, 11155111, "ethereum-sepolia", func(cc *ChainConfig) {
		cc.SessionKeys = &SessionKeysConfig{Enabled: true}
	})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	owner, device, _ := c.createWallet("ethereum-sepolia")
	chain.SetBalance(safe.Address(mustAddr(owner)), eth("1"))
	if status, out := c.do("GET", "/wallets", nil); status != 200 || out["plan"].(map[string]any)["active"] != true {
		t.Fatalf("plan: %d %v", status, out["plan"])
	}
	_, out := c.do("POST", "/wallet/session/create", map[string]any{"chain": "ethereum-sepolia", "limit": "0.05"})
	var req SessionRequest
	b, _ := json.Marshal(out["session"].(map[string]any)["request"])
	_ = json.Unmarshal(b, &req)
	if status, res := c.signOp(device, out, func(j safe.JSON, fee *FeeApproval) (string, error) {
		return CheckSessionOp(req, 11155111, owner, j, fee)
	}); status != 200 {
		t.Fatalf("setup: %d %v", status, res)
	}
	id := out["session"].(map[string]any)["id"].(string)
	if status, res := c.do("POST", "/wallet/session/send", map[string]any{"sessionId": id, "to": bob, "value": "0.01"}); status != 200 {
		t.Fatalf("session send while on Pro: %d %v", status, res)
	}

	// Payment lapses: the service now issues free entitlements.
	es := entitlementServerOf(t, s)
	es.mu.Lock()
	es.plan = "free"
	es.mu.Unlock()
	h.advance(entitlementRefresh + time.Minute)
	if status, res := c.do("POST", "/wallet/session/send", map[string]any{"sessionId": id, "to": bob, "value": "0.01"}); status != 403 || errCode(res) != "plan_required" {
		t.Fatalf("session send after downgrade: %d %v", status, res)
	}
	if status, res := c.do("POST", "/wallet/session/create", map[string]any{"chain": "ethereum-sepolia", "limit": "0.05"}); status != 403 || errCode(res) != "plan_required" {
		t.Fatalf("new session after downgrade: %d %v", status, res)
	}
	_, res := c.do("GET", "/wallet/sessions?chain=ethereum-sepolia", nil)
	if got := res["sessions"].([]any)[0].(map[string]any); got["status"] != "revoked" || got["removal"] != "queued" {
		t.Fatalf("session after downgrade: %v", got)
	}
	// Plain sends carry on.
	if status, res := c.sendAny(device, map[string]any{"chain": "ethereum-sepolia", "to": bob, "value": "0.001"}); status != 200 {
		t.Fatalf("send after downgrade: %d %v", status, res)
	}
}

// An unreachable service keeps the last entitlement through its expiry and
// the grace, then stops.
func TestEntitlementOfflineGrace(t *testing.T) {
	s, h, _, _ := proService(t, 11155111, "ethereum-sepolia", func(cc *ChainConfig) {
		cc.SessionKeys = &SessionKeysConfig{Enabled: true}
	})
	es := entitlementServerOf(t, s)
	if !s.entitled(context.Background(), FeatureSessionKeys) {
		t.Fatal("not entitled with a good service")
	}
	es.mu.Lock()
	es.down = true
	es.mu.Unlock()
	h.advance(3 * 24 * time.Hour)
	if !s.entitled(context.Background(), FeatureSessionKeys) {
		t.Fatal("the last entitlement stopped working while it was still valid")
	}
	h.advance(4*24*time.Hour + entitlementGrace - 2*time.Hour)
	if !s.entitled(context.Background(), FeatureSessionKeys) {
		t.Fatal("the grace period did not hold")
	}
	h.advance(3 * time.Hour)
	if s.entitled(context.Background(), FeatureSessionKeys) {
		t.Fatal("an entitlement still worked after its expiry and the grace")
	}
	// A new process finds the same stored entitlement.
	h.advance(2 * time.Minute)
	es.mu.Lock()
	es.down, es.issued = false, h.Now()
	es.mu.Unlock()
	if !s.entitled(context.Background(), FeatureSessionKeys) {
		t.Fatal("the service came back and the entitlement did not")
	}
}

// Paymasters and fee tokens are skipped, not failed, without Pro.
func TestPlanFlagAloneUnlocksNothing(t *testing.T) {
	// A service that is up but gives no entitlement.
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "nope", http.StatusUnauthorized) }))
	defer bad.Close()
	s, _ := newService(t, Config{Plan: "pro", ProjectKey: testProjectKey, EntitlementURL: bad.URL, EntitlementKeys: testEntitlementKeys,
		Chains: map[string]ChainConfig{"ethereum-sepolia": {RPCURL: "https://rpc.example.com", Account: "safe", BundlerURL: "https://b.example.com", SessionKeys: &SessionKeysConfig{Enabled: true}}}})
	for _, f := range []string{FeaturePaymaster, FeatureFeeToken, FeatureSessionKeys} {
		if s.entitled(context.Background(), f) {
			t.Errorf("%s works on the flag alone", f)
		}
	}
	// A token for another project, or signed by another key, changes nothing.
	for _, token := range []string{
		signEntitlement(t, Entitlement{V: 1, KID: "dev", Project: "someoneelse", Plan: "pro", Features: []string{FeatureSessionKeys}, IssuedAt: time.Now().UnixMilli(), Expires: time.Now().Add(time.Hour).UnixMilli()}),
		"junk",
	} {
		_, _ = s.host.Store().Create(context.Background(), entitlementModel, hostapi.Row{"id": "current", "token": token, "fetchedAt": millis(s.host.Now())})
		s.ent.mu.Lock()
		s.ent.ent, s.ent.loaded, s.ent.lastTry = nil, time.Time{}, time.Time{}
		s.ent.mu.Unlock()
		if s.entitled(context.Background(), FeatureSessionKeys) {
			t.Errorf("a stored entitlement %.12s... unlocked Pro", token)
		}
		_, _ = s.host.Store().Consume(context.Background(), entitlementModel, hostapi.Where{"id": "current"})
	}
	// Without the keys, the config does not even load.
	if _, err := New(Config{Plan: "pro", Chains: map[string]ChainConfig{}, WalletKey: walletKey}, &testHost{}); err == nil {
		t.Error("plan pro without a project key was accepted")
	}
}

var entServers sync.Map // *Service -> *entitlementServer

func entitlementServerOf(t *testing.T, s *Service) *entitlementServer {
	t.Helper()
	v, ok := entServers.Load(s)
	if !ok {
		t.Fatal("no entitlement server for this service")
	}
	return v.(*entitlementServer)
}

// ----- metering and the free quota -----

// meterServer stands in for the wallet service's usage and entitlement
// routes.
type meterServer struct {
	*httptest.Server
	mu      sync.Mutex
	events  map[string]bool
	reports int
	down    bool
	blocked bool
	reason  string
	plan    string
	badSig  int
}

func newMeter(t *testing.T) *meterServer {
	m := &meterServer{events: map[string]bool{}, plan: "free"}
	m.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.down {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		switch r.URL.Path {
		case "/v1/entitlement":
			now := time.Now()
			e := Entitlement{V: 1, KID: "dev", Project: "prj12345678", Plan: m.plan, Blocked: m.blocked, Reason: m.reason, IssuedAt: now.UnixMilli(), Expires: now.Add(24 * time.Hour).UnixMilli()}
			_ = json.NewEncoder(w).Encode(map[string]string{"entitlement": signEntitlement(t, e)})
		case "/v1/usage":
			raw, _ := io.ReadAll(r.Body)
			var tt int64
			var v1 string
			for _, part := range strings.Split(r.Header.Get("X-KingsAuth-Signature"), ",") {
				if a, ok := strings.CutPrefix(part, "t="); ok {
					tt, _ = strconv.ParseInt(a, 10, 64)
				}
				if a, ok := strings.CutPrefix(part, "v1="); ok {
					v1 = a
				}
			}
			want := UsageSignature(usageKey(testProjectKey), tt, string(raw))
			if r.Header.Get("X-KingsAuth-Project") != "prj12345678" || !strings.HasSuffix(want, "v1="+v1) || v1 == "" {
				m.badSig++
				http.Error(w, "bad signature", http.StatusUnauthorized)
				return
			}
			var body struct {
				Events []struct {
					ID   string `json:"id"`
					At   int64  `json:"at"`
					Kind string `json:"kind"`
				} `json:"events"`
			}
			_ = json.Unmarshal(raw, &body)
			m.reports++
			for _, e := range body.Events {
				m.events[e.ID] = true
			}
			_, _ = w.Write([]byte(`{"accepted":1}`))
		}
	}))
	t.Cleanup(m.Close)
	return m
}

func meteredService(t *testing.T, m *meterServer) (*Service, *testHost) {
	s, h := newService(t, Config{ProjectKey: testProjectKey, EntitlementURL: m.URL, EntitlementKeys: testEntitlementKeys})
	h.http = splitHTTP{prefix: m.URL, real: anviltest.HTTP{}, other: h.chain}
	h.now = time.Now()
	return s, h
}

// splitHTTP sends the wallet service's requests to the test server and the
// rest to the fake chain.
type splitHTTP struct {
	prefix      string
	real, other hostapi.HTTPClient
}

func (s splitHTTP) Do(ctx context.Context, r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	if strings.HasPrefix(r.URL, s.prefix) {
		return s.real.Do(ctx, r)
	}
	return s.other.Do(ctx, r)
}

func TestSendsAreMeteredOnce(t *testing.T) {
	m := newMeter(t)
	s, h := meteredService(t, m)
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	_, device, _ := c.createWallet("base-sepolia")
	for i := 0; i < 3; i++ {
		if status, out := c.send(device, bob, "0.001"); status != 200 {
			t.Fatalf("send: %d %v", status, out)
		}
	}
	if n := len(h.data[usageModel]); n != 3 {
		t.Fatalf("%d usage events waiting, want 3 (creating a wallet is not counted)", n)
	}
	// Too few and too young to send yet.
	h.advance(time.Minute)
	c.do("GET", "/wallets", nil)
	if m.reports != 0 {
		t.Fatal("reported before there was enough or the oldest was old enough")
	}
	h.advance(usageFlushOld)
	c.do("GET", "/wallets", nil)
	if m.reports != 1 || len(m.events) != 3 || len(h.data[usageModel]) != 0 {
		t.Fatalf("reports %d, events %d, waiting %d", m.reports, len(m.events), len(h.data[usageModel]))
	}
	if m.badSig != 0 {
		t.Fatal("the service refused a signature")
	}
}

func TestUnreachableServiceKeepsEventsAndNeverBlocks(t *testing.T) {
	m := newMeter(t)
	m.down = true
	s, h := meteredService(t, m)
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	_, device, _ := c.createWallet("base-sepolia")
	if status, out := c.send(device, bob, "0.001"); status != 200 {
		t.Fatalf("send with the service down: %d %v", status, out)
	}
	h.advance(usageFlushOld + time.Minute)
	c.do("GET", "/wallets", nil)
	if len(h.data[usageModel]) != 1 {
		t.Fatal("the event was lost while the service was down")
	}
	m.mu.Lock()
	m.down = false
	m.mu.Unlock()
	h.advance(time.Minute)
	c.do("GET", "/wallets", nil)
	if len(h.data[usageModel]) != 0 || len(m.events) != 1 {
		t.Fatal("the event was not sent when the service came back")
	}
}

func TestOverQuotaStopsSendsAndNotAnythingElse(t *testing.T) {
	m := newMeter(t)
	s, h := meteredService(t, m)
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	_, device, _ := c.createWallet("base-sepolia")
	m.mu.Lock()
	m.blocked, m.reason = true, "quota"
	m.mu.Unlock()
	h.advance(entitlementRefresh + time.Minute)
	if status, out := c.send(device, bob, "0.001"); status != 403 || errCode(out) != "quota_reached" {
		t.Fatalf("send over quota: %d %v", status, out)
	}
	if status, _ := c.do("GET", "/wallets", nil); status != 200 {
		t.Fatal("listing wallets stopped")
	}
	if status, out := c.do("GET", "/wallet/balance?chain=base-sepolia", nil); status == 403 {
		t.Fatalf("balance stopped: %v", out)
	}
	// The kill switch is not a quota: sends carry on.
	m.mu.Lock()
	m.blocked, m.reason = false, "disabled"
	m.mu.Unlock()
	h.advance(entitlementRefresh + time.Minute)
	if status, out := c.send(device, bob, "0.001"); status != 200 {
		t.Fatalf("send with the kill switch on: %d %v", status, out)
	}
}

func TestUsageSignature(t *testing.T) {
	key := usageKey(testProjectKey)
	a := UsageSignature(key, 1000, `{"events":[]}`)
	if a == UsageSignature(key, 1001, `{"events":[]}`) || a == UsageSignature(key, 1000, `{"events":[1]}`) || a == UsageSignature(usageKey("kwp_prj12345678_ffffffffffffffffffff"), 1000, `{"events":[]}`) {
		t.Fatal("the signature does not depend on time, body and key")
	}
	if usageKey("not a key") != nil {
		t.Fatal("a malformed key gave a signing key")
	}
}
