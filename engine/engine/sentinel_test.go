//go:build enterprise

package engine

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"time"
)

func sentinelEngine(t *testing.T, change func(*SentinelConfig)) (*Engine, *fakeHost) {
	t.Helper()
	s := SentinelConfig{Enabled: true, Geo: SentinelGeo{LatitudeHeader: "X-Lat", LongitudeHeader: "X-Lon"}}
	if change != nil {
		change(&s)
	}
	e, h := testEngine2(t, func(c *Config) { c.Sentinel = s })
	post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	return e, h
}

type where struct {
	ip, ua   string
	lat, lon float64
	geo      bool
}

func (w where) req(method, path, body, cookie string) Request {
	hd := map[string]string{"origin": origin, "cookie": cookie, "content-type": "application/json", "user-agent": w.ua}
	if w.geo {
		hd["x-lat"], hd["x-lon"] = strconv.FormatFloat(w.lat, 'f', 4, 64), strconv.FormatFloat(w.lon, 'f', 4, 64)
	}
	return Request{Method: method, URL: origin + path, Body: body, Headers: hd, IP: w.ip}
}

func (w where) signIn(e *Engine, email, password string) Response {
	return e.Handle(context.Background(), w.req("POST", "/api/auth/sign-in/email", jsonOf(map[string]any{"email": email, "password": password}), ""))
}

func (w where) session(e *Engine, cookie string) map[string]any {
	r := e.Handle(context.Background(), w.req("GET", "/api/auth/session", "", cookie))
	var out map[string]any
	_ = json.Unmarshal([]byte(r.Body), &out)
	return out
}

var (
	lagos    = where{ip: "203.0.113.5", ua: "Mozilla/5.0 Chrome/120.0", lat: 6.52, lon: 3.38, geo: true}
	berlin   = where{ip: "198.51.100.7", ua: "Mozilla/5.0 Chrome/120.0", lat: 52.52, lon: 13.40, geo: true}
	attacker = where{ip: "192.0.2.9", ua: "curl/8"}
)

func TestSentinelOffByDefault(t *testing.T) {
	e, _ := testEngine2(t, func(c *Config) {})
	post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	for i := 0; i < 3; i++ {
		attacker.signIn(e, "u"+strconv.Itoa(i)+"@x.test", "wrong password!")
	}
	if r := attacker.signIn(e, "ada@example.com", "correct horse"); r.Status != 200 {
		t.Fatalf("%d %s", r.Status, r.Body)
	}
	if s := attacker.session(e, ""); s["risk"] != nil {
		t.Fatal("risk shown with Sentinel off")
	}
}

func TestSentinelCredentialStuffingBlocks(t *testing.T) {
	e, h := sentinelEngine(t, func(c *SentinelConfig) { c.CredentialStuffing.Accounts = 5 })
	for i := 0; i < 5; i++ {
		attacker.signIn(e, "victim"+strconv.Itoa(i)+"@x.test", "wrong password!")
	}
	r := attacker.signIn(e, "ada@example.com", "correct horse")
	if r.Status != 403 || !strings.Contains(r.Body, "sentinel_blocked") || r.Headers["retry-after"] == "" {
		t.Fatalf("%d %s", r.Status, r.Body)
	}
	// Other addresses are not affected.
	if r := lagos.signIn(e, "ada@example.com", "correct horse"); r.Status != 200 {
		t.Fatalf("%d %s", r.Status, r.Body)
	}
	// Addresses and accounts are stored as hashes only.
	for _, tbl := range []string{"sentinel_hit", "sentinel_block"} {
		for _, row := range h.data[tbl] {
			if s := jsonOf(row); strings.Contains(s, "192.0.2.9") || strings.Contains(s, "victim") {
				t.Fatalf("%s holds plain data: %s", tbl, s)
			}
		}
	}
	if !hasAudit(h, "sentinel.credential_stuffing") {
		t.Fatal("no audit event")
	}
	// The block ends.
	h.now = h.now.Add(31 * time.Minute)
	if r := attacker.signIn(e, "ada@example.com", "correct horse"); r.Status != 200 {
		t.Fatalf("still blocked: %d", r.Status)
	}
}

func hasAudit(h *fakeHost, event string) bool {
	for _, row := range h.data["audit_event"] {
		if row["type"] == event {
			return true
		}
	}
	return false
}

func TestSentinelCredentialStuffingStepUp(t *testing.T) {
	e, _ := sentinelEngine(t, func(c *SentinelConfig) {
		c.CredentialStuffing.Accounts = 4
		c.CredentialStuffing.Action = "step_up"
	})
	for i := 0; i < 4; i++ {
		attacker.signIn(e, "v"+strconv.Itoa(i)+"@x.test", "wrong password!")
	}
	r := attacker.signIn(e, "ada@example.com", "correct horse")
	if r.Status != 200 {
		t.Fatalf("%d %s", r.Status, r.Body)
	}
	c := sessionCookie(t, r)
	risk := attacker.session(e, c)["session"].(map[string]any)["risk"].(map[string]any)
	if risk["flagged"] != true {
		t.Fatalf("%v", risk)
	}
	// Confirming with the password clears it.
	if r := e.Handle(context.Background(), attacker.req("POST", "/api/auth/step-up", `{"password":"correct horse"}`, c)); r.Status != 200 {
		t.Fatalf("%d %s", r.Status, r.Body)
	}
	risk = attacker.session(e, c)["session"].(map[string]any)["risk"].(map[string]any)
	if risk["flagged"] != false {
		t.Fatalf("not cleared: %v", risk)
	}
}

func TestSentinelTrustedIPNeverFlagged(t *testing.T) {
	e, _ := sentinelEngine(t, func(c *SentinelConfig) {
		c.CredentialStuffing.Accounts = 3
		c.TrustedIPs = []string{attacker.ip}
	})
	for i := 0; i < 6; i++ {
		attacker.signIn(e, "v"+strconv.Itoa(i)+"@x.test", "wrong password!")
	}
	if r := attacker.signIn(e, "ada@example.com", "correct horse"); r.Status != 200 {
		t.Fatalf("%d", r.Status)
	}
}

func TestSentinelImpossibleTravel(t *testing.T) {
	for _, action := range []string{"step_up", "block"} {
		t.Run(action, func(t *testing.T) {
			e, h := sentinelEngine(t, func(c *SentinelConfig) { c.ImpossibleTravel.Action = action })
			if r := lagos.signIn(e, "ada@example.com", "correct horse"); r.Status != 200 {
				t.Fatalf("%d", r.Status)
			}
			h.now = h.now.Add(30 * time.Minute) // Lagos to Berlin in half an hour
			r := berlin.signIn(e, "ada@example.com", "correct horse")
			if action == "block" {
				if r.Status != 403 || !strings.Contains(r.Body, "sentinel_blocked") {
					t.Fatalf("%d %s", r.Status, r.Body)
				}
			} else {
				if r.Status != 200 {
					t.Fatalf("%d", r.Status)
				}
				risk := berlin.session(e, sessionCookie(t, r))["session"].(map[string]any)["risk"].(map[string]any)
				if risk["flagged"] != true || !strings.Contains(jsonOf(risk), "impossible_travel") {
					t.Fatalf("%v", risk)
				}
			}
			if !hasAudit(h, "sentinel.impossible_travel") {
				t.Fatal("no audit event")
			}
			// A day later the same trip is fine.
			h.now = h.now.Add(24 * time.Hour)
			if r := berlin.signIn(e, "ada@example.com", "correct horse"); r.Status != 200 {
				t.Fatalf("%d %s", r.Status, r.Body)
			}
		})
	}
}

func TestSentinelNearbyAndUnknownPlacesAreFine(t *testing.T) {
	e, h := sentinelEngine(t, nil)
	lagos.signIn(e, "ada@example.com", "correct horse")
	h.now = h.now.Add(time.Minute)
	near := lagos
	near.lat, near.lon = 6.60, 3.30 // across town
	r := near.signIn(e, "ada@example.com", "correct horse")
	if r.Status != 200 || near.session(e, sessionCookie(t, r))["session"].(map[string]any)["risk"].(map[string]any)["flagged"] != false {
		t.Fatalf("%d %s", r.Status, r.Body)
	}
	nogeo := lagos
	nogeo.geo = false
	if r := nogeo.signIn(e, "ada@example.com", "correct horse"); r.Status != 200 {
		t.Fatalf("%d", r.Status)
	}
	bad := lagos
	bad.lat = 999
	if r := bad.signIn(e, "ada@example.com", "correct horse"); r.Status != 200 {
		t.Fatalf("a nonsense header must be ignored: %d", r.Status)
	}
}

func TestSentinelSessionHijack(t *testing.T) {
	for _, action := range []string{"block", "step_up"} {
		t.Run(action, func(t *testing.T) {
			e, h := sentinelEngine(t, func(c *SentinelConfig) { c.SessionHijack.Action = action })
			r := lagos.signIn(e, "ada@example.com", "correct horse")
			c := sessionCookie(t, r)
			// The same browser after an update is not a thief.
			upd := lagos
			upd.ua = "Mozilla/5.0 Chrome/121.0"
			h.now = h.now.Add(time.Minute)
			if upd.session(e, c)["session"] == nil {
				t.Fatal("a browser update signed the person out")
			}
			// A different browser with the same cookie is.
			s := attacker.session(e, c)
			if action == "block" {
				if s["session"] != nil {
					t.Fatalf("stolen cookie still works: %v", s)
				}
				if again := lagos.session(e, c); again["session"] != nil {
					t.Fatal("the session should be gone for everyone")
				}
			} else {
				sess, _ := s["session"].(map[string]any)
				if sess == nil || sess["risk"].(map[string]any)["flagged"] != true {
					t.Fatalf("%v", s)
				}
				// Sensitive actions need a fresh step-up.
				if rr := e.Handle(context.Background(), attacker.req("POST", "/api/auth/step-up", `{"password":"correct horse"}`, c)); rr.Status != 200 {
					t.Fatalf("%d %s", rr.Status, rr.Body)
				}
				if attacker.session(e, c)["session"].(map[string]any)["risk"].(map[string]any)["flagged"] != false {
					t.Fatal("not cleared")
				}
			}
			if !hasAudit(h, "sentinel.session_hijack") {
				t.Fatal("no audit event")
			}
		})
	}
}

func TestSentinelSessionLocationJump(t *testing.T) {
	e, h := sentinelEngine(t, func(c *SentinelConfig) { c.SessionHijack.Action = "block" })
	c := sessionCookie(t, lagos.signIn(e, "ada@example.com", "correct horse"))
	h.now = h.now.Add(20 * time.Minute)
	if s := berlin.session(e, c); s["session"] != nil {
		t.Fatalf("a cookie that jumped continents still works: %v", s)
	}
}

func TestSentinelConfigChecks(t *testing.T) {
	bad := []func(*SentinelConfig){
		func(c *SentinelConfig) { c.CredentialStuffing.Action = "ban" },
		func(c *SentinelConfig) { c.CredentialStuffing.Accounts = 1 },
		func(c *SentinelConfig) { c.CredentialStuffing.BlockMinutes = 999999 },
		func(c *SentinelConfig) { c.Geo = SentinelGeo{LatitudeHeader: "x-lat"} },
		func(c *SentinelConfig) { c.Geo = SentinelGeo{}; c.ImpossibleTravel.Action = "block" },
	}
	for i, f := range bad {
		c := SentinelConfig{Enabled: true}
		f(&c)
		if _, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, EmailPassword: true, Sentinel: c}, newFakeHost()); err == nil {
			t.Errorf("case %d: expected an error", i)
		}
	}
}
