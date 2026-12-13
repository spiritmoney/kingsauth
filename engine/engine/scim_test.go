//go:build enterprise

package engine

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"
)

func scimEngine(t *testing.T) (*Engine, *fakeHost, string, string) {
	t.Helper()
	e, h := orgEngine(t, func(c *Config) {
		c.SCIM = SCIMConfig{Enabled: true, AllowedDomains: []string{"acme.test"}}
	})
	owner := signedUp(t, e, "owner@acme.test")
	verified(h, "owner@acme.test")
	orgID := newOrg(t, e, owner, "Acme")
	out := want(t, post(e, "/api/auth/org/scim/token/create", jsonOf(map[string]any{"orgId": orgID, "name": "Okta"}), owner), 200)
	return e, h, orgID, out["token"].(map[string]any)["token"].(string)
}

func scim(e *Engine, token, method, path, body string) (Response, map[string]any) {
	r := e.Handle(context.Background(), Request{Method: method, URL: origin + "/api/auth/scim/v2" + path, Body: body,
		Headers: map[string]string{"authorization": "Bearer " + token, "content-type": "application/scim+json"}})
	var out map[string]any
	_ = json.Unmarshal([]byte(r.Body), &out)
	return r, out
}

func TestSCIMTokens(t *testing.T) {
	e, h, orgID, token := scimEngine(t)
	if !strings.HasPrefix(token, "ksc_") {
		t.Fatal(token)
	}
	for _, row := range h.data["scim_token"] {
		if strings.Contains(jsonOf(row), token[12:]) {
			t.Fatal("the token is stored in the clear")
		}
	}
	// Wrong, missing and revoked tokens.
	if r, _ := scim(e, "ksc_nonsense", "GET", "/Users", ""); r.Status != 401 {
		t.Fatalf("%d", r.Status)
	}
	r := e.Handle(context.Background(), Request{Method: "GET", URL: origin + "/api/auth/scim/v2/Users"})
	if r.Status != 401 {
		t.Fatalf("no header: %d", r.Status)
	}
	if r, _ := scim(e, token, "GET", "/Users", ""); r.Status != 200 || !strings.HasPrefix(r.Headers["content-type"], "application/scim+json") {
		t.Fatalf("%d %v", r.Status, r.Headers)
	}
	// A member without scim:manage cannot make or list tokens.
	owner := signInCookie(t, e, "owner@acme.test")
	m, _ := inviteAndJoin(t, e, h, owner, orgID, "", "plain@acme.test", "member")
	wantCode(t, post(e, "/api/auth/org/scim/token/create", jsonOf(map[string]any{"orgId": orgID, "name": "x"}), m), 403, "forbidden")
	list := want(t, get(e, "/api/auth/org/scim/token/list?orgId="+orgID, owner), 200)
	id := list["tokens"].([]any)[0].(map[string]any)["id"].(string)
	want(t, post(e, "/api/auth/org/scim/token/revoke", jsonOf(map[string]any{"orgId": orgID, "tokenId": id}), owner), 200)
	if r, _ := scim(e, token, "GET", "/Users", ""); r.Status != 401 {
		t.Fatalf("a revoked token still works: %d", r.Status)
	}
}

func signInCookie(t *testing.T, e *Engine, email string) string {
	t.Helper()
	r := post(e, "/api/auth/sign-in/email", jsonOf(map[string]any{"email": email, "password": "correct horse"}), "")
	return sessionCookie(t, r)
}

func TestSCIMUsersAndGroups(t *testing.T) {
	e, h, orgID, token := scimEngine(t)
	ctx := context.Background()

	r, u := scim(e, token, "POST", "/Users", `{"schemas":["urn:ietf:params:scim:schemas:core:2.0:User"],"userName":"Bola@Acme.test","externalId":"00u1","name":{"givenName":"Bola","familyName":"Ade"},"active":true}`)
	if r.Status != 201 || u["userName"] != "bola@acme.test" || u["displayName"] != "Bola Ade" || u["externalId"] != "00u1" || u["active"] != true {
		t.Fatalf("create: %d %s", r.Status, r.Body)
	}
	uid := u["id"].(string)
	m, _ := h.FindOne(ctx, "org_member", map[string]any{"orgId": orgID, "userId": uid, "unitId": ""})
	if m == nil || m["role"] != "member" {
		t.Fatalf("not a member with the default role: %v", m)
	}
	user, _ := h.FindOne(ctx, "user", map[string]any{"id": uid})
	if user["emailVerified"] != false {
		t.Fatal("a provisioned email must not count as confirmed")
	}
	// Twice is a conflict; outside the allowed domains is refused.
	if r, _ := scim(e, token, "POST", "/Users", `{"userName":"bola@acme.test"}`); r.Status != 409 {
		t.Fatalf("duplicate: %d", r.Status)
	}
	if r, _ := scim(e, token, "POST", "/Users", `{"userName":"x@elsewhere.test"}`); r.Status != 400 {
		t.Fatalf("domain: %d", r.Status)
	}
	// Find them the way providers do.
	_, l := scim(e, token, "GET", "/Users?filter="+url.QueryEscape(`userName eq "bola@acme.test"`), "")
	if l["totalResults"] != float64(1) {
		t.Fatalf("filter: %v", l)
	}
	_, l = scim(e, token, "GET", "/Users?filter="+url.QueryEscape(`externalId eq "00u1"`), "")
	if l["totalResults"] != float64(1) {
		t.Fatalf("externalId filter: %v", l)
	}
	if r, _ := scim(e, token, "GET", "/Users?filter="+url.QueryEscape(`userName co "a"`), ""); r.Status != 400 {
		t.Fatalf("unsupported filter: %d", r.Status)
	}
	_, l = scim(e, token, "GET", "/Users", "")
	if l["totalResults"] != float64(2) { // the owner and Bola
		t.Fatalf("list: %v", l)
	}

	// A group is a unit; members are people already in the organization.
	r, g := scim(e, token, "POST", "/Groups", `{"displayName":"Finance","members":[{"value":"`+uid+`"}]}`)
	if r.Status != 201 {
		t.Fatalf("group: %d %s", r.Status, r.Body)
	}
	gid := g["id"].(string)
	if unit, _ := h.FindOne(ctx, "org_unit", map[string]any{"id": gid, "orgId": orgID}); unit == nil || unit["name"] != "Finance" {
		t.Fatal("no unit")
	}
	if m, _ := h.FindOne(ctx, "org_member", map[string]any{"unitId": gid, "userId": uid}); m == nil || m["role"] != "member" {
		t.Fatal("not in the unit")
	}
	if r, _ := scim(e, token, "POST", "/Groups", `{"displayName":"Ops","members":[{"value":"someone-else"}]}`); r.Status != 400 {
		t.Fatalf("a stranger in a group: %d", r.Status)
	}
	// PATCH in the shapes Okta and Entra send.
	r, _ = scim(e, token, "PATCH", "/Groups/"+gid, `{"schemas":["urn:ietf:params:scim:api:messages:2.0:PatchOp"],"Operations":[{"op":"Remove","path":"members[value eq \"`+uid+`\"]"}]}`)
	if r.Status != 200 {
		t.Fatalf("patch remove: %d %s", r.Status, r.Body)
	}
	if m, _ := h.FindOne(ctx, "org_member", map[string]any{"unitId": gid, "userId": uid}); m != nil {
		t.Fatal("still in the unit")
	}
	scim(e, token, "PATCH", "/Groups/"+gid, `{"Operations":[{"op":"add","path":"members","value":[{"value":"`+uid+`"}]},{"op":"replace","path":"displayName","value":"Money"}]}`)
	if unit, _ := h.FindOne(ctx, "org_unit", map[string]any{"id": gid}); unit["name"] != "Money" {
		t.Fatalf("renamed? %v", unit["name"])
	}
	if m, _ := h.FindOne(ctx, "org_member", map[string]any{"unitId": gid, "userId": uid}); m == nil {
		t.Fatal("not added back")
	}

	// Turning a person off, with the string form Entra uses.
	r, u = scim(e, token, "PATCH", "/Users/"+uid, `{"Operations":[{"op":"Replace","path":"active","value":"False"}]}`)
	if r.Status != 200 || u["active"] != false {
		t.Fatalf("deactivate: %d %s", r.Status, r.Body)
	}
	if m, _ := h.FindOne(ctx, "org_member", map[string]any{"userId": uid}); m != nil {
		t.Fatal("still a member somewhere")
	}
	_, u = scim(e, token, "GET", "/Users/"+uid, "")
	if u["active"] != false || u["id"] != uid {
		t.Fatalf("a deactivated user should stay visible: %v", u)
	}
	// And back on, without any new role beyond the default.
	_, u = scim(e, token, "PUT", "/Users/"+uid, `{"userName":"bola@acme.test","active":true}`)
	if u["active"] != true {
		t.Fatalf("reactivate: %v", u)
	}
	// A different email cannot be set.
	if r, _ := scim(e, token, "PUT", "/Users/"+uid, `{"userName":"new@acme.test","active":true}`); r.Status != 400 {
		t.Fatalf("rename: %d", r.Status)
	}
	// Deleting a group and a user.
	if r, _ := scim(e, token, "DELETE", "/Groups/"+gid, ""); r.Status != 204 {
		t.Fatalf("delete group: %d", r.Status)
	}
	if r, _ := scim(e, token, "DELETE", "/Users/"+uid, ""); r.Status != 204 {
		t.Fatalf("delete user: %d", r.Status)
	}
	if user, _ := h.FindOne(ctx, "user", map[string]any{"id": uid}); user == nil {
		t.Fatal("SCIM must not delete the person's account")
	}
	if r, _ := scim(e, token, "GET", "/Users/"+uid, ""); r.Status != 404 {
		t.Fatalf("gone: %d", r.Status)
	}
}

func TestSCIMDeprovisioningEndsSessions(t *testing.T) {
	e, h, _, token := scimEngine(t)
	ctx := context.Background()
	r, u := scim(e, token, "POST", "/Users", `{"userName":"temp@acme.test"}`)
	if r.Status != 201 {
		t.Fatal(r.Body)
	}
	uid := u["id"].(string)
	_, _ = h.Create(ctx, "session", map[string]any{"id": "s1", "userId": uid, "tokenHash": "x", "expiresAt": float64(9e12), "createdAt": float64(1), "lastActiveAt": float64(1)})
	scim(e, token, "PATCH", "/Users/"+uid, `{"Operations":[{"op":"replace","value":{"active":false}}]}`)
	if s, _ := h.FindOne(ctx, "session", map[string]any{"userId": uid}); s != nil {
		t.Fatal("their sessions should end when they leave their last organization")
	}
}

func TestSCIMCannotTouchOtherOrganizationsOrTheLastOwner(t *testing.T) {
	e, h, orgID, token := scimEngine(t)
	ctx := context.Background()
	// Another company's person and unit.
	other := signedUp(t, e, "boss@other.test")
	otherOrg := newOrg(t, e, other, "Other")
	otherUnit := newUnit(t, e, other, otherOrg, "", "Secret")
	otherUser := userID(t, h, "boss@other.test")
	if r, _ := scim(e, token, "GET", "/Users/"+otherUser, ""); r.Status != 404 {
		t.Fatalf("saw another organization's user: %d", r.Status)
	}
	if r, _ := scim(e, token, "GET", "/Groups/"+otherUnit, ""); r.Status != 404 {
		t.Fatalf("saw another organization's group: %d", r.Status)
	}
	if r, _ := scim(e, token, "DELETE", "/Users/"+otherUser, ""); r.Status != 404 {
		t.Fatalf("deleted another organization's user: %d", r.Status)
	}
	if m, _ := h.FindOne(ctx, "org_member", map[string]any{"orgId": otherOrg, "userId": otherUser}); m == nil {
		t.Fatal("the other organization lost a member")
	}
	// Our own last owner stays.
	ownerID := userID(t, h, "owner@acme.test")
	if r, _ := scim(e, token, "PATCH", "/Users/"+ownerID, `{"Operations":[{"op":"replace","path":"active","value":false}]}`); r.Status != 409 {
		t.Fatalf("the last owner was removed: %d", r.Status)
	}
	if r, _ := scim(e, token, "DELETE", "/Users/"+ownerID, ""); r.Status != 409 {
		t.Fatalf("the last owner was deleted: %d", r.Status)
	}
	// A person who already has an account is added only when that account's
	// email is confirmed; an unconfirmed one could be someone else's address.
	signedUp(t, e, "carol@acme.test")
	if r, _ := scim(e, token, "POST", "/Users", `{"userName":"carol@acme.test"}`); r.Status != 409 {
		t.Fatalf("unconfirmed account: %d", r.Status)
	}
	verified(h, "carol@acme.test")
	if r, _ := scim(e, token, "POST", "/Users", `{"userName":"carol@acme.test"}`); r.Status != 201 {
		t.Fatalf("confirmed account: %d", r.Status)
	}
	if m, _ := h.FindOne(ctx, "org_member", map[string]any{"orgId": orgID, "userId": userID(t, h, "carol@acme.test")}); m == nil || m["role"] != "member" {
		t.Fatalf("carol: %v", m)
	}
}

func TestSCIMConfig(t *testing.T) {
	h := newFakeHost()
	_, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, SCIM: SCIMConfig{Enabled: true}}, h)
	if err == nil || !strings.Contains(err.Error(), "organizations") {
		t.Fatalf("want an organizations error, got %v", err)
	}
	e, _ := testEngine(t)
	if r := get(e, "/api/auth/scim/v2/Users", ""); r.Status != 404 {
		t.Fatalf("SCIM is off by default: %d", r.Status)
	}
}
