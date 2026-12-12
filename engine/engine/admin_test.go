package engine

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"
	"time"
)

func adminEngine(t *testing.T) (*Engine, *fakeHost) {
	t.Helper()
	return twoFactorEngine(t, func(c *Config) { c.Admin.Enabled = true })
}

// makeAdmin signs up email and gives it the admin role, as the developer
// would on their server.
func makeAdmin(t *testing.T, e *Engine, h *fakeHost, email string) string {
	t.Helper()
	cookie := signedUp(t, e, email)
	for _, u := range h.data["user"] {
		if u["email"] == email {
			u["role"] = "admin"
		}
	}
	return cookie
}

func userID(t *testing.T, h *fakeHost, email string) string {
	t.Helper()
	for _, u := range h.data["user"] {
		if u["email"] == email {
			return u["id"].(string)
		}
	}
	t.Fatalf("no user %s", email)
	return ""
}

func TestAdminAccess(t *testing.T) {
	e, h := adminEngine(t)
	ada := signedUp(t, e, "ada@example.com")
	for _, path := range []string{"/api/auth/admin/users", "/api/auth/admin/audit"} {
		if r := get(e, path, ada); errorCode(r) != "forbidden" {
			t.Fatalf("%s for a non-admin: %d %s", path, r.Status, r.Body)
		}
		if r := get(e, path, ""); r.Status != 401 {
			t.Fatalf("%s signed out: %d", path, r.Status)
		}
	}
	admin := makeAdmin(t, e, h, "root@example.com")
	r := get(e, "/api/auth/admin/users?limit=1", admin)
	if r.Status != 200 || !strings.Contains(r.Body, `"total":2`) || strings.Count(r.Body, `"email"`) != 1 {
		t.Fatalf("list: %d %s", r.Status, r.Body)
	}
	if r := get(e, "/api/auth/admin/users?email=ADA@example.com", admin); !strings.Contains(r.Body, "ada@example.com") || !strings.Contains(r.Body, `"total":1`) {
		t.Fatalf("by email: %s", r.Body)
	}
	if r := get(e, "/api/auth/admin/users?limit=5000", admin); r.Status != 400 {
		t.Fatalf("huge page: %d", r.Status)
	}
	// Changes need a fresh step-up.
	h.now = h.now.Add(11 * time.Minute)
	if r := postJSON(e, "/api/auth/admin/users/ban", map[string]any{"userId": userID(t, h, "ada@example.com")}, admin); errorCode(r) != "step_up_required" {
		t.Fatalf("ban without step-up: %s", r.Body)
	}
	// Reading still works.
	if r := get(e, "/api/auth/admin/users", admin); r.Status != 200 {
		t.Fatal(r.Body)
	}
	// Without admin.enabled the routes do not exist.
	plain, _ := passkeyEngine(t, nil)
	if r := get(plain, "/api/auth/admin/users", ""); r.Status != 404 {
		t.Fatalf("admin routes without admin.enabled: %d", r.Status)
	}
}

func TestAdminBan(t *testing.T) {
	e, h := adminEngine(t)
	ada := signedUp(t, e, "ada@example.com")
	admin := makeAdmin(t, e, h, "root@example.com")
	id := userID(t, h, "ada@example.com")

	r := postJSON(e, "/api/auth/admin/users/ban", map[string]any{"userId": id, "reason": "spam", "durationSeconds": 3600}, admin)
	if r.Status != 200 || !strings.Contains(r.Body, `"banReason":"spam"`) {
		t.Fatalf("ban: %d %s", r.Status, r.Body)
	}
	if s := get(e, "/api/auth/session", ada).Body; !strings.Contains(s, `"user":null`) {
		t.Fatal("banned user's session still works")
	}
	if r := passwordSignIn(e); errorCode(r) != "user_banned" {
		t.Fatalf("banned user signed in: %s", r.Body)
	}
	// Admins cannot be banned, so one admin cannot lock out the rest.
	if r := postJSON(e, "/api/auth/admin/users/ban", map[string]any{"userId": userID(t, h, "root@example.com")}, admin); errorCode(r) != "cannot_ban_admin" {
		t.Fatalf("banned an admin: %s", r.Body)
	}
	// A timed ban ends by itself.
	h.now = h.now.Add(time.Hour + time.Second)
	if r := passwordSignIn(e); r.Status != 200 {
		t.Fatalf("timed ban did not end: %s", r.Body)
	}
	admin = sessionCookie(t, post(e, "/api/auth/sign-in/email", `{"email":"root@example.com","password":"correct horse"}`, ""))
	postJSON(e, "/api/auth/admin/users/ban", map[string]any{"userId": id}, admin)
	h.now = h.now.Add(365 * 24 * time.Hour)
	if r := passwordSignIn(e); errorCode(r) != "user_banned" {
		t.Fatalf("ban with no end ended: %s", r.Body)
	}
	admin = sessionCookie(t, post(e, "/api/auth/sign-in/email", `{"email":"root@example.com","password":"correct horse"}`, ""))
	if r := postJSON(e, "/api/auth/admin/users/unban", map[string]any{"userId": id}, admin); r.Status != 200 {
		t.Fatal(r.Body)
	}
	if r := passwordSignIn(e); r.Status != 200 {
		t.Fatalf("after unban: %s", r.Body)
	}
	// Each change is in the audit log with the admin's id.
	r = get(e, "/api/auth/admin/audit?type=admin.user_banned&userId="+id, admin)
	var log struct {
		Events []struct {
			Type     string
			Metadata map[string]any
		}
	}
	json.Unmarshal([]byte(r.Body), &log)
	if len(log.Events) != 2 || log.Events[0].Metadata["by"] != userID(t, h, "root@example.com") {
		t.Fatalf("audit: %s", r.Body)
	}
}

func TestAdminSessionsAndAudit(t *testing.T) {
	e, h := adminEngine(t)
	signedUp(t, e, "ada@example.com")
	passwordSignIn(e)
	admin := makeAdmin(t, e, h, "root@example.com")
	id := userID(t, h, "ada@example.com")
	r := get(e, "/api/auth/admin/sessions?userId="+id, admin)
	if r.Status != 200 || strings.Count(r.Body, `"id"`) != 2 {
		t.Fatalf("sessions: %s", r.Body)
	}
	var one struct{ Sessions []struct{ ID string } }
	json.Unmarshal([]byte(r.Body), &one)
	if r := postJSON(e, "/api/auth/admin/sessions/revoke", map[string]any{"sessionId": one.Sessions[0].ID}, admin); r.Status != 200 {
		t.Fatal(r.Body)
	}
	if r := postJSON(e, "/api/auth/admin/sessions/revoke", map[string]any{"userId": id}, admin); !strings.Contains(r.Body, `"count":1`) {
		t.Fatalf("revoke all: %s", r.Body)
	}
	if r := postJSON(e, "/api/auth/admin/sessions/revoke", map[string]any{"userId": id, "sessionId": "x"}, admin); r.Status != 400 {
		t.Fatalf("both: %d", r.Status)
	}

	// Paging the audit log with before.
	r = get(e, "/api/auth/admin/audit?limit=2", admin)
	var page struct {
		Events []struct{ CreatedAt float64 }
	}
	json.Unmarshal([]byte(r.Body), &page)
	if len(page.Events) != 2 {
		t.Fatalf("audit page: %s", r.Body)
	}
	h.now = h.now.Add(time.Second)
	r = get(e, "/api/auth/admin/audit?before="+jsonNumber(page.Events[1].CreatedAt), admin)
	var older struct {
		Events []struct{ CreatedAt float64 }
	}
	if r.Status != 200 || json.Unmarshal([]byte(r.Body), &older) != nil {
		t.Fatal(r.Body)
	}
	for _, ev := range older.Events {
		if ev.CreatedAt >= page.Events[1].CreatedAt {
			t.Fatalf("before returned a newer event: %s", r.Body)
		}
	}
	if r := get(e, "/api/auth/admin/audit?before=yesterday", admin); r.Status != 400 {
		t.Fatalf("bad before: %d", r.Status)
	}
}

func jsonNumber(f float64) string {
	b, _ := json.Marshal(int64(f))
	return string(b)
}

func TestAdminAssistedReset(t *testing.T) {
	e, h := adminEngine(t)
	ada := signedUp(t, e, "ada@example.com")
	enableTOTP(t, e, h, ada)
	addPasskey(t, e, newAuthenticator(t, algES256), ada)
	admin := makeAdmin(t, e, h, "root@example.com")
	id := userID(t, h, "ada@example.com")

	r := postJSON(e, "/api/auth/admin/users/reset", map[string]any{"userId": id, "reason": "lost phone, checked ID on a call"}, admin)
	if r.Status != 200 {
		t.Fatalf("start: %d %s", r.Status, r.Body)
	}
	mail := h.lastMail(t)
	if mail.Kind != "account-reset" || mail.To != "ada@example.com" || !strings.Contains(mail.Data["url"], "/account-reset?token=") {
		t.Fatalf("notice: %+v", mail)
	}
	if r := postJSON(e, "/api/auth/admin/users/reset", map[string]any{"userId": id}, admin); errorCode(r) != "reset_pending" {
		t.Fatalf("second reset: %s", r.Body)
	}
	if s := get(e, "/api/auth/account-reset", ada).Body; !strings.Contains(s, "lost phone") {
		t.Fatalf("user cannot see the reset: %s", s)
	}

	// Nothing happens before 24 hours.
	h.now = h.now.Add(23 * time.Hour)
	if rep, err := e.Maintain(context.Background()); err != nil || rep.ResetsDone != 0 {
		t.Fatalf("early: %+v %v", rep, err)
	}
	if len(h.data["two_factor"]) != 1 || len(h.data["passkey"]) != 1 {
		t.Fatal("reset ran early")
	}
	h.now = h.now.Add(time.Hour + time.Second)
	if rep, err := e.Maintain(context.Background()); err != nil || rep.ResetsDone != 1 {
		t.Fatalf("due: %+v %v", rep, err)
	}
	if len(h.data["two_factor"]) != 0 || len(h.data["passkey"]) != 0 || len(h.data["backup_code"]) != 0 {
		t.Fatal("second step and passkeys not removed")
	}
	done := h.lastMail(t)
	if done.Kind != "account-reset-done" || !strings.Contains(done.Data["url"], "/reset-password?token=") {
		t.Fatalf("done mail: %+v", done)
	}
	if s := get(e, "/api/auth/session", ada).Body; !strings.Contains(s, `"user":null`) {
		t.Fatal("sessions survived the reset")
	}
	// The emailed link sets a new password, and sign-in needs no second step now.
	token, _ := url.Parse(done.Data["url"])
	if r := postJSON(e, "/api/auth/reset-password", map[string]any{"token": token.Query().Get("token"), "newPassword": "a brand new passphrase"}, ""); r.Status != 200 {
		t.Fatalf("new password: %s", r.Body)
	}
	if r := post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"a brand new passphrase"}`, ""); r.Headers["set-cookie"] == "" {
		t.Fatalf("sign-in after reset: %s", r.Body)
	}
	if rep, _ := e.Maintain(context.Background()); rep.ResetsDone != 0 {
		t.Fatal("reset ran twice")
	}
}

func TestAccountResetCanBeCancelled(t *testing.T) {
	e, h := adminEngine(t)
	ada := signedUp(t, e, "ada@example.com")
	enableTOTP(t, e, h, ada)
	admin := makeAdmin(t, e, h, "root@example.com")
	id := userID(t, h, "ada@example.com")

	// By the emailed link, with no sign-in.
	postJSON(e, "/api/auth/admin/users/reset", map[string]any{"userId": id}, admin)
	link, _ := url.Parse(h.lastMail(t).Data["url"])
	token := link.Query().Get("token")
	if r := postJSON(e, "/api/auth/account-reset/cancel", map[string]any{"token": token}, ""); r.Status != 200 {
		t.Fatalf("cancel by link: %s", r.Body)
	}
	if r := postJSON(e, "/api/auth/account-reset/cancel", map[string]any{"token": token}, ""); errorCode(r) != "invalid_token" {
		t.Fatalf("link reused: %s", r.Body)
	}
	if h.lastMail(t).Data["event"] != "account_reset_cancelled" {
		t.Fatal("no notice of the cancel")
	}
	// While signed in.
	postJSON(e, "/api/auth/admin/users/reset", map[string]any{"userId": id}, admin)
	if r := post(e, "/api/auth/account-reset/cancel", `{}`, ada); r.Status != 200 {
		t.Fatalf("cancel signed in: %s", r.Body)
	}
	// By the admin.
	postJSON(e, "/api/auth/admin/users/reset", map[string]any{"userId": id}, admin)
	if r := postJSON(e, "/api/auth/admin/users/reset/cancel", map[string]any{"userId": id}, admin); r.Status != 200 {
		t.Fatalf("cancel by admin: %s", r.Body)
	}
	h.now = h.now.Add(48 * time.Hour)
	if rep, _ := e.Maintain(context.Background()); rep.ResetsDone != 0 || len(h.data["two_factor"]) != 1 {
		t.Fatal("a cancelled reset ran")
	}
}

func TestAdminConfigChecks(t *testing.T) {
	_, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, Admin: AdminConfig{Enabled: true}}, newFakeHost())
	if err == nil || !strings.Contains(err.Error(), "mailer") {
		t.Fatalf("admin without a mailer: %v", err)
	}
	e, _ := adminEngine(t)
	if e.cfg.Admin.ResetWaitSeconds != 86400 {
		t.Fatalf("wait: %d", e.cfg.Admin.ResetWaitSeconds)
	}
	short, _ := twoFactorEngine(t, func(c *Config) { c.Admin = AdminConfig{Enabled: true, ResetWaitSeconds: 60} })
	if short.cfg.Admin.ResetWaitSeconds != 86400 {
		t.Fatal("reset wait below 24 hours accepted")
	}
}
