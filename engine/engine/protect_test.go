package engine

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

func postFrom(e *Engine, ip, path, body string) Response {
	return e.Handle(context.Background(), Request{
		Method: "POST", URL: origin + path, Body: body, IP: ip,
		Headers: map[string]string{"origin": origin, "content-type": "application/json"},
	})
}

func TestIPRateLimit(t *testing.T) {
	e, h := testEngine(t)
	body := `{"email":"nobody@example.com","password":"wrong password"}`
	for i := 0; i < 10; i++ {
		if r := postFrom(e, "203.0.113.7", "/api/auth/sign-in/email", body); r.Status != 401 {
			t.Fatalf("try %d: %d", i, r.Status)
		}
	}
	r := postFrom(e, "203.0.113.7", "/api/auth/sign-in/email", body)
	if r.Status != 429 || r.Headers["retry-after"] == "" || !strings.Contains(r.Body, "rate_limited") {
		t.Fatalf("11th try: %d %v %s", r.Status, r.Headers, r.Body)
	}
	if r := postFrom(e, "198.51.100.1", "/api/auth/sign-in/email", `{"email":"other@example.com","password":"wrong password"}`); r.Status != 401 {
		t.Fatalf("another address was limited: %d", r.Status)
	}
	h.now = h.now.Add(time.Minute)
	if r := postFrom(e, "203.0.113.7", "/api/auth/sign-in/email", `{"email":"x@example.com","password":"wrong password"}`); r.Status != 401 {
		t.Fatalf("limit did not reset after the window: %d", r.Status)
	}
	// Neither the address nor the email is stored in the clear.
	for _, row := range h.data["rate_limit"] {
		id := row["id"].(string)
		if strings.Contains(id, "203.0.113.7") || strings.Contains(id, "example.com") || len(id) != 64 {
			t.Fatalf("rate limit key leaks data: %s", id)
		}
	}
}

func TestIPv6AddressesShareTheirSlash64(t *testing.T) {
	e, _ := testEngine(t)
	for i := 0; i < 5; i++ {
		postFrom(e, "2001:db8:1:2::"+string(rune('a'+i)), "/api/auth/sign-up/email", `{"email":"a@example.com","password":"correct horse"}`)
	}
	if r := postFrom(e, "2001:db8:1:2:ffff::1", "/api/auth/sign-up/email", `{"email":"b@example.com","password":"correct horse"}`); r.Status != 429 {
		t.Fatalf("same /64 should share a limit: %d", r.Status)
	}
	if r := postFrom(e, "2001:db8:1:3::1", "/api/auth/sign-up/email", `{"email":"c@example.com","password":"correct horse"}`); r.Status != 200 {
		t.Fatalf("another /64 was limited: %d %s", r.Status, r.Body)
	}
}

func TestAccountLimitCountsFailuresOnly(t *testing.T) {
	e, _ := testEngine(t)
	postFrom(e, "", "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`)
	good := `{"email":"ada@example.com","password":"correct horse"}`
	for i := 0; i < 12; i++ {
		if r := postFrom(e, "", "/api/auth/sign-in/email", good); r.Status != 200 {
			t.Fatalf("successful sign-ins must not count: try %d got %d", i, r.Status)
		}
	}
	// Ten failures from ten different addresses lock the account for a while.
	for i := 0; i < 10; i++ {
		postFrom(e, "192.0.2."+string(rune('1'+i)), "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"wrong guess"}`)
	}
	if r := postFrom(e, "192.0.2.200", "/api/auth/sign-in/email", good); r.Status != 429 {
		t.Fatalf("account should be limited: %d", r.Status)
	}
}

func TestEmailSendsAreLimitedPerAddress(t *testing.T) {
	e, h := mailEngine(t, nil)
	for i := 0; i < 5; i++ {
		if r := post(e, "/api/auth/email-otp/send", `{"email":"ada@example.com","type":"sign-in"}`, ""); r.Status != 200 {
			t.Fatalf("send %d: %d", i, r.Status)
		}
	}
	sent := len(h.mail)
	if r := post(e, "/api/auth/email-otp/send", `{"email":"ada@example.com","type":"sign-in"}`, ""); r.Status != 429 || len(h.mail) != sent {
		t.Fatalf("6th send: %d", r.Status)
	}
}

func TestRateLimitsCanBeTurnedOff(t *testing.T) {
	h := newFakeHost()
	e, _ := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		EmailPassword: true, RateLimit: RateLimitConfig{Disabled: true}}, h)
	for i := 0; i < 20; i++ {
		if r := postFrom(e, "203.0.113.7", "/api/auth/sign-in/email", `{"email":"a@example.com","password":"wrong one"}`); r.Status != 401 {
			t.Fatalf("limited while off: %d", r.Status)
		}
	}
}

func rangeBody(password string, count string) string {
	sum := sha1.Sum([]byte(password))
	h := strings.ToUpper(hex.EncodeToString(sum[:]))
	return "0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n" + h[5:] + ":" + count + "\r\n"
}

func TestBreachedPasswordsAreRefused(t *testing.T) {
	e, h := testEngine(t)
	h.http = func(r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
		return hostapi.HTTPResponse{Status: 200, Body: rangeBody("password123", "123456")}, nil
	}
	r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"password123"}`, "")
	if r.Status != 400 || !strings.Contains(r.Body, "breached_password") {
		t.Fatalf("breached password accepted: %d %s", r.Status, r.Body)
	}
	req := h.reqs[0]
	sum := sha1.Sum([]byte("password123"))
	full := strings.ToUpper(hex.EncodeToString(sum[:]))
	if req.URL != "https://api.pwnedpasswords.com/range/"+full[:5] || req.Headers["Add-Padding"] != "true" {
		t.Fatalf("request: %+v", req)
	}
	if strings.Contains(req.URL, full[5:]) || strings.Contains(req.URL, "password123") {
		t.Fatal("more than the hash prefix left the server")
	}
}

func TestPaddingEntriesDoNotCount(t *testing.T) {
	e, h := testEngine(t)
	h.http = func(r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
		return hostapi.HTTPResponse{Status: 200, Body: rangeBody("a fine long password", "0")}, nil
	}
	if r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"a fine long password"}`, ""); r.Status != 200 {
		t.Fatalf("padding entry treated as a breach: %s", r.Body)
	}
}

func TestBreachServiceDownAllowsAndWarns(t *testing.T) {
	for name, do := range map[string]func(hostapi.HTTPRequest) (hostapi.HTTPResponse, error){
		"network error": func(hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
			return hostapi.HTTPResponse{}, errors.New("timeout")
		},
		"503": func(hostapi.HTTPRequest) (hostapi.HTTPResponse, error) { return hostapi.HTTPResponse{Status: 503}, nil },
	} {
		e, h := testEngine(t)
		h.http = do
		if r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, ""); r.Status != 200 {
			t.Fatalf("%s: sign-up blocked: %d", name, r.Status)
		}
		found := false
		for _, l := range h.logs {
			found = found || strings.HasPrefix(l, "warn: breach check unavailable")
		}
		if !found {
			t.Fatalf("%s: no warning logged: %v", name, h.logs)
		}
	}
}

func TestPasswordMinimum(t *testing.T) {
	e, _ := testEngine(t)
	if r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"seven77"}`, ""); r.Status != 400 || !strings.Contains(r.Body, "at least 8") {
		t.Fatalf("7 characters accepted: %s", r.Body)
	}
	h := newFakeHost()
	strict, _ := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		EmailPassword: true, Password: PasswordConfig{MinLength: 12}}, h)
	if r := post(strict, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"elevenchars"}`, ""); r.Status != 400 || !strings.Contains(r.Body, "at least 12") {
		t.Fatalf("minLength ignored: %s", r.Body)
	}
	low, _ := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		EmailPassword: true, Password: PasswordConfig{MinLength: 4}}, newFakeHost())
	if r := post(low, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"short"}`, ""); r.Status != 400 {
		t.Fatal("minLength below 8 must not lower the minimum")
	}
	long := strings.Repeat("a", 257)
	if r := post(low, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"`+long+`"}`, ""); r.Status != 400 || !strings.Contains(r.Body, "at most 256") {
		t.Fatalf("long password: %d %s", r.Status, r.Body)
	}
}

func TestSessionsRecordTheAddress(t *testing.T) {
	e, h := testEngine(t)
	postFrom(e, "203.0.113.9", "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`)
	if h.data["session"][0]["ipAddress"] != "203.0.113.9" {
		t.Fatalf("ip not recorded: %v", h.data["session"][0])
	}
}
