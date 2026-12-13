//go:build enterprise

package engine

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/url"
	"strings"
	"testing"
)

// A person with no email gets no email claims from the OpenID Connect
// provider, in the ID token and in userinfo.
func TestNoEmailOIDCOmitsEmailClaims(t *testing.T) {
	e, h := oidcEngine(t)
	cookie := signedUp(t, e, "ruth@example.com")
	id := withoutEmail(t, h, "ruth@example.com")
	h.data["user"][0]["name"] = "Ruth"
	for _, u := range h.data["user"] {
		if u["id"] == id {
			u["name"] = "Ruth"
		}
	}
	code := consented(t, e, cookie)
	form := url.Values{"grant_type": {"authorization_code"}, "code": {code}, "code_verifier": {verifier}, "redirect_uri": {"https://app1.test/cb"}}
	tok := want(t, tokenCall(e, form, "app1", appSecret), 200)
	parts := strings.Split(tok["id_token"].(string), ".")
	b, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var claims map[string]any
	_ = json.Unmarshal(b, &claims)
	if claims["sub"] != id || claims["name"] != "Ruth" {
		t.Fatalf("claims: %v", claims)
	}
	for _, k := range []string{"email", "email_verified"} {
		if _, there := claims[k]; there {
			t.Fatalf("%s in the ID token: %v", k, claims)
		}
	}
	ui := e.Handle(context.Background(), Request{Method: "GET", URL: origin + "/api/auth/oidc/userinfo", Headers: map[string]string{"authorization": "Bearer " + tok["access_token"].(string)}})
	got := want(t, ui, 200)
	if _, there := got["email"]; there || got["sub"] != id {
		t.Fatalf("userinfo: %v", got)
	}
}

// A member with no email still reads as a valid SCIM user: userName is
// their id and there is no emails list.
func TestNoEmailSCIMUser(t *testing.T) {
	e, h, orgID, token := scimEngine(t)
	signedUp(t, e, "kc@acme.test")
	id := withoutEmail(t, h, "kc@acme.test")
	if _, err := h.Create(context.Background(), "org_member", map[string]any{
		"id": "m-kc", "orgId": orgID, "userId": id, "unitId": "", "role": "member", "createdAt": float64(1)}); err != nil {
		t.Fatal(err)
	}
	r, u := scim(e, token, "GET", "/Users/"+id, "")
	if r.Status != 200 || u["userName"] != id || u["emails"] != nil {
		t.Fatalf("get: %d %s", r.Status, r.Body)
	}
	r, l := scim(e, token, "GET", "/Users", "")
	if r.Status != 200 || l["totalResults"].(float64) < 1 {
		t.Fatalf("list: %d %s", r.Status, r.Body)
	}
}
