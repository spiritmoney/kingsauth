package engine

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"
	"time"
)

func orgEngine(t *testing.T, change func(*Config)) (*Engine, *fakeHost) {
	t.Helper()
	return twoFactorEngine(t, func(c *Config) {
		c.Organizations.Enabled = true
		if change != nil {
			change(c)
		}
	})
}

// want checks the status and decodes the body.
func want(t *testing.T, r Response, status int) map[string]any {
	t.Helper()
	if r.Status != status {
		t.Fatalf("want %d, got %d %s", status, r.Status, r.Body)
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(r.Body), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func wantCode(t *testing.T, r Response, status int, code string) {
	t.Helper()
	out := want(t, r, status)
	if got := out["error"].(map[string]any)["code"]; got != code {
		t.Fatalf("want %s, got %v", code, got)
	}
}

func jsonOf(v map[string]any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func verified(h *fakeHost, email string) {
	for _, u := range h.data["user"] {
		if u["email"] == email {
			u["emailVerified"] = true
		}
	}
}

// inviteAndJoin invites email (signing it up) and accepts, returning the
// new member's cookie and membership id.
func inviteAndJoin(t *testing.T, e *Engine, h *fakeHost, cookie, orgID, unitID, email, role string) (string, string) {
	t.Helper()
	want(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "unitId": unitID, "email": email, "role": role}), cookie), 200)
	token := inviteToken(t, h)
	c := signedUp(t, e, email)
	verified(h, email)
	m := want(t, post(e, "/api/auth/org/invitation/accept", jsonOf(map[string]any{"token": token}), c), 200)
	return c, m["member"].(map[string]any)["id"].(string)
}

func inviteToken(t *testing.T, h *fakeHost) string {
	t.Helper()
	m := h.lastMail(t)
	if m.Kind != "org-invitation" {
		t.Fatalf("last mail is %s", m.Kind)
	}
	u, err := url.Parse(m.Data["url"])
	if err != nil {
		t.Fatal(err)
	}
	return u.Query().Get("token")
}

func newOrg(t *testing.T, e *Engine, cookie, name string) string {
	t.Helper()
	out := want(t, post(e, "/api/auth/org/create", jsonOf(map[string]any{"name": name}), cookie), 200)
	return out["organization"].(map[string]any)["id"].(string)
}

func newUnit(t *testing.T, e *Engine, cookie, orgID, parent, name string) string {
	t.Helper()
	out := want(t, post(e, "/api/auth/org/unit/create", jsonOf(map[string]any{"orgId": orgID, "parentId": parent, "name": name}), cookie), 200)
	return out["unit"].(map[string]any)["id"].(string)
}

func TestOrganizationBasics(t *testing.T) {
	e, h := orgEngine(t, nil)
	owner := signedUp(t, e, "owner@example.com")

	// Slugs are checked and unique.
	wantCode(t, post(e, "/api/auth/org/create", `{"name":"Acme","slug":"Bad Slug"}`, owner), 400, "invalid_slug")
	want(t, post(e, "/api/auth/org/create", `{"name":"Acme","slug":"acme"}`, owner), 200)
	wantCode(t, post(e, "/api/auth/org/create", `{"name":"Other","slug":"acme"}`, owner), 409, "slug_taken")
	wantCode(t, post(e, "/api/auth/org/create", `{"name":"  "}`, owner), 400, "invalid_name")
	wantCode(t, post(e, "/api/auth/org/create", `{"name":"x"}`, ""), 401, "unauthorized")

	orgID := newOrg(t, e, owner, "Choir")
	list := want(t, get(e, "/api/auth/org/list", owner), 200)
	if n := len(list["organizations"].([]any)); n != 2 {
		t.Fatalf("%d organizations", n)
	}
	got := want(t, get(e, "/api/auth/org/get?orgId="+orgID, owner), 200)
	if got["permissions"].([]any)[0] != "*" {
		t.Fatalf("owner permissions: %v", got["permissions"])
	}
	want(t, post(e, "/api/auth/org/update", jsonOf(map[string]any{"orgId": orgID, "name": "Choir Two"}), owner), 200)

	// Someone outside sees nothing, not even that it exists.
	stranger := signedUp(t, e, "stranger@example.com")
	wantCode(t, get(e, "/api/auth/org/get?orgId="+orgID, stranger), 404, "org_not_found")
	wantCode(t, post(e, "/api/auth/org/update", jsonOf(map[string]any{"orgId": orgID, "name": "Mine"}), stranger), 404, "org_not_found")

	// Deleting needs a fresh step-up.
	h.now = h.now.Add(time.Hour)
	wantCode(t, post(e, "/api/auth/org/delete", jsonOf(map[string]any{"orgId": orgID}), owner), 403, "step_up_required")
	h.now = h.now.Add(-time.Hour)
	want(t, post(e, "/api/auth/org/delete", jsonOf(map[string]any{"orgId": orgID}), owner), 200)
	wantCode(t, get(e, "/api/auth/org/get?orgId="+orgID, owner), 404, "org_not_found")
	for _, model := range []string{"org_member", "org_unit", "org_invitation"} {
		for _, r := range h.data[model] {
			if r["orgId"] == orgID {
				t.Fatalf("%s left behind", model)
			}
		}
	}
}

func TestUnitsNest(t *testing.T) {
	e, _ := orgEngine(t, func(c *Config) { c.Organizations.MaxDepth = 3 })
	owner := signedUp(t, e, "owner@example.com")
	orgID := newOrg(t, e, owner, "Church")
	zone := newUnit(t, e, owner, orgID, "", "Zone")
	group := newUnit(t, e, owner, orgID, zone, "Group")
	cell := newUnit(t, e, owner, orgID, group, "Cell")
	wantCode(t, post(e, "/api/auth/org/unit/create", jsonOf(map[string]any{"orgId": orgID, "parentId": cell, "name": "Too deep"}), owner), 400, "unit_too_deep")
	wantCode(t, post(e, "/api/auth/org/unit/create", jsonOf(map[string]any{"orgId": orgID, "parentId": "nope", "name": "x"}), owner), 404, "unit_not_found")

	// No loops: a unit cannot move under itself or below.
	wantCode(t, post(e, "/api/auth/org/unit/update", jsonOf(map[string]any{"orgId": orgID, "unitId": zone, "parentId": cell}), owner), 400, "invalid_parent")
	wantCode(t, post(e, "/api/auth/org/unit/update", jsonOf(map[string]any{"orgId": orgID, "unitId": zone, "parentId": zone}), owner), 400, "invalid_parent")
	// Moving keeps the depth limit for everything below.
	other := newUnit(t, e, owner, orgID, "", "Other")
	wantCode(t, post(e, "/api/auth/org/unit/update", jsonOf(map[string]any{"orgId": orgID, "unitId": zone, "parentId": other}), owner), 400, "unit_too_deep")
	want(t, post(e, "/api/auth/org/unit/update", jsonOf(map[string]any{"orgId": orgID, "unitId": cell, "parentId": ""}), owner), 200)
	want(t, post(e, "/api/auth/org/unit/update", jsonOf(map[string]any{"orgId": orgID, "unitId": cell, "parentId": other, "name": "Cell A"}), owner), 200)

	wantCode(t, post(e, "/api/auth/org/unit/delete", jsonOf(map[string]any{"orgId": orgID, "unitId": other}), owner), 409, "unit_not_empty")
	want(t, post(e, "/api/auth/org/unit/delete", jsonOf(map[string]any{"orgId": orgID, "unitId": cell}), owner), 200)
	want(t, post(e, "/api/auth/org/unit/delete", jsonOf(map[string]any{"orgId": orgID, "unitId": other}), owner), 200)
	got := want(t, get(e, "/api/auth/org/get?orgId="+orgID, owner), 200)
	if n := len(got["units"].([]any)); n != 2 {
		t.Fatalf("%d units left", n)
	}
}

func TestInvitations(t *testing.T) {
	e, h := orgEngine(t, nil)
	owner := signedUp(t, e, "owner@example.com")
	orgID := newOrg(t, e, owner, "Choir")

	wantCode(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "email": "a@example.com", "role": "pope"}), owner), 400, "invalid_role")
	wantCode(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "email": "nope", "role": "member"}), owner), 400, "invalid_email")

	want(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "email": "Ann@Example.com", "role": "member"}), owner), 200)
	first := inviteToken(t, h)
	// A second invitation replaces the first.
	want(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "email": "ann@example.com", "role": "admin"}), owner), 200)
	token := inviteToken(t, h)
	if len(h.data["org_invitation"]) != 1 {
		t.Fatalf("%d invitations", len(h.data["org_invitation"]))
	}
	for _, inv := range h.data["org_invitation"] {
		if strings.Contains(jsonOf(inv), token) {
			t.Fatal("the token is stored in the clear")
		}
	}
	list := want(t, get(e, "/api/auth/org/invitations?orgId="+orgID, owner), 200)
	if len(list["invitations"].([]any)) != 1 {
		t.Fatal("invitation not listed")
	}

	// The preview needs no session.
	preview := want(t, get(e, "/api/auth/org/invitation?token="+url.QueryEscape(token), ""), 200)
	if preview["invitation"].(map[string]any)["organization"].(map[string]any)["name"] != "Choir" {
		t.Fatalf("preview: %v", preview)
	}

	// Only the invited, verified address can accept.
	other := signedUp(t, e, "other@example.com")
	verified(h, "other@example.com")
	wantCode(t, post(e, "/api/auth/org/invitation/accept", jsonOf(map[string]any{"token": token}), other), 403, "invitation_email_mismatch")
	ann := signedUp(t, e, "ann@example.com")
	wantCode(t, post(e, "/api/auth/org/invitation/accept", jsonOf(map[string]any{"token": token}), ann), 403, "email_not_verified")
	verified(h, "ann@example.com")
	wantCode(t, post(e, "/api/auth/org/invitation/accept", jsonOf(map[string]any{"token": first}), ann), 400, "invalid_token")
	m := want(t, post(e, "/api/auth/org/invitation/accept", jsonOf(map[string]any{"token": token}), ann), 200)
	if m["member"].(map[string]any)["role"] != "admin" {
		t.Fatalf("member: %v", m)
	}
	// Single use.
	wantCode(t, post(e, "/api/auth/org/invitation/accept", jsonOf(map[string]any{"token": token}), ann), 400, "invalid_token")

	// Expiry.
	want(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "email": "late@example.com", "role": "member"}), owner), 200)
	late := inviteToken(t, h)
	lateCookie := signedUp(t, e, "late@example.com")
	verified(h, "late@example.com")
	for _, inv := range h.data["org_invitation"] {
		if inv["email"] == "late@example.com" {
			inv["expiresAt"] = millis(h.now.Add(-time.Second))
		}
	}
	wantCode(t, post(e, "/api/auth/org/invitation/accept", jsonOf(map[string]any{"token": late}), lateCookie), 400, "invalid_token")
}

func TestRolesAndEscalation(t *testing.T) {
	e, h := orgEngine(t, nil)
	owner := signedUp(t, e, "owner@example.com")
	orgID := newOrg(t, e, owner, "Church")
	zone := newUnit(t, e, owner, orgID, "", "Zone")
	cell := newUnit(t, e, owner, orgID, zone, "Cell")
	other := newUnit(t, e, owner, orgID, "", "Other zone")

	// An admin of a zone may manage its cells, but not other zones or the
	// organization itself.
	zoneAdmin, zoneAdminID := inviteAndJoin(t, e, h, owner, orgID, zone, "za@example.com", "admin")
	want(t, post(e, "/api/auth/org/unit/create", jsonOf(map[string]any{"orgId": orgID, "parentId": cell, "name": "Sub"}), zoneAdmin), 200)
	wantCode(t, post(e, "/api/auth/org/unit/create", jsonOf(map[string]any{"orgId": orgID, "parentId": other, "name": "x"}), zoneAdmin), 403, "forbidden")
	wantCode(t, post(e, "/api/auth/org/update", jsonOf(map[string]any{"orgId": orgID, "name": "Taken"}), zoneAdmin), 403, "forbidden")
	wantCode(t, post(e, "/api/auth/org/unit/update", jsonOf(map[string]any{"orgId": orgID, "unitId": cell, "parentId": other}), zoneAdmin), 403, "forbidden")

	// No one hands out more than they hold.
	wantCode(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "unitId": cell, "email": "x@example.com", "role": "owner"}), zoneAdmin), 403, "role_too_high")
	member, memberID := inviteAndJoin(t, e, h, zoneAdmin, orgID, cell, "m@example.com", "member")
	wantCode(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "unitId": cell, "email": "y@example.com", "role": "member"}), member), 403, "forbidden")
	wantCode(t, post(e, "/api/auth/org/member/update", jsonOf(map[string]any{"orgId": orgID, "memberId": memberID, "role": "owner"}), zoneAdmin), 403, "role_too_high")
	want(t, post(e, "/api/auth/org/member/update", jsonOf(map[string]any{"orgId": orgID, "memberId": memberID, "role": "admin"}), zoneAdmin), 200)

	// The zone admin's own membership is outside their reach to change
	// upward, and the owner's is out of reach entirely.
	ownerID := ""
	for _, m := range h.data["org_member"] {
		if m["orgId"] == orgID && m["role"] == "owner" {
			ownerID = m["id"].(string)
		}
	}
	wantCode(t, post(e, "/api/auth/org/member/remove", jsonOf(map[string]any{"orgId": orgID, "memberId": ownerID}), zoneAdmin), 403, "forbidden")

	// Members list follows the same reach.
	list := want(t, get(e, "/api/auth/org/members?orgId="+orgID+"&unitId="+cell, zoneAdmin), 200)
	if n := len(list["members"].([]any)); n != 1 {
		t.Fatalf("%d members in the cell", n)
	}
	wantCode(t, get(e, "/api/auth/org/members?orgId="+orgID, zoneAdmin), 403, "forbidden")
	want(t, get(e, "/api/auth/org/members?orgId="+orgID, owner), 200)

	// The last owner cannot leave or be demoted.
	wantCode(t, post(e, "/api/auth/org/member/remove", jsonOf(map[string]any{"orgId": orgID, "memberId": ownerID}), owner), 400, "last_owner")
	wantCode(t, post(e, "/api/auth/org/member/update", jsonOf(map[string]any{"orgId": orgID, "memberId": ownerID, "role": "admin"}), owner), 400, "last_owner")

	// Anyone may leave.
	want(t, post(e, "/api/auth/org/member/remove", jsonOf(map[string]any{"orgId": orgID, "memberId": zoneAdminID}), zoneAdmin), 200)
	wantCode(t, get(e, "/api/auth/org/get?orgId="+orgID, zoneAdmin), 404, "org_not_found")

	// Deleting a unit takes its memberships with it.
	want(t, post(e, "/api/auth/org/unit/delete", jsonOf(map[string]any{"orgId": orgID, "unitId": other}), owner), 200)

	// Revoking an invitation.
	want(t, post(e, "/api/auth/org/invite", jsonOf(map[string]any{"orgId": orgID, "email": "z@example.com", "role": "member"}), owner), 200)
	invs := want(t, get(e, "/api/auth/org/invitations?orgId="+orgID, owner), 200)["invitations"].([]any)
	invID := invs[0].(map[string]any)["id"]
	token := inviteToken(t, h)
	want(t, post(e, "/api/auth/org/invitation/revoke", jsonOf(map[string]any{"orgId": orgID, "invitationId": invID}), owner), 200)
	wantCode(t, get(e, "/api/auth/org/invitation?token="+url.QueryEscape(token), ""), 400, "invalid_token")

	// Every change is in the audit log.
	kinds := map[string]bool{}
	for _, a := range h.data["audit_event"] {
		kinds[a["type"].(string)] = true
	}
	for _, k := range []string{"org.create", "org.unit.create", "org.invitation.create", "org.invitation.accept", "org.member.update", "org.member.remove", "org.unit.delete", "org.invitation.revoke"} {
		if !kinds[k] {
			t.Errorf("no %s in the audit log", k)
		}
	}
}

func TestOrganizationsConfig(t *testing.T) {
	h := newFakeHost()
	_, err := New(Config{
		BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		Organizations: OrganizationsConfig{Enabled: true},
	}, h)
	if err == nil || !strings.Contains(err.Error(), "mailer") {
		t.Fatalf("want a mailer error, got %v", err)
	}
	e, _ := testEngine(t)
	if r := post(e, "/api/auth/org/create", `{"name":"x"}`, ""); r.Status != 404 {
		t.Fatalf("organizations are off by default: %d", r.Status)
	}
}

func TestPermissionMatching(t *testing.T) {
	cases := []struct {
		perm, action string
		ok           bool
	}{
		{"*", "org:delete", true},
		{"member:*", "member:update", true},
		{"member:*", "org:read", false},
		{"member:read", "member:read", true},
		{"member:read", "member:readx", false},
		{"post:*", "post:*", true},
	}
	for _, c := range cases {
		if grants(c.perm, c.action) != c.ok {
			t.Errorf("grants(%q, %q) != %v", c.perm, c.action, c.ok)
		}
	}
	if covers([]string{"member:*"}, []string{"*"}) || !covers([]string{"*"}, []string{"a:b", "c:*"}) || covers([]string{"a:b"}, []string{"a:*"}) {
		t.Error("covers")
	}
	for _, p := range []string{"*", "a:b", "a-b.c:d_e", "a:*"} {
		if !validPermission(p) {
			t.Errorf("%q should be valid", p)
		}
	}
	for _, p := range []string{"", "a", "A:b", "a:", ":b", "*:b", "a:b:c"} {
		if validPermission(p) {
			t.Errorf("%q should be invalid", p)
		}
	}
}
