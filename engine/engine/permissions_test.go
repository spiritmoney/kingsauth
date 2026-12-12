package engine

import (
	"context"
	"strings"
	"testing"
)

var choirRoles = map[string][]string{
	"pastor":  {"*"},
	"leader":  {"org:read", "member:*", "invitation:*", "unit:*", "song:*"},
	"singer":  {"org:read", "song:read"},
	"auditor": {"report:read"},
}

func TestCustomRoles(t *testing.T) {
	e, h := orgEngine(t, func(c *Config) {
		c.Permissions = PermissionsConfig{Roles: choirRoles, CreatorRole: "pastor"}
	})
	ctx := context.Background()
	pastor := signedUp(t, e, "pastor@example.com")
	orgID := newOrg(t, e, pastor, "Choir")
	section := newUnit(t, e, pastor, orgID, "", "Tenors")
	row := newUnit(t, e, pastor, orgID, section, "Front row")

	// The built-in roles are gone once you define your own.
	wantCode(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "email": "x@example.com", "role": "member"}), pastor), 400, "invalid_role")
	leader, _ := inviteAndJoin(t, e, h, pastor, orgID, section, "lead@example.com", "leader")
	inviteAndJoin(t, e, h, leader, orgID, row, "sing@example.com", "singer")
	// A leader cannot make a pastor.
	wantCode(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "unitId": row, "email": "p@example.com", "role": "pastor"}), leader), 403, "role_too_high")

	lead, sing := userID(t, h, "lead@example.com"), userID(t, h, "sing@example.com")
	cases := []struct {
		user, action, unit string
		ok                 bool
	}{
		{lead, "song:delete", row, true},     // a leader's role reaches down
		{lead, "song:delete", section, true}, // and at their own unit
		{lead, "song:delete", "", false},     // but not the whole choir
		{sing, "song:read", row, true},
		{sing, "song:delete", row, false},
		{sing, "song:read", section, false}, // nothing above their row
		{userID(t, h, "pastor@example.com"), "anything:at-all", "", true},
	}
	for _, c := range cases {
		d, err := e.Can(ctx, CanQuery{UserID: c.user, Action: c.action, OrgID: orgID, UnitID: c.unit})
		if err != nil {
			t.Fatal(err)
		}
		if d.Allowed != c.ok {
			t.Errorf("%s %s at %q: got %v (%s)", c.user[:6], c.action, c.unit, d.Allowed, d.Reason)
		}
	}

	// Outside the organization, the app-wide role decides.
	stranger := signedUp(t, e, "auditor@example.com")
	sid := userID(t, h, "auditor@example.com")
	if d, _ := e.Can(ctx, CanQuery{UserID: sid, Action: "report:read"}); d.Allowed {
		t.Fatal("no role yet")
	}
	for _, u := range h.data["user"] {
		if u["id"] == sid {
			u["role"] = "auditor"
		}
	}
	if d, _ := e.Can(ctx, CanQuery{UserID: sid, Action: "report:read"}); !d.Allowed {
		t.Fatalf("app-wide role: %s", d.Reason)
	}
	if d, _ := e.Can(ctx, CanQuery{UserID: sid, Action: "report:read", OrgID: orgID}); d.Allowed || d.Reason != "not a member of the organization" {
		t.Fatalf("app-wide roles do not reach into organizations: %+v", d)
	}
	if d, _ := e.Can(ctx, CanQuery{UserID: "nobody", Action: "report:read"}); d.Allowed {
		t.Fatal("unknown user")
	}
	if _, err := e.Can(ctx, CanQuery{UserID: sid, Action: "report:*"}); err == nil {
		t.Fatal("a wildcard is not an action")
	}

	// POST /can answers for the signed-in person only.
	out := want(t, post(e, "/api/auth/can", `{"action":"report:read"}`, stranger), 200)
	if out["allowed"] != true {
		t.Fatalf("/can: %v", out)
	}
	out = want(t, post(e, "/api/auth/can", jsonOf(map[string]any{"action": "song:delete", "orgId": orgID, "unitId": row}), leader), 200)
	if out["allowed"] != true {
		t.Fatalf("/can in a unit: %v", out)
	}
	wantCode(t, post(e, "/api/auth/can", `{"action":"*"}`, leader), 400, "bad_request")
	wantCode(t, post(e, "/api/auth/can", `{"action":"a:b"}`, ""), 401, "unauthorized")

	// A ban stops everything.
	for _, u := range h.data["user"] {
		if u["id"] == lead {
			u["bannedAt"] = millis(h.now)
		}
	}
	if d, _ := e.Can(ctx, CanQuery{UserID: lead, Action: "song:read", OrgID: orgID, UnitID: row}); d.Allowed {
		t.Fatal("a banned user may do nothing")
	}
}

func TestPermissionsConfig(t *testing.T) {
	bad := []PermissionsConfig{
		{Roles: map[string][]string{"Admin": {"*"}}},
		{Roles: map[string][]string{"admin": {"Post:read"}}},
		{Roles: map[string][]string{"admin": {"post"}}},
		{Roles: map[string][]string{"owner": {"*"}}, CreatorRole: "boss"},
		{Roles: map[string][]string{"owner": {"org:*", "member:*"}}},
	}
	for i, p := range bad {
		h := newFakeHost()
		_, err := New(Config{
			BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, Mailer: true,
			Organizations: OrganizationsConfig{Enabled: true}, Permissions: p,
		}, h)
		if err == nil || !strings.Contains(err.Error(), "permissions") {
			t.Errorf("case %d: want a permissions error, got %v", i, err)
		}
	}
	// Roles for app-wide checks alone need no owner.
	h := newFakeHost()
	if _, err := New(Config{
		BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		Permissions: PermissionsConfig{Roles: map[string][]string{"editor": {"post:*"}}},
	}, h); err != nil {
		t.Fatal(err)
	}
}
