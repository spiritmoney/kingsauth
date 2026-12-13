package engine

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"
)

// withoutEmail turns a signed-up person into one with no email address, as
// someone who signed in with KingsChat and has none verified. Their session
// keeps working.
func withoutEmail(t *testing.T, h *fakeHost, email string) string {
	t.Helper()
	id := userID(t, h, email)
	for _, u := range h.data["user"] {
		if u["id"] == id {
			u["email"] = nil
			u["emailVerified"] = false
		}
	}
	return id
}

func TestNoEmailSessionAndPrivacyExport(t *testing.T) {
	e, h := privacyEngine(t)
	c := signedUp(t, e, "ada@example.com")
	withoutEmail(t, h, "ada@example.com")

	s := want(t, get(e, "/api/auth/session", c), 200)
	if s["user"] == nil || s["user"].(map[string]any)["email"] != nil {
		t.Fatalf("session: %v", s)
	}
	doc := want(t, get(e, "/api/auth/privacy/export", c), 200)
	if doc["user"] == nil || doc["user"].(map[string]any)["email"] != nil {
		t.Fatalf("export: %v", doc["user"])
	}
	// Deleting works and nobody is mailed.
	h.mail = nil
	want(t, post(e, "/api/auth/privacy/delete", `{}`, c), 200)
	if len(h.mail) != 0 {
		t.Fatalf("mailed nobody: %+v", h.mail)
	}
}

func TestNoEmailAdminListAndReset(t *testing.T) {
	e, h := adminEngine(t)
	admin := makeAdmin(t, e, h, "root@example.com")
	signedUp(t, e, "ada@example.com")
	id := withoutEmail(t, h, "ada@example.com")

	r := get(e, "/api/auth/admin/users", admin)
	if r.Status != 200 || !strings.Contains(r.Body, id) {
		t.Fatalf("list: %d %s", r.Status, r.Body)
	}
	// An admin reset cannot be announced to someone with no address.
	r = postJSON(e, "/api/auth/admin/users/reset", map[string]any{"userId": id, "reason": "lost phone"}, admin)
	if errorCode(r) != "user_has_no_email" {
		t.Fatalf("reset: %d %s", r.Status, r.Body)
	}
	if len(h.data["account_reset"]) != 0 {
		t.Fatal("a reset was queued")
	}
	// Banning still works.
	if r := postJSON(e, "/api/auth/admin/users/ban", map[string]any{"userId": id, "reason": "test"}, admin); r.Status != 200 {
		t.Fatalf("ban: %d %s", r.Status, r.Body)
	}
}

func TestNoEmailPasskeyAndTOTPLabels(t *testing.T) {
	e, h := twoFactorEngine(t, nil)
	c := signedUp(t, e, "ada@example.com")
	id := withoutEmail(t, h, "ada@example.com")

	opts := options(t, post(e, "/api/auth/passkey/register/options", `{}`, c))
	user := opts["user"].(map[string]any)
	if user["name"] == "" || user["displayName"] == "" {
		t.Fatalf("WebAuthn needs a name: %v", user)
	}
	r := post(e, "/api/auth/two-factor/totp/setup", `{}`, c)
	if r.Status != 200 {
		t.Fatalf("setup: %d %s", r.Status, r.Body)
	}
	var out struct{ URI string }
	if err := json.Unmarshal([]byte(r.Body), &out); err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(out.URI)
	if !strings.HasSuffix(u.Path, ":"+id) || strings.HasSuffix(u.Path, ":") {
		t.Fatalf("label: %s", u.Path)
	}
}

func TestNoEmailInactiveWarningSkippedButAccountStillEnds(t *testing.T) {
	e, h := passkeyEngine(t, func(c *Config) { c.Mailer = true })
	signedUp(t, e, "ada@example.com")
	withoutEmail(t, h, "ada@example.com")
	h.mail = nil
	h.now = h.now.Add(701 * day)
	rep := maintain(t, e)
	if rep.InactiveWarned != 1 || len(h.mail) != 0 {
		t.Fatalf("warned: %+v mail: %+v", rep, h.mail)
	}
	h.now = h.now.Add(31 * day)
	if rep := maintain(t, e); rep.InactiveDeleted != 1 {
		t.Fatalf("not deleted: %+v", rep)
	}
	if len(h.data["user"]) != 0 {
		t.Fatal("still there")
	}
}
