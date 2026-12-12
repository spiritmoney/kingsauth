package engine

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func signInFrom(t *testing.T, e *Engine, ua string) string {
	t.Helper()
	r := e.Handle(context.Background(), Request{
		Method: "POST", URL: origin + "/api/auth/sign-in/email",
		Body:    `{"email":"ada@example.com","password":"correct horse"}`,
		Headers: map[string]string{"origin": origin, "content-type": "application/json", "user-agent": ua},
	})
	return sessionCookie(t, r)
}

type sessionList struct {
	Sessions []struct {
		ID      string
		Current bool
		Device  struct{ Label string }
	}
}

func listOf(t *testing.T, e *Engine, cookie string) sessionList {
	t.Helper()
	var l sessionList
	r := get(e, "/api/auth/sessions", cookie)
	if r.Status != 200 || json.Unmarshal([]byte(r.Body), &l) != nil {
		t.Fatalf("list: %d %s", r.Status, r.Body)
	}
	return l
}

func TestListAndRevokeSessions(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	signedUp(t, e, "ada@example.com")
	mac := signInFrom(t, e, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15")
	h.now = h.now.Add(time.Minute)
	phone := signInFrom(t, e, "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36")

	l := listOf(t, e, mac)
	if len(l.Sessions) != 3 {
		t.Fatalf("want 3 sessions, got %+v", l)
	}
	if l.Sessions[0].Device.Label != "Chrome on Android" || l.Sessions[0].Current {
		t.Fatalf("newest first: %+v", l.Sessions[0])
	}
	var macID, phoneID string
	for _, s := range l.Sessions {
		if s.Current {
			macID = s.ID
			if s.Device.Label != "Safari on macOS" {
				t.Fatalf("label: %q", s.Device.Label)
			}
		}
	}
	phoneID = l.Sessions[0].ID
	if strings.Contains(get(e, "/api/auth/sessions", mac).Body, "tokenHash") {
		t.Fatal("token hashes leak")
	}

	// Another user cannot end Ada's session.
	eve := signedUp(t, e, "eve@example.com")
	if r := postJSON(e, "/api/auth/sessions/revoke", map[string]any{"id": phoneID}, eve); r.Status != 404 {
		t.Fatalf("eve revoked ada's session: %d %s", r.Status, r.Body)
	}
	// Ending another session needs a fresh step-up.
	h.now = h.now.Add(11 * time.Minute)
	if r := postJSON(e, "/api/auth/sessions/revoke", map[string]any{"id": phoneID}, mac); errorCode(r) != "step_up_required" {
		t.Fatalf("stale session revoked another: %s", r.Body)
	}
	post(e, "/api/auth/step-up", `{"password":"correct horse"}`, mac)
	if r := postJSON(e, "/api/auth/sessions/revoke", map[string]any{"id": phoneID}, mac); r.Status != 200 {
		t.Fatalf("revoke: %d %s", r.Status, r.Body)
	}
	if s := get(e, "/api/auth/session", phone).Body; !strings.Contains(s, `"user":null`) {
		t.Fatal("revoked session still works")
	}

	// Revoke the others: only this one is left.
	signInFrom(t, e, "curl/8.5")
	r := post(e, "/api/auth/sessions/revoke-others", `{}`, mac)
	if r.Status != 200 || !strings.Contains(r.Body, `"count":2`) {
		t.Fatalf("revoke others: %d %s", r.Status, r.Body)
	}
	if l := listOf(t, e, mac); len(l.Sessions) != 1 || l.Sessions[0].ID != macID {
		t.Fatalf("after revoke-others: %+v", l)
	}
	// Revoking the current session signs out.
	r = postJSON(e, "/api/auth/sessions/revoke", map[string]any{"id": macID}, mac)
	if r.Status != 200 || !strings.Contains(r.Headers["set-cookie"], "Max-Age=0") {
		t.Fatalf("revoke current: %d %v", r.Status, r.Headers)
	}
	if r := get(e, "/api/auth/sessions", mac); r.Status != 401 {
		t.Fatalf("list after sign-out: %d", r.Status)
	}
}

func TestSessionListSkipsIdle(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	signedUp(t, e, "ada@example.com")
	signInFrom(t, e, "old")
	h.now = h.now.Add(8 * 24 * time.Hour)
	fresh := signInFrom(t, e, "new")
	if l := listOf(t, e, fresh); len(l.Sessions) != 1 {
		t.Fatalf("idle sessions listed: %+v", l)
	}
}

func TestDescribeDevice(t *testing.T) {
	for ua, want := range map[string]string{
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1": "Safari on iOS",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 Edg/124.0":                   "Edge on Windows",
		"Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0":                                                                  "Firefox on Linux",
		"": "Unknown device",
	} {
		if got := describeDevice(ua)["label"]; got != want {
			t.Errorf("%q: %v, want %s", ua, got, want)
		}
	}
}
