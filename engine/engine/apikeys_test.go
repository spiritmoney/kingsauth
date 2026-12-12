package engine

import (
	"context"
	"strings"
	"testing"
	"time"
)

func keyEngine(t *testing.T) (*Engine, *fakeHost) {
	t.Helper()
	return orgEngine(t, func(c *Config) {
		c.APIKeys.Enabled = true
		c.Permissions = PermissionsConfig{Roles: map[string][]string{
			"owner":  {"*"},
			"editor": {"post:*", "org:read"},
			"keys":   {"org:read", "api-key:*", "report:read"},
		}}
	})
}

func newKey(t *testing.T, e *Engine, cookie string, body map[string]any) (string, string) {
	t.Helper()
	out := want(t, post(e, "/api/auth/api-key/create", jsonOf(body), cookie), 200)
	return out["key"].(string), out["apiKey"].(map[string]any)["id"].(string)
}

func TestPersonalAPIKeys(t *testing.T) {
	e, h := keyEngine(t)
	ctx := context.Background()
	ed := signedUp(t, e, "ed@example.com")
	edID := userID(t, h, "ed@example.com")
	for _, u := range h.data["user"] {
		if u["id"] == edID {
			u["role"] = "editor"
		}
	}

	wantCode(t, post(e, "/api/auth/api-key/create", `{"name":"ci","permissions":[]}`, ed), 400, "invalid_permissions")
	wantCode(t, post(e, "/api/auth/api-key/create", `{"name":"ci","permissions":["Post:Read"]}`, ed), 400, "invalid_permissions")
	wantCode(t, post(e, "/api/auth/api-key/create", `{"name":"","permissions":["post:read"]}`, ed), 400, "invalid_name")

	key, id := newKey(t, e, ed, map[string]any{"name": "ci", "permissions": []string{"post:read", "report:read"}, "expiresInSeconds": 3600})
	if !strings.HasPrefix(key, "ka_") || len(key) < 50 {
		t.Fatalf("key %q", key)
	}
	for _, k := range h.data["api_key"] {
		if strings.Contains(jsonOf(k), key[12:]) {
			t.Fatal("the key is stored in the clear")
		}
	}
	list := want(t, get(e, "/api/auth/api-key/list", ed), 200)["apiKeys"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["prefix"] != key[:11] || strings.Contains(jsonOf(list[0].(map[string]any)), key[12:]) {
		t.Fatalf("list: %v", list)
	}

	can := func(k, action string) bool {
		t.Helper()
		d, err := e.Can(ctx, CanQuery{APIKey: k, Action: action})
		if err != nil {
			t.Fatal(err)
		}
		return d.Allowed
	}
	if !can(key, "post:read") {
		t.Fatal("in scope and in role")
	}
	if can(key, "post:delete") {
		t.Fatal("in role but not in the key's permissions")
	}
	if can(key, "report:read") {
		t.Fatal("in the key's permissions but not the person's role")
	}
	if can(key+"x", "post:read") || can("nonsense", "post:read") {
		t.Fatal("a wrong key")
	}
	info, err := e.VerifyAPIKey(ctx, key)
	if err != nil || info == nil || info.UserID != edID || len(info.Permissions) != 2 {
		t.Fatalf("verify: %+v %v", info, err)
	}

	// The key loses rights when its person does.
	for _, u := range h.data["user"] {
		if u["id"] == edID {
			u["role"] = nil
		}
	}
	if can(key, "post:read") {
		t.Fatal("role taken away")
	}
	for _, u := range h.data["user"] {
		if u["id"] == edID {
			u["role"] = "editor"
		}
	}

	// Expiry and revoking.
	h.now = h.now.Add(2 * time.Hour)
	if can(key, "post:read") {
		t.Fatal("expired")
	}
	h.now = h.now.Add(-2 * time.Hour)
	ann := signedUp(t, e, "ann@example.com")
	wantCode(t, post(e, "/api/auth/api-key/revoke", jsonOf(map[string]any{"id": id}), ann), 404, "api_key_not_found")
	want(t, post(e, "/api/auth/api-key/revoke", jsonOf(map[string]any{"id": id}), ed), 200)
	if can(key, "post:read") {
		t.Fatal("revoked")
	}

	// Making a key needs a fresh step-up.
	h.now = h.now.Add(time.Hour)
	ed = sessionCookie(t, post(e, "/api/auth/sign-in/email", `{"email":"ed@example.com","password":"correct horse"}`, ""))
	h.now = h.now.Add(time.Hour)
	wantCode(t, post(e, "/api/auth/api-key/create", `{"name":"ci","permissions":["post:read"]}`, ed), 403, "step_up_required")

	kinds := map[string]bool{}
	for _, a := range h.data["audit_event"] {
		kinds[a["type"].(string)] = true
	}
	if !kinds["api-key.create"] || !kinds["api-key.revoke"] {
		t.Fatal("keys are audited")
	}
}

func TestOrganizationAPIKeys(t *testing.T) {
	e, h := keyEngine(t)
	ctx := context.Background()
	owner := signedUp(t, e, "owner@example.com")
	orgID := newOrg(t, e, owner, "Choir")
	other := newOrg(t, e, owner, "Other")
	unit := newUnit(t, e, owner, orgID, "", "Tenors")

	keeper, _ := inviteAndJoin(t, e, h, owner, orgID, "", "keeper@example.com", "keys")
	// No key stronger than its maker.
	wantCode(t, post(e, "/api/auth/api-key/create", jsonOf(map[string]any{"name": "sync", "orgId": orgID, "permissions": []string{"post:read"}}), keeper), 403, "role_too_high")
	editor, _ := inviteAndJoin(t, e, h, owner, orgID, "", "ed@example.com", "editor")
	wantCode(t, post(e, "/api/auth/api-key/create", jsonOf(map[string]any{"name": "sync", "orgId": orgID, "permissions": []string{"post:read"}}), editor), 403, "forbidden")
	stranger := signedUp(t, e, "stranger@example.com")
	wantCode(t, post(e, "/api/auth/api-key/create", jsonOf(map[string]any{"name": "sync", "orgId": orgID, "permissions": []string{"report:read"}}), stranger), 404, "org_not_found")

	key, id := newKey(t, e, keeper, map[string]any{"name": "reports", "orgId": orgID, "permissions": []string{"report:read"}})
	for _, c := range []struct {
		q  CanQuery
		ok bool
	}{
		{CanQuery{APIKey: key, Action: "report:read"}, true},
		{CanQuery{APIKey: key, Action: "report:read", OrgID: orgID, UnitID: unit}, true},
		{CanQuery{APIKey: key, Action: "report:read", OrgID: other}, false},
		{CanQuery{APIKey: key, Action: "report:read", OrgID: orgID, UnitID: "nope"}, false},
		{CanQuery{APIKey: key, Action: "post:read"}, false},
	} {
		d, err := e.Can(ctx, c.q)
		if err != nil || d.Allowed != c.ok {
			t.Errorf("%+v: %+v %v", c.q, d, err)
		}
	}

	// Organization keys are listed for those who may read them.
	list := want(t, get(e, "/api/auth/api-key/list?orgId="+orgID, owner), 200)["apiKeys"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["orgId"] != orgID {
		t.Fatalf("list: %v", list)
	}
	wantCode(t, get(e, "/api/auth/api-key/list?orgId="+orgID, editor), 403, "forbidden")
	wantCode(t, post(e, "/api/auth/api-key/revoke", jsonOf(map[string]any{"id": id}), editor), 403, "forbidden")
	want(t, post(e, "/api/auth/api-key/revoke", jsonOf(map[string]any{"id": id}), owner), 200)
	if d, _ := e.Can(ctx, CanQuery{APIKey: key, Action: "report:read"}); d.Allowed {
		t.Fatal("revoked")
	}

	// Deleting the organization removes its keys.
	newKey(t, e, owner, map[string]any{"name": "x", "orgId": orgID, "permissions": []string{"*"}})
	want(t, post(e, "/api/auth/org/delete", jsonOf(map[string]any{"orgId": orgID}), owner), 200)
	for _, k := range h.data["api_key"] {
		if k["orgId"] == orgID {
			t.Fatal("key left behind")
		}
	}
}

func TestAPIKeysOff(t *testing.T) {
	e, _ := orgEngine(t, nil)
	if _, err := e.Can(context.Background(), CanQuery{APIKey: "ka_x", Action: "a:b"}); err == nil {
		t.Fatal("API keys are off by default")
	}
	if r := post(e, "/api/auth/api-key/create", `{}`, ""); r.Status != 404 {
		t.Fatalf("routes are off: %d", r.Status)
	}
}
