package engine

import (
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"
)

func mailEngine(t *testing.T, change func(*Config)) (*Engine, *fakeHost) {
	t.Helper()
	h := newFakeHost()
	cfg := Config{
		BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		EmailPassword: true, Mailer: true,
		EmailOTP: EmailOTPConfig{Enabled: true}, MagicLink: MagicLinkConfig{Enabled: true},
	}
	if change != nil {
		change(&cfg)
	}
	e, err := New(cfg, h)
	if err != nil {
		t.Fatal(err)
	}
	return e, h
}

var linkRE = regexp.MustCompile(`https?://\S+`)

func mailLink(t *testing.T, h *fakeHost) *url.URL {
	t.Helper()
	m := h.lastMail(t)
	raw := m.Data["url"]
	if raw == "" || !strings.Contains(m.Text, raw) {
		t.Fatalf("no link in %s email: %q", m.Kind, m.Text)
	}
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func getURL(e *Engine, u *url.URL, cookie string) Response {
	return get(e, u.Path+"?"+u.RawQuery, cookie)
}

func verifiedOf(h *fakeHost, email string) any {
	for _, u := range h.data["user"] {
		if u["email"] == email {
			return u["emailVerified"]
		}
	}
	return "missing"
}

// The raw code or token must never be stored, only its keyed hash.
func assertNothingStoredInClear(t *testing.T, h *fakeHost, secret string) {
	t.Helper()
	for model, rows := range h.data {
		for _, r := range rows {
			for k, v := range r {
				if s, ok := v.(string); ok && strings.Contains(s, secret) {
					t.Fatalf("%s.%s holds the raw value", model, k)
				}
			}
		}
	}
}

func TestMailNeedsAMailer(t *testing.T) {
	_, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		EmailOTP: EmailOTPConfig{Enabled: true}}, newFakeHost())
	if err == nil || !strings.Contains(err.Error(), "mailer") {
		t.Fatalf("expected a mailer error, got %v", err)
	}
}

func TestEmailVerificationLink(t *testing.T) {
	e, h := mailEngine(t, func(c *Config) { c.EmailVerification.SendOnSignUp = true })
	r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	if r.Status != 200 || verifiedOf(h, "ada@example.com") != false {
		t.Fatalf("sign-up: %d %s", r.Status, r.Body)
	}
	link := mailLink(t, h)
	if h.lastMail(t).Kind != "verify-email" || link.Path != "/api/auth/verify-email" {
		t.Fatalf("unexpected email: %+v", h.lastMail(t))
	}
	assertNothingStoredInClear(t, h, link.Query().Get("token"))

	q := link.Query()
	q.Set("callbackURL", "/welcome")
	link.RawQuery = q.Encode()
	r = getURL(e, link, "")
	if r.Status != 302 || r.Headers["location"] != "/welcome" || verifiedOf(h, "ada@example.com") != true {
		t.Fatalf("verify: %d %v", r.Status, r.Headers)
	}
	// Used links do not work twice.
	r = getURL(e, link, "")
	if r.Status != 302 || !strings.Contains(r.Headers["location"], "error=invalid_token") {
		t.Fatalf("reuse: %d %v", r.Status, r.Headers)
	}
}

func TestRequiredVerificationBlocksPasswordSignIn(t *testing.T) {
	e, h := mailEngine(t, func(c *Config) { c.EmailVerification.Required = true })
	r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	if r.Status != 200 || r.Headers["set-cookie"] != "" || !strings.Contains(r.Body, "verification_sent") {
		t.Fatalf("sign-up should wait for verification: %d %s", r.Status, r.Body)
	}
	r = post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	if r.Status != 403 || !strings.Contains(r.Body, "email_not_verified") {
		t.Fatalf("sign-in before verifying: %d %s", r.Status, r.Body)
	}
	if r := getURL(e, mailLink(t, h), ""); r.Status != 200 {
		t.Fatalf("verify: %d %s", r.Status, r.Body)
	}
	if r := post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"correct horse"}`, ""); r.Status != 200 {
		t.Fatalf("sign-in after verifying: %d %s", r.Status, r.Body)
	}
}

func TestSignUpWithTakenEmailTellsTheOwner(t *testing.T) {
	e, h := mailEngine(t, nil)
	post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"another one"}`, "")
	if r.Status != 200 || r.Headers["set-cookie"] != "" {
		t.Fatalf("second sign-up: %d %s", r.Status, r.Body)
	}
	if h.lastMail(t).Kind != "existing-account" {
		t.Fatalf("owner not told: %+v", h.lastMail(t))
	}
}

func sendOTP(t *testing.T, e *Engine, h *fakeHost, email, kind string) string {
	t.Helper()
	r := post(e, "/api/auth/email-otp/send", `{"email":"`+email+`","type":"`+kind+`"}`, "")
	if r.Status != 200 || !strings.Contains(r.Body, `"sent"`) {
		t.Fatalf("send: %d %s", r.Status, r.Body)
	}
	code := h.lastMail(t).Data["otp"]
	if !regexp.MustCompile(`^\d{6}$`).MatchString(code) || !strings.Contains(h.lastMail(t).Text, code) {
		t.Fatalf("bad code %q", code)
	}
	assertNothingStoredInClear(t, h, code)
	return code
}

func TestEmailOTPSignIn(t *testing.T) {
	e, h := mailEngine(t, nil)
	code := sendOTP(t, e, h, "ada@example.com", "sign-in")
	r := post(e, "/api/auth/sign-in/email-otp", `{"email":"ada@example.com","otp":"`+code+`"}`, "")
	c := sessionCookie(t, r)
	if verifiedOf(h, "ada@example.com") != true {
		t.Fatal("a new user who signed in with a code is verified")
	}
	if !strings.Contains(get(e, "/api/auth/session", c).Body, "ada@example.com") {
		t.Fatal("no session")
	}
	// Codes work once.
	r = post(e, "/api/auth/sign-in/email-otp", `{"email":"ada@example.com","otp":"`+code+`"}`, "")
	if r.Status != 400 || !strings.Contains(r.Body, "invalid_otp") {
		t.Fatalf("reuse: %d %s", r.Status, r.Body)
	}
}

func TestEmailOTPThreeTries(t *testing.T) {
	e, h := mailEngine(t, nil)
	code := sendOTP(t, e, h, "ada@example.com", "sign-in")
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	for i := 1; i <= 3; i++ {
		r := post(e, "/api/auth/sign-in/email-otp", `{"email":"ada@example.com","otp":"`+wrong+`"}`, "")
		if r.Status != 400 {
			t.Fatalf("try %d: %d %s", i, r.Status, r.Body)
		}
	}
	// The fourth try is refused even with the right code, and the code is gone.
	r := post(e, "/api/auth/sign-in/email-otp", `{"email":"ada@example.com","otp":"`+code+`"}`, "")
	if r.Status != 429 || !strings.Contains(r.Body, "too_many_attempts") {
		t.Fatalf("fourth try: %d %s", r.Status, r.Body)
	}
	if len(h.data["verification"]) != 0 {
		t.Fatal("the code should be deleted")
	}
}

func TestEmailOTPExpiresAfterFiveMinutes(t *testing.T) {
	e, h := mailEngine(t, nil)
	code := sendOTP(t, e, h, "ada@example.com", "sign-in")
	h.now = h.now.Add(5*time.Minute + time.Second)
	r := post(e, "/api/auth/sign-in/email-otp", `{"email":"ada@example.com","otp":"`+code+`"}`, "")
	if r.Status != 400 {
		t.Fatalf("expired code: %d %s", r.Status, r.Body)
	}
}

func TestEmailOTPForVerificationAndSignUpSwitch(t *testing.T) {
	e, h := mailEngine(t, func(c *Config) { c.EmailOTP.DisableSignUp = true })
	// No account and sign-up is off: same answer, no email.
	before := len(h.mail)
	if r := post(e, "/api/auth/email-otp/send", `{"email":"nobody@example.com","type":"sign-in"}`, ""); r.Status != 200 || len(h.mail) != before {
		t.Fatalf("unknown address: %d, %d emails", r.Status, len(h.mail)-before)
	}
	post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	code := sendOTP(t, e, h, "ada@example.com", "email-verification")
	if h.lastMail(t).Kind != "verify-email-otp" {
		t.Fatalf("kind %s", h.lastMail(t).Kind)
	}
	// A verification code cannot be used to sign in.
	if r := post(e, "/api/auth/sign-in/email-otp", `{"email":"ada@example.com","otp":"`+code+`"}`, ""); r.Status != 400 {
		t.Fatalf("cross-use: %d", r.Status)
	}
	if r := post(e, "/api/auth/email-otp/verify-email", `{"email":"ada@example.com","otp":"`+code+`"}`, ""); r.Status != 200 {
		t.Fatalf("verify: %d %s", r.Status, r.Body)
	}
	if verifiedOf(h, "ada@example.com") != true {
		t.Fatal("not verified")
	}
}

func TestMagicLink(t *testing.T) {
	e, h := mailEngine(t, nil)
	r := post(e, "/api/auth/sign-in/magic-link", `{"email":"grace@example.com","callbackURL":"/dashboard"}`, "")
	if r.Status != 200 {
		t.Fatalf("send: %d %s", r.Status, r.Body)
	}
	link := mailLink(t, h)
	assertNothingStoredInClear(t, h, link.Query().Get("token"))
	r = getURL(e, link, "")
	if r.Status != 302 || r.Headers["location"] != "/dashboard" {
		t.Fatalf("verify: %d %v", r.Status, r.Headers)
	}
	c := sessionCookie(t, r)
	if !strings.Contains(get(e, "/api/auth/session", c).Body, "grace@example.com") {
		t.Fatal("no session")
	}
	// Single use.
	r = getURL(e, link, "")
	if r.Status != 302 || r.Headers["set-cookie"] != "" || !strings.Contains(r.Headers["location"], "error=invalid_token") {
		t.Fatalf("reuse: %d %v", r.Status, r.Headers)
	}
}

func TestMagicLinkExpiresAfterFifteenMinutes(t *testing.T) {
	e, h := mailEngine(t, nil)
	post(e, "/api/auth/sign-in/magic-link", `{"email":"grace@example.com"}`, "")
	link := mailLink(t, h)
	h.now = h.now.Add(15*time.Minute + time.Second)
	r := getURL(e, link, "")
	if r.Headers["set-cookie"] != "" || !strings.Contains(r.Headers["location"], "error=invalid_token") {
		t.Fatalf("expired link worked: %d %v", r.Status, r.Headers)
	}
}

func TestRedirectsStayOnTrustedOrigins(t *testing.T) {
	e, _ := mailEngine(t, nil)
	for _, bad := range []string{"https://evil.example/x", "//evil.example", "/\\evil.example", "javascript:alert(1)"} {
		r := post(e, "/api/auth/sign-in/magic-link", `{"email":"a@example.com","callbackURL":"`+strings.ReplaceAll(bad, `\`, `\\`)+`"}`, "")
		if r.Status != 400 || !strings.Contains(r.Body, "invalid_callback_url") {
			t.Errorf("%s: %d %s", bad, r.Status, r.Body)
		}
	}
	if r := post(e, "/api/auth/sign-in/magic-link", `{"email":"a@example.com","callbackURL":"`+origin+`/home"}`, ""); r.Status != 200 {
		t.Errorf("trusted origin refused: %s", r.Body)
	}
}

func TestPasswordReset(t *testing.T) {
	e, h := mailEngine(t, nil)
	old := sessionCookie(t, post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, ""))

	// Unknown addresses get the same answer and no email.
	before := len(h.mail)
	if r := post(e, "/api/auth/request-password-reset", `{"email":"nobody@example.com"}`, ""); r.Status != 200 || len(h.mail) != before {
		t.Fatal("unknown address handled differently")
	}
	if r := post(e, "/api/auth/request-password-reset", `{"email":"ada@example.com","redirectTo":"/new-password"}`, ""); r.Status != 200 {
		t.Fatalf("request: %d %s", r.Status, r.Body)
	}
	link := mailLink(t, h)
	if link.Path != "/new-password" || link.Host != "app.example.com" {
		t.Fatalf("link should go to the app's own page: %s", link)
	}
	token := link.Query().Get("token")
	assertNothingStoredInClear(t, h, token)

	if r := post(e, "/api/auth/reset-password", `{"token":"`+token+`","newPassword":"short"}`, ""); r.Status != 400 || !strings.Contains(r.Body, "weak_password") {
		t.Fatalf("weak password accepted: %s", r.Body)
	}
	if r := post(e, "/api/auth/reset-password", `{"token":"`+token+`","newPassword":"a brand new one"}`, ""); r.Status != 200 {
		t.Fatalf("reset: %d %s", r.Status, r.Body)
	}
	// Signed out everywhere; old password gone; new one works; link used up.
	if !strings.Contains(get(e, "/api/auth/session", old).Body, `"user":null`) {
		t.Fatal("old session survived a reset")
	}
	if r := post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"correct horse"}`, ""); r.Status != 401 {
		t.Fatal("old password still works")
	}
	if r := post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"a brand new one"}`, ""); r.Status != 200 {
		t.Fatal("new password does not work")
	}
	if r := post(e, "/api/auth/reset-password", `{"token":"`+token+`","newPassword":"yet another one"}`, ""); r.Status != 400 {
		t.Fatal("reset link worked twice")
	}
}

func TestPasswordResetExpiresAfterAnHour(t *testing.T) {
	e, h := mailEngine(t, nil)
	post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	post(e, "/api/auth/request-password-reset", `{"email":"ada@example.com"}`, "")
	token := mailLink(t, h).Query().Get("token")
	h.now = h.now.Add(time.Hour + time.Second)
	if r := post(e, "/api/auth/reset-password", `{"token":"`+token+`","newPassword":"a brand new one"}`, ""); r.Status != 400 {
		t.Fatalf("expired reset worked: %d", r.Status)
	}
}

func TestTokensAreBoundToTheirPurpose(t *testing.T) {
	e, h := mailEngine(t, nil)
	post(e, "/api/auth/sign-in/magic-link", `{"email":"ada@example.com"}`, "")
	token := mailLink(t, h).Query().Get("token")
	if r := post(e, "/api/auth/reset-password", `{"token":"`+token+`","newPassword":"a brand new one"}`, ""); r.Status != 400 {
		t.Fatal("a magic link token reset a password")
	}
}
