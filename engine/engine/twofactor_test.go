package engine

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"
	"time"
)

// RFC 6238 appendix B, SHA-1, cut to six digits.
func TestTOTPVectors(t *testing.T) {
	secret := []byte("12345678901234567890")
	for unix, want := range map[int64]string{59: "287082", 1111111109: "081804", 1234567890: "005924", 2000000000: "279037"} {
		if got := totpCode(secret, unix/30); got != want {
			t.Errorf("T=%d: %s, want %s", unix, got, want)
		}
	}
}

func TestTOTPWindowAndReplay(t *testing.T) {
	secret := []byte("12345678901234567890")
	now := time.Unix(1_800_000_000, 0)
	step := totpStep(now)
	for _, d := range []int64{-1, 0, 1} {
		if s, ok := totpMatch(secret, totpCode(secret, step+d), now, 0); !ok || s != step+d {
			t.Errorf("step %+d refused", d)
		}
	}
	for _, d := range []int64{-2, 2} {
		if _, ok := totpMatch(secret, totpCode(secret, step+d), now, 0); ok {
			t.Errorf("step %+d accepted", d)
		}
	}
	if _, ok := totpMatch(secret, totpCode(secret, step), now, step); ok {
		t.Error("a used step was accepted again")
	}
	if _, ok := totpMatch(secret, totpCode(secret, step-1), now, step); ok {
		t.Error("an older step was accepted after a newer one")
	}
	if _, ok := totpMatch(secret, " "+totpCode(secret, step)[:3]+" "+totpCode(secret, step)[3:], now, 0); !ok {
		t.Error("spaces in the code should be ignored")
	}
}

// ----- Helpers -----

func twoFactorEngine(t *testing.T, change func(*Config)) (*Engine, *fakeHost) {
	t.Helper()
	return passkeyEngine(t, func(c *Config) {
		c.TwoFactor.Enabled = true
		c.Mailer = true
		c.MagicLink.Enabled = true
		if change != nil {
			change(c)
		}
	})
}

// enableTOTP turns on two-step verification and returns the secret and
// backup codes.
func enableTOTP(t *testing.T, e *Engine, h *fakeHost, cookie string) ([]byte, []string) {
	t.Helper()
	r := post(e, "/api/auth/two-factor/totp/setup", `{}`, cookie)
	var setup struct{ Secret, URI string }
	if r.Status != 200 || json.Unmarshal([]byte(r.Body), &setup) != nil {
		t.Fatalf("setup: %d %s", r.Status, r.Body)
	}
	u, _ := url.Parse(setup.URI)
	if u.Scheme != "otpauth" || u.Host != "totp" || u.Query().Get("secret") != setup.Secret || u.Query().Get("issuer") != "app.example.com" {
		t.Fatalf("uri: %s", setup.URI)
	}
	secret, err := base32NoPad.DecodeString(setup.Secret)
	if err != nil || len(secret) != 20 {
		t.Fatalf("secret: %q", setup.Secret)
	}
	r = postJSON(e, "/api/auth/two-factor/totp/enable", map[string]any{"code": totpCode(secret, totpStep(h.now))}, cookie)
	var enabled struct{ BackupCodes []string }
	if r.Status != 200 || json.Unmarshal([]byte(r.Body), &enabled) != nil || len(enabled.BackupCodes) != 10 {
		t.Fatalf("enable: %d %s", r.Status, r.Body)
	}
	h.now = h.now.Add(30 * time.Second) // the enabling code's step is spent
	return secret, enabled.BackupCodes
}

func pendingFrom(t *testing.T, r Response) string {
	t.Helper()
	for _, c := range r.Cookies {
		if strings.HasPrefix(c, twoFactorCookie+"=") {
			return strings.SplitN(c, ";", 2)[0]
		}
	}
	t.Fatalf("no pending cookie: %d %v %s", r.Status, r.Cookies, r.Body)
	return ""
}

func passwordSignIn(e *Engine) Response {
	return post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
}

// ----- Flows -----

func TestTwoFactorSignIn(t *testing.T) {
	e, h := twoFactorEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	secret, _ := enableTOTP(t, e, h, cookie)
	if h.lastMail(t).Kind != "security-notice" {
		t.Fatal("no notice when two-step verification was turned on")
	}

	r := passwordSignIn(e)
	if r.Status != 200 || !strings.Contains(r.Body, `"twoFactorRequired":true`) || r.Headers["set-cookie"] != "" {
		t.Fatalf("password alone signed in: %d %v %s", r.Status, r.Headers, r.Body)
	}
	if !strings.Contains(r.Body, `"methods":["totp","backup_code"]`) {
		t.Fatalf("methods: %s", r.Body)
	}
	pending := pendingFrom(t, r)

	// The pending cookie is not a session.
	if s := get(e, "/api/auth/session", pending).Body; !strings.Contains(s, `"user":null`) {
		t.Fatalf("pending cookie works as a session: %s", s)
	}
	code := totpCode(secret, totpStep(h.now))
	r = postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": code}, pending)
	if r.Status != 200 || !strings.Contains(r.Body, "ada@example.com") {
		t.Fatalf("verify: %d %s", r.Status, r.Body)
	}
	if s := get(e, "/api/auth/session", sessionCookie(t, r)).Body; !strings.Contains(s, `"stepUpFresh":true`) {
		t.Fatalf("session: %s", s)
	}
	// The pending sign-in is spent.
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": code}, pending); errorCode(r) != "two_factor_expired" {
		t.Fatalf("pending reused: %d %s", r.Status, r.Body)
	}
	// The same code cannot sign in again, even from a fresh password sign-in.
	pending = pendingFrom(t, passwordSignIn(e))
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": code}, pending); errorCode(r) != "invalid_two_factor_code" {
		t.Fatalf("code replayed: %d %s", r.Status, r.Body)
	}
	h.now = h.now.Add(30 * time.Second)
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": totpCode(secret, totpStep(h.now))}, pending); r.Status != 200 {
		t.Fatalf("next code: %d %s", r.Status, r.Body)
	}
}

func TestBackupCodesWorkOnce(t *testing.T) {
	e, h := twoFactorEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	_, codes := enableTOTP(t, e, h, cookie)
	for _, row := range h.data["backup_code"] {
		for _, c := range codes {
			if strings.Contains(row["codeHash"].(string), strings.ReplaceAll(c, "-", "")) {
				t.Fatal("backup code stored in the clear")
			}
		}
	}
	pending := pendingFrom(t, passwordSignIn(e))
	// Typed in capitals, without the dash: still fine.
	typed := strings.ToUpper(strings.ReplaceAll(codes[3], "-", ""))
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"backupCode": typed}, pending); r.Status != 200 {
		t.Fatalf("backup code: %d %s", r.Status, r.Body)
	}
	pending = pendingFrom(t, passwordSignIn(e))
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"backupCode": codes[3]}, pending); errorCode(r) != "invalid_two_factor_code" {
		t.Fatalf("backup code reused: %d %s", r.Status, r.Body)
	}
	if s := get(e, "/api/auth/two-factor", cookie).Body; !strings.Contains(s, `"backupCodesLeft":9`) {
		t.Fatalf("status: %s", s)
	}
	// New codes replace the old ones.
	r := post(e, "/api/auth/two-factor/backup-codes", `{}`, cookie)
	var fresh struct{ BackupCodes []string }
	json.Unmarshal([]byte(r.Body), &fresh)
	if len(fresh.BackupCodes) != 10 {
		t.Fatalf("regenerate: %s", r.Body)
	}
	pending = pendingFrom(t, passwordSignIn(e))
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"backupCode": codes[0]}, pending); errorCode(r) != "invalid_two_factor_code" {
		t.Fatal("an old backup code still works")
	}
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"backupCode": fresh.BackupCodes[0]}, pending); r.Status != 200 {
		t.Fatalf("new backup code: %s", r.Body)
	}
}

func TestTwoFactorTriesAndExpiry(t *testing.T) {
	e, h := twoFactorEngine(t, func(c *Config) { c.RateLimit.Disabled = true })
	cookie := signedUp(t, e, "ada@example.com")
	secret, _ := enableTOTP(t, e, h, cookie)
	pending := pendingFrom(t, passwordSignIn(e))
	for i := 1; i <= twoFactorMaxAttempts; i++ {
		r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": "000000"}, pending)
		want := "invalid_two_factor_code"
		if i == twoFactorMaxAttempts {
			want = "too_many_attempts"
		}
		if errorCode(r) != want {
			t.Fatalf("try %d: %s", i, r.Body)
		}
	}
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": totpCode(secret, totpStep(h.now))}, pending); errorCode(r) != "two_factor_expired" {
		t.Fatalf("sign-in still open after five wrong codes: %s", r.Body)
	}

	pending = pendingFrom(t, passwordSignIn(e))
	h.now = h.now.Add(twoFactorPendingTTL + time.Second)
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": totpCode(secret, totpStep(h.now))}, pending); errorCode(r) != "two_factor_expired" {
		t.Fatalf("expired pending sign-in accepted: %s", r.Body)
	}
}

func TestPasskeyAsSecondStep(t *testing.T) {
	e, h := twoFactorEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	enableTOTP(t, e, h, cookie)
	device := newAuthenticator(t, algES256)
	if r := addPasskey(t, e, device, cookie); r.Status != 200 {
		t.Fatal(r.Body)
	}
	r := passwordSignIn(e)
	if !strings.Contains(r.Body, `"passkey"`) {
		t.Fatalf("passkey not offered: %s", r.Body)
	}
	pending := pendingFrom(t, r)
	opts := options(t, post(e, "/api/auth/two-factor/passkey/options", `{}`, pending))
	if allow := opts["allowCredentials"].([]any); len(allow) != 1 {
		t.Fatalf("allowCredentials: %v", allow)
	}
	r = postJSON(e, "/api/auth/two-factor/passkey/verify", map[string]any{"credential": device.assert(opts["challenge"].(string))}, pending)
	if r.Status != 200 {
		t.Fatalf("passkey second step: %d %s", r.Status, r.Body)
	}

	// Someone else's passkey cannot be Ada's second step.
	eve := signedUp(t, e, "eve@example.com")
	other := newAuthenticator(t, algES256)
	addPasskey(t, e, other, eve)
	pending = pendingFrom(t, passwordSignIn(e))
	opts = options(t, post(e, "/api/auth/two-factor/passkey/options", `{}`, pending))
	if r := postJSON(e, "/api/auth/two-factor/passkey/verify", map[string]any{"credential": other.assert(opts["challenge"].(string))}, pending); errorCode(r) != "invalid_passkey" {
		t.Fatalf("other user's passkey: %d %s", r.Status, r.Body)
	}

	// A passkey sign-in needs no second step.
	if r := signInWithPasskey(t, e, device); r.Status != 200 || strings.Contains(r.Body, "twoFactorRequired") {
		t.Fatalf("passkey sign-in: %s", r.Body)
	}
}

func TestTwoFactorAfterRedirectSignIn(t *testing.T) {
	e, h := twoFactorEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	secret, _ := enableTOTP(t, e, h, cookie)
	post(e, "/api/auth/sign-in/magic-link", `{"email":"ada@example.com","callbackURL":"/dashboard"}`, "")
	link, _ := url.Parse(h.lastMail(t).Data["url"])
	r := get(e, link.Path+"?"+link.RawQuery, "")
	if r.Status != 302 || r.Headers["location"] != "/two-factor?callbackURL=%2Fdashboard" || r.Headers["set-cookie"] != "" {
		t.Fatalf("magic link skipped the second step: %d %v", r.Status, r.Headers)
	}
	r = postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": totpCode(secret, totpStep(h.now))}, pendingFrom(t, r))
	if r.Status != 200 || !strings.Contains(r.Body, `"callbackURL":"/dashboard"`) {
		t.Fatalf("verify: %s", r.Body)
	}
}

func TestStepUp(t *testing.T) {
	e, h := twoFactorEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	h.now = h.now.Add(11 * time.Minute)
	device := newAuthenticator(t, algES256)
	for _, path := range []string{"/api/auth/passkey/register/options", "/api/auth/two-factor/totp/setup", "/api/auth/two-factor/disable"} {
		if r := post(e, path, `{}`, cookie); errorCode(r) != "step_up_required" {
			t.Fatalf("%s without a fresh step-up: %d %s", path, r.Status, r.Body)
		}
	}
	if s := get(e, "/api/auth/session", cookie).Body; !strings.Contains(s, `"stepUpFresh":false`) {
		t.Fatalf("session: %s", s)
	}
	if r := post(e, "/api/auth/step-up", `{"password":"wrong password"}`, cookie); errorCode(r) != "invalid_credentials" {
		t.Fatalf("wrong password: %s", r.Body)
	}
	if r := post(e, "/api/auth/step-up", `{"password":"correct horse"}`, cookie); r.Status != 200 || !strings.Contains(r.Body, "stepUpExpiresAt") {
		t.Fatalf("step-up: %d %s", r.Status, r.Body)
	}
	if r := addPasskey(t, e, device, cookie); r.Status != 200 {
		t.Fatalf("after step-up: %s", r.Body)
	}
	secret, _ := enableTOTP(t, e, h, cookie)

	// Later, step up with a code or a passkey instead.
	h.now = h.now.Add(11 * time.Minute)
	if r := postJSON(e, "/api/auth/step-up", map[string]any{"code": totpCode(secret, totpStep(h.now))}, cookie); r.Status != 200 {
		t.Fatalf("step-up with code: %s", r.Body)
	}
	h.now = h.now.Add(11 * time.Minute)
	opts := options(t, post(e, "/api/auth/step-up/passkey/options", `{}`, cookie))
	if r := postJSON(e, "/api/auth/step-up/passkey/verify", map[string]any{"credential": device.assert(opts["challenge"].(string))}, cookie); r.Status != 200 {
		t.Fatalf("step-up with passkey: %s", r.Body)
	}
	if r := post(e, "/api/auth/two-factor/disable", `{}`, cookie); r.Status != 200 {
		t.Fatalf("disable: %s", r.Body)
	}
	if r := passwordSignIn(e); r.Headers["set-cookie"] == "" {
		t.Fatalf("still asks for a second step after turning it off: %s", r.Body)
	}
}

func TestTOTPSecretIsSealed(t *testing.T) {
	e, h := twoFactorEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	secret, _ := enableTOTP(t, e, h, cookie)
	row := h.data["two_factor"][0]
	sealed := row["totpSecret"].(string)
	if !strings.HasPrefix(sealed, "v1:") || strings.Contains(sealed, base32NoPad.EncodeToString(secret)) {
		t.Fatalf("secret not sealed: %s", sealed)
	}
	if _, err := e.openTOTP("another-user", sealed); err == nil {
		t.Fatal("a sealed secret opened for another user")
	}
	other, _ := New(Config{BaseURL: origin, Secret: strings.Repeat("x", 32), TrustedOrigins: []string{origin}}, h)
	if _, err := other.openTOTP(row["userId"].(string), sealed); err == nil {
		t.Fatal("a sealed secret opened with another app secret")
	}
}

func TestTwoFactorConfig(t *testing.T) {
	if _, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		TwoFactor: TwoFactorConfig{Enabled: true, Page: "https://evil.example/2fa"}}, newFakeHost()); err == nil {
		t.Fatal("a second-step page on another site was accepted")
	}
	e, _ := testEngine(t)
	if r := get(e, "/api/auth/two-factor", ""); r.Status != 404 {
		t.Fatalf("two-factor routes without twoFactor.enabled: %d", r.Status)
	}
}

// Two requests racing with one code both read the old last step; the
// per-step marker lets only the first through.
func TestTOTPRaceMarker(t *testing.T) {
	e, h := twoFactorEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	secret, _ := enableTOTP(t, e, h, cookie)
	code := totpCode(secret, totpStep(h.now))
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": code}, pendingFrom(t, passwordSignIn(e))); r.Status != 200 {
		t.Fatal(r.Body)
	}
	h.data["two_factor"][0]["totpLastStep"] = float64(0) // as the racing request saw it
	if r := postJSON(e, "/api/auth/two-factor/verify", map[string]any{"code": code}, pendingFrom(t, passwordSignIn(e))); errorCode(r) != "invalid_two_factor_code" {
		t.Fatalf("racing replay accepted: %s", r.Body)
	}
}
