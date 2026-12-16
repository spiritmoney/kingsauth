package engine

import (
	"strings"
	"testing"
	"time"
)

func signedIn(t *testing.T, e *Engine, email string) string {
	t.Helper()
	post(e, "/api/auth/sign-up/email", `{"email":"`+email+`","password":"correct horse"}`, "")
	return sessionCookie(t, post(e, "/api/auth/sign-in/email", `{"email":"`+email+`","password":"correct horse"}`, ""))
}

func TestChangeEmail(t *testing.T) {
	e, h := mailEngine(t, nil)
	cookie := signedIn(t, e, "ada@example.com")
	other := signedIn(t, e, "ada@example.com")

	if r := post(e, "/api/auth/email/change", `{"newEmail":"ada@example.com"}`, cookie); r.Status != 400 || !strings.Contains(r.Body, "same_email") {
		t.Fatalf("same address: %d %s", r.Status, r.Body)
	}
	if r := post(e, "/api/auth/email/change", `{"newEmail":"ada@new.example"}`, ""); r.Status != 401 {
		t.Fatalf("signed out: %d %s", r.Status, r.Body)
	}
	r := post(e, "/api/auth/email/change", `{"newEmail":"Ada@New.example"}`, cookie)
	if r.Status != 200 || !strings.Contains(r.Body, "sent") {
		t.Fatalf("change: %d %s", r.Status, r.Body)
	}
	m := h.lastMail(t)
	if m.Kind != "email-change-otp" || m.To != "ada@new.example" {
		t.Fatalf("code went to the wrong place: %+v", m)
	}
	code := m.Data["otp"]
	assertNothingStoredInClear(t, h, code)
	// Nothing changes before the code is entered.
	if !strings.Contains(get(e, "/api/auth/session", cookie).Body, "ada@example.com") {
		t.Fatal("the address changed too early")
	}
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	if r := post(e, "/api/auth/email/change/confirm", `{"code":"`+wrong+`"}`, cookie); r.Status != 400 || !strings.Contains(r.Body, "invalid_otp") {
		t.Fatalf("wrong code: %d %s", r.Status, r.Body)
	}
	r = post(e, "/api/auth/email/change/confirm", `{"code":"`+code+`"}`, cookie)
	if r.Status != 200 || !strings.Contains(r.Body, "ada@new.example") {
		t.Fatalf("confirm: %d %s", r.Status, r.Body)
	}
	old := h.lastMail(t)
	if old.Kind != "email-changed" || old.To != "ada@example.com" || !strings.Contains(old.Text, "ada@new.example") {
		t.Fatalf("old address was not told: %+v", old)
	}
	if verifiedOf(h, "ada@new.example") != true {
		t.Fatal("the new address is proven by the code")
	}
	// This session stays, every other one ends.
	if !strings.Contains(get(e, "/api/auth/session", cookie).Body, "ada@new.example") {
		t.Fatal("the session that made the change should stay")
	}
	if strings.Contains(get(e, "/api/auth/session", other).Body, "ada@") {
		t.Fatal("other sessions should be signed out")
	}
	// The code works once.
	if r := post(e, "/api/auth/email/change/confirm", `{"code":"`+code+`"}`, cookie); r.Status != 400 {
		t.Fatalf("reuse: %d %s", r.Status, r.Body)
	}
	// The new address signs in; the old one does not.
	if r := post(e, "/api/auth/sign-in/email", `{"email":"ada@new.example","password":"correct horse"}`, ""); r.Status != 200 {
		t.Fatalf("sign in with the new address: %d %s", r.Status, r.Body)
	}
	if r := post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"correct horse"}`, ""); r.Status != 401 {
		t.Fatalf("sign in with the old address: %d %s", r.Status, r.Body)
	}
}

func TestChangeEmailTriesAndExpiry(t *testing.T) {
	e, h := mailEngine(t, nil)
	cookie := signedIn(t, e, "ada@example.com")
	post(e, "/api/auth/email/change", `{"newEmail":"ada@new.example"}`, cookie)
	code := h.lastMail(t).Data["otp"]
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	for i := 0; i < 3; i++ {
		if r := post(e, "/api/auth/email/change/confirm", `{"code":"`+wrong+`"}`, cookie); r.Status != 400 {
			t.Fatalf("try %d: %d %s", i+1, r.Status, r.Body)
		}
	}
	if r := post(e, "/api/auth/email/change/confirm", `{"code":"`+code+`"}`, cookie); r.Status != 429 {
		t.Fatalf("fourth try: %d %s", r.Status, r.Body)
	}
	post(e, "/api/auth/email/change", `{"newEmail":"ada@new.example"}`, cookie)
	code = h.lastMail(t).Data["otp"]
	h.now = h.now.Add(5*time.Minute + time.Second)
	if r := post(e, "/api/auth/email/change/confirm", `{"code":"`+code+`"}`, cookie); r.Status != 400 {
		t.Fatalf("expired: %d %s", r.Status, r.Body)
	}
}

func TestChangeEmailDoesNotRevealWhoHasAnAccount(t *testing.T) {
	e, h := mailEngine(t, nil)
	cookie := signedIn(t, e, "ada@example.com")
	signedIn(t, e, "bob@example.com")
	before := len(h.mail)
	r := post(e, "/api/auth/email/change", `{"newEmail":"bob@example.com"}`, cookie)
	if r.Status != 200 || !strings.Contains(r.Body, "sent") {
		t.Fatalf("taken address: %d %s", r.Status, r.Body)
	}
	if len(h.mail) != before {
		t.Fatal("no code should go to an address another account has")
	}
}

func TestCodeLifetimeAndTriesAreConfigurable(t *testing.T) {
	e, h := mailEngine(t, func(c *Config) { c.EmailOTP.ExpiresInSeconds = 60; c.EmailOTP.Attempts = 1 })
	code := sendOTP(t, e, h, "ada@example.com", "sign-in")
	if !strings.Contains(h.lastMail(t).Text, "1 minute") {
		t.Fatalf("the email should say how long the code works: %q", h.lastMail(t).Text)
	}
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	post(e, "/api/auth/sign-in/email-otp", `{"email":"ada@example.com","otp":"`+wrong+`"}`, "")
	if r := post(e, "/api/auth/sign-in/email-otp", `{"email":"ada@example.com","otp":"`+code+`"}`, ""); r.Status != 429 {
		t.Fatalf("second try with one allowed: %d %s", r.Status, r.Body)
	}
}
