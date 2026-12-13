package engine

import (
	"context"
	"strings"
	"testing"
	"time"
)

func privacyEngine(t *testing.T) (*Engine, *fakeHost) {
	return orgEngine(t, func(c *Config) {
		c.Privacy = PrivacyConfig{Enabled: true, ConsentPurposes: []string{"marketing", "analytics"}}
		c.APIKeys.Enabled = true
		c.OIDCProvider = OIDCProviderConfig{}
	})
}

func TestPrivacyExportHasEverythingAndNoSecrets(t *testing.T) {
	e, h := privacyEngine(t)
	c := signedUp(t, e, "ada@example.com")
	verified(h, "ada@example.com")
	newOrg(t, e, c, "Acme")
	want(t, post(e, "/api/auth/privacy/consents", `{"purpose":"marketing","granted":true,"version":"v1"}`, c), 200)
	want(t, post(e, "/api/auth/api-key/create", `{"name":"ci","permissions":["org:read"]}`, c), 200)

	doc := want(t, get(e, "/api/auth/privacy/export", c), 200)
	for _, k := range []string{"user", "signInMethods", "sessions", "consents", "auditEvents", "memberships", "apiKeys", "wallets", "passkeys"} {
		if doc[k] == nil {
			t.Errorf("export lacks %s", k)
		}
	}
	if doc["user"].(map[string]any)["email"] != "ada@example.com" {
		t.Fatal(doc["user"])
	}
	body := jsonOf(doc)
	for _, secret := range []string{"passwordHash", "tokenHash", "keyHash", "appShare", "sealedKey", "totpSecret", "publicKey", "$argon2", "scrypt$"} {
		if strings.Contains(body, secret) {
			t.Errorf("export holds %s", secret)
		}
	}
	for _, row := range h.data["account"] {
		if ph, _ := row["passwordHash"].(string); ph != "" && strings.Contains(body, ph) {
			t.Fatal("password hash exported")
		}
	}
	if !strings.Contains(body, "privacy.consent") {
		t.Error("audit events missing")
	}
	// A stolen session without a fresh step-up gets nothing.
	h.now = h.now.Add(time.Hour)
	wantCode(t, get(e, "/api/auth/privacy/export", c), 403, "step_up_required")
	wantCode(t, get(e, "/api/auth/privacy/export", ""), 401, "unauthorized")
}

func TestPrivacyDeleteGraceCancelAndRun(t *testing.T) {
	e, h := privacyEngine(t)
	ctx := context.Background()
	c := signedUp(t, e, "ada@example.com")
	signedUp(t, e, "bob@example.com")
	want(t, post(e, "/api/auth/privacy/consents", `{"purpose":"analytics","granted":true}`, c), 200)
	user, _ := h.FindOne(ctx, "user", map[string]any{"email": "ada@example.com"})
	uid := user["id"].(string)

	s := want(t, post(e, "/api/auth/privacy/delete", `{}`, c), 200)
	if s["scheduled"] != true {
		t.Fatal(s)
	}
	at := time.UnixMilli(int64(s["deleteAt"].(float64)))
	if at.Sub(h.now) != 14*24*time.Hour {
		t.Fatalf("grace %v", at.Sub(h.now))
	}
	// Asking twice does not push the date.
	h.now = h.now.Add(time.Minute)
	if s2 := want(t, post(e, "/api/auth/privacy/delete", `{}`, c), 200); s2["deleteAt"] != s["deleteAt"] {
		t.Fatal("date moved")
	}
	// Before the date nothing happens; the account still works.
	h.now = h.now.Add(10 * 24 * time.Hour)
	if _, err := e.Maintain(ctx); err != nil {
		t.Fatal(err)
	}
	if u, _ := h.FindOne(ctx, "user", map[string]any{"id": uid}); u == nil {
		t.Fatal("deleted early")
	}
	// Cancel, then ask again, then let it run.
	c = sessionCookie(t, post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"correct horse"}`, ""))
	want(t, post(e, "/api/auth/privacy/delete/cancel", `{}`, c), 200)
	if st := want(t, get(e, "/api/auth/privacy/delete", c), 200); st["scheduled"] != false {
		t.Fatal(st)
	}
	c = sessionCookie(t, post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"correct horse"}`, ""))
	want(t, post(e, "/api/auth/privacy/delete", `{}`, c), 200)
	h.now = h.now.Add(15 * 24 * time.Hour)
	rep, err := e.Maintain(ctx)
	if err != nil || rep.DeletionsDone != 1 {
		t.Fatalf("%+v %v", rep, err)
	}
	for _, m := range []string{"user", "account", "session", "consent", "deletion_request", "audit_event"} {
		for _, row := range h.data[m] {
			if strings.Contains(jsonOf(row), uid) && m != "audit_event" || row["userId"] == uid {
				t.Errorf("%s still holds the person: %v", m, row)
			}
		}
	}
	for _, row := range h.data["audit_event"] {
		if strings.Contains(jsonOf(row), "ada@example.com") || strings.Contains(jsonOf(row), uid) {
			t.Errorf("audit still names them: %v", row)
		}
	}
	var note bool
	for _, row := range h.data["audit_event"] {
		note = note || row["type"] == "privacy.deleted"
	}
	if !note {
		t.Error("no record that a deletion happened")
	}
	// Someone else is untouched.
	if b, _ := h.FindOne(ctx, "user", map[string]any{"email": "bob@example.com"}); b == nil {
		t.Fatal("someone else was deleted")
	}
}

func TestPrivacyDeleteOrganizations(t *testing.T) {
	e, h := privacyEngine(t)
	ctx := context.Background()
	a := signedUp(t, e, "ada@example.com")
	verified(h, "ada@example.com")
	solo := newOrg(t, e, a, "Solo")
	shared := newOrg(t, e, a, "Shared")
	_, _ = inviteAndJoin(t, e, h, a, shared, "", "bob@example.com", "member")
	// The only owner of a shared organization must hand it on first.
	wantCode(t, post(e, "/api/auth/privacy/delete", `{}`, a), 409, "owns_organization")
	want(t, post(e, "/api/auth/org/delete", jsonOf(map[string]any{"orgId": shared}), a), 200)
	want(t, post(e, "/api/auth/privacy/delete", `{}`, a), 200)
	h.now = h.now.Add(15 * 24 * time.Hour)
	if rep, err := e.Maintain(ctx); err != nil || rep.DeletionsDone != 1 {
		t.Fatalf("%+v %v", rep, err)
	}
	if o, _ := h.FindOne(ctx, "organization", map[string]any{"id": solo}); o != nil {
		t.Fatal("an organization nobody is left in should go with them")
	}
}

func TestPrivacyConsentRecords(t *testing.T) {
	e, h := privacyEngine(t)
	c := signedUp(t, e, "ada@example.com")
	cur := func() map[string]map[string]any {
		out := map[string]map[string]any{}
		for _, x := range want(t, get(e, "/api/auth/privacy/consents", c), 200)["consents"].([]any) {
			m := x.(map[string]any)
			out[m["purpose"].(string)] = m
		}
		return out
	}
	if c0 := cur(); len(c0) != 2 || c0["marketing"]["granted"] != false {
		t.Fatalf("%v", c0)
	}
	want(t, post(e, "/api/auth/privacy/consents", `{"purpose":"marketing","granted":true,"version":"2025-terms"}`, c), 200)
	h.now = h.now.Add(time.Minute)
	want(t, post(e, "/api/auth/privacy/consents", `{"purpose":"marketing","granted":false}`, c), 200)
	if c1 := cur(); c1["marketing"]["granted"] != false || c1["marketing"]["version"] != "" {
		t.Fatalf("%v", c1)
	}
	hist := want(t, get(e, "/api/auth/privacy/consents?history=1", c), 200)["history"].([]any)
	if len(hist) != 2 || hist[1].(map[string]any)["version"] != "2025-terms" {
		t.Fatalf("history: %v", hist)
	}
	wantCode(t, post(e, "/api/auth/privacy/consents", `{"purpose":"selling","granted":true}`, c), 400, "unknown_purpose")
	wantCode(t, post(e, "/api/auth/privacy/consents", `{"purpose":"marketing"}`, c), 400, "bad_request")
	wantCode(t, get(e, "/api/auth/privacy/consents", ""), 401, "unauthorized")
}

func TestPrivacyConfigAndOff(t *testing.T) {
	h := newFakeHost()
	base := Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, EmailPassword: true}
	for i, p := range []PrivacyConfig{
		{Enabled: true, ConsentPurposes: []string{"a b"}},
		{Enabled: true, ConsentPurposes: []string{"x", "x"}},
		{Enabled: true, DeleteGraceDays: func() *int { n := 91; return &n }()},
	} {
		c := base
		c.Privacy = p
		if _, err := New(c, h); err == nil {
			t.Errorf("case %d accepted", i)
		}
	}
	e, _ := testEngine(t)
	if r := get(e, "/api/auth/privacy/consents", ""); r.Status != 404 {
		t.Fatalf("routes exist with privacy off: %d", r.Status)
	}
}
