package engine

import (
	"context"
	"strings"
	"testing"
)

func maintain(t *testing.T, e *Engine) MaintainReport {
	t.Helper()
	rep, err := e.Maintain(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return rep
}

func TestRetentionDefaults(t *testing.T) {
	e, _ := passkeyEngine(t, nil)
	r := e.cfg.Retention
	if *r.AuditLogDays != 365 || *r.InactiveAccountDays != 730 || *r.InactiveWarningDays != 30 {
		t.Fatalf("defaults: %d %d %d", *r.AuditLogDays, *r.InactiveAccountDays, *r.InactiveWarningDays)
	}
	if e.cfg.SessionIdle != 7*24*3600 || e.cfg.SessionAbsolute != 30*24*3600 {
		t.Fatalf("session defaults: %d %d", e.cfg.SessionIdle, e.cfg.SessionAbsolute)
	}
	for _, bad := range []RetentionConfig{
		{AuditLogDays: ptr(-1)},
		{InactiveAccountDays: ptr(30), InactiveWarningDays: ptr(30)},
		{InactiveWarningDays: ptr(0)},
	} {
		if _, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, Retention: bad}, newFakeHost()); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}

func ptr(n int) *int { return &n }

func TestAuditLogKeptOneYear(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	signedUp(t, e, "ada@example.com")
	before := len(h.data["audit_event"])
	h.now = h.now.Add(364 * day)
	passwordSignIn(e)
	if rep := maintain(t, e); rep.AuditRemoved != 0 {
		t.Fatalf("removed early: %+v", rep)
	}
	h.now = h.now.Add(2 * day)
	if rep := maintain(t, e); rep.AuditRemoved != before {
		t.Fatalf("want %d removed: %+v", before, rep)
	}
	if len(h.data["audit_event"]) == 0 {
		t.Fatal("newer events removed too")
	}

	keep, h2 := passkeyEngine(t, func(c *Config) { c.Retention.AuditLogDays = ptr(0) })
	signedUp(t, keep, "ada@example.com")
	h2.now = h2.now.Add(50 * 365 * day)
	if rep := maintain(t, keep); rep.AuditRemoved != 0 {
		t.Fatal("auditLogDays 0 should keep everything")
	}
}

func TestInactiveAccountsWarnedThenDeleted(t *testing.T) {
	e, h := passkeyEngine(t, func(c *Config) { c.Mailer = true })
	signedUp(t, e, "ada@example.com")
	signedUp(t, e, "bob@example.com")
	ada := userID(t, h, "ada@example.com")

	// Bob keeps using his account; Ada does not.
	for i := 0; i < 23; i++ {
		h.now = h.now.Add(30 * day)
		post(e, "/api/auth/sign-in/email", `{"email":"bob@example.com","password":"correct horse"}`, "")
	}
	// 690 days in: not yet within the warning window (730 - 30).
	if rep := maintain(t, e); rep.InactiveWarned != 0 {
		t.Fatalf("warned early: %+v", rep)
	}
	h.now = h.now.Add(11 * day)
	h.mail = nil
	rep := maintain(t, e)
	if rep.InactiveWarned != 1 || len(h.mail) != 1 || h.mail[0].To != "ada@example.com" || h.mail[0].Kind != "account-inactive" {
		t.Fatalf("warning: %+v %+v", rep, h.mail)
	}
	if rep := maintain(t, e); rep.InactiveWarned != 0 {
		t.Fatal("warned twice")
	}
	h.now = h.now.Add(28 * day)
	if rep := maintain(t, e); rep.InactiveDeleted != 0 {
		t.Fatalf("deleted before two years: %+v", rep)
	}
	h.now = h.now.Add(2 * day)
	if rep := maintain(t, e); rep.InactiveDeleted != 1 {
		t.Fatalf("not deleted: %+v", rep)
	}
	for _, u := range h.data["user"] {
		if u["id"] == ada {
			t.Fatal("ada still there")
		}
	}
	for _, m := range []string{"session", "account"} {
		for _, row := range h.data[m] {
			if row["userId"] == ada {
				t.Fatalf("%s left behind", m)
			}
		}
	}
	if len(h.data["user"]) != 1 {
		t.Fatal("bob was deleted")
	}
}

func TestComingBackCancelsDeletion(t *testing.T) {
	e, h := passkeyEngine(t, func(c *Config) { c.Mailer = true })
	signedUp(t, e, "ada@example.com")
	h.now = h.now.Add(701 * day)
	if rep := maintain(t, e); rep.InactiveWarned != 1 {
		t.Fatalf("%+v", rep)
	}
	passwordSignIn(e)
	h.now = h.now.Add(40 * day)
	if rep := maintain(t, e); rep.InactiveDeleted != 0 || len(h.data["user"]) != 1 {
		t.Fatalf("deleted after signing in again: %+v", rep)
	}
	if h.data["user"][0]["inactivityWarnedAt"] != nil {
		t.Fatal("warning not cleared")
	}
}

func TestNeverDeletedWithoutWarning(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	signedUp(t, e, "ada@example.com")
	// Maintenance never ran for three years.
	h.now = h.now.Add(3 * 365 * day)
	if rep := maintain(t, e); rep.InactiveDeleted != 0 || rep.InactiveWarned != 1 {
		t.Fatalf("first run after a long gap: %+v", rep)
	}
	h.now = h.now.Add(30 * day)
	if rep := maintain(t, e); rep.InactiveDeleted != 1 {
		t.Fatalf("%+v", rep)
	}
}

func TestMaintainRemovesExpiredRows(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	signedUp(t, e, "ada@example.com")
	h.now = h.now.Add(31 * day)
	if rep := maintain(t, e); rep.ExpiredRemoved < 1 || len(h.data["session"]) != 0 {
		t.Fatalf("%+v, %d sessions", rep, len(h.data["session"]))
	}
}
