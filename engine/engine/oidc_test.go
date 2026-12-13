//go:build enterprise

package engine

import (
	"context"
	"crypto/ecdsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/url"
	"strings"
	"testing"
)

const (
	appSecret = "app-one-secret-app-one-secret-app-one"
	verifier  = "a-long-random-code-verifier-for-the-test-0123456789"
)

func oidcEngine(t *testing.T) (*Engine, *fakeHost) {
	t.Helper()
	return orgEngine(t, func(c *Config) {
		c.OIDCProvider = OIDCProviderConfig{
			Enabled: true, LoginPage: "/sign-in", ConsentPage: "/consent",
			Clients: []OIDCClient{
				{ID: "app1", Name: "Notes", Secret: appSecret, RedirectURIs: []string{"https://app1.test/cb"}},
				{ID: "own", Name: "Our own app", RedirectURIs: []string{"https://own.test/cb"}, FirstParty: true},
				{ID: "spa", Name: "Single page", RedirectURIs: []string{"http://localhost:5173/cb"}, Scopes: []string{"openid"}},
			},
		}
	})
}

func challenge(v string) string {
	s := sha256.Sum256([]byte(v))
	return base64.RawURLEncoding.EncodeToString(s[:])
}

func authorizeURL(client, redirect, scope string, extra url.Values) string {
	q := url.Values{"client_id": {client}, "redirect_uri": {redirect}, "response_type": {"code"}, "scope": {scope},
		"state": {"st-1"}, "nonce": {"n-1"}, "code_challenge": {challenge(verifier)}, "code_challenge_method": {"S256"}}
	for k, v := range extra {
		q[k] = v
	}
	return "/api/auth/oidc/authorize?" + q.Encode()
}

func location(t *testing.T, r Response) *url.URL {
	t.Helper()
	if r.Status != 302 {
		t.Fatalf("expected a redirect, got %d %s", r.Status, r.Body)
	}
	u, err := url.Parse(r.Headers["location"])
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func tokenCall(e *Engine, form url.Values, basicUser, basicPass string) Response {
	h := map[string]string{"content-type": "application/x-www-form-urlencoded"}
	if basicUser != "" {
		h["authorization"] = "Basic " + base64.StdEncoding.EncodeToString([]byte(url.QueryEscape(basicUser)+":"+url.QueryEscape(basicPass)))
	}
	return e.Handle(context.Background(), Request{Method: "POST", URL: origin + "/api/auth/oidc/token", Body: form.Encode(), Headers: h})
}

// consented walks the whole way to a code for app1.
func consented(t *testing.T, e *Engine, cookie string) string {
	t.Helper()
	r := get(e, authorizeURL("app1", "https://app1.test/cb", "openid profile email", nil), cookie)
	req := location(t, r).Query().Get("request")
	if req == "" || location(t, r).Path != "/consent" {
		t.Fatalf("expected the consent page: %s", r.Headers["location"])
	}
	out := want(t, post(e, "/api/auth/oidc/consent", jsonOf(map[string]any{"request": req, "approve": true}), cookie), 200)
	back, _ := url.Parse(out["redirectTo"].(string))
	if back.Host != "app1.test" || back.Query().Get("state") != "st-1" || back.Query().Get("iss") != origin+"/api/auth" {
		t.Fatalf("back to the app: %v", back)
	}
	return back.Query().Get("code")
}

func TestOIDCFullFlow(t *testing.T) {
	e, h := oidcEngine(t)
	// Discovery and keys.
	disc := want(t, get(e, "/api/auth/.well-known/openid-configuration", ""), 200)
	if disc["authorization_endpoint"] != origin+"/api/auth/oidc/authorize" || disc["issuer"] != origin+"/api/auth" {
		t.Fatalf("discovery: %v", disc)
	}
	jwks := want(t, get(e, "/api/auth/oidc/jwks", ""), 200)["keys"].([]any)
	if len(jwks) != 1 || jwks[0].(map[string]any)["kid"] != "1" {
		t.Fatalf("jwks: %v", jwks)
	}

	// Signed out: sent to the developer's sign-in page and back.
	r := get(e, authorizeURL("app1", "https://app1.test/cb", "openid profile email", nil), "")
	to := location(t, r)
	if to.Path != "/sign-in" || !strings.Contains(to.Query().Get("returnTo"), "/oidc/authorize?") {
		t.Fatalf("signed out: %s", r.Headers["location"])
	}
	// prompt=none says so instead.
	r = get(e, authorizeURL("app1", "https://app1.test/cb", "openid", url.Values{"prompt": {"none"}}), "")
	if location(t, r).Query().Get("error") != "login_required" {
		t.Fatalf("%s", r.Headers["location"])
	}

	cookie := signedUp(t, e, "ruth@example.com")
	code := consented(t, e, cookie)

	// Consent screen data.
	r = get(e, authorizeURL("app1", "https://app1.test/cb", "openid email", url.Values{"prompt": {"consent"}}), cookie)
	info := want(t, get(e, "/api/auth/oidc/consent?request="+location(t, r).Query().Get("request"), cookie), 200)
	if info["client"].(map[string]any)["name"] != "Notes" || len(info["scopes"].([]any)) != 2 || info["user"].(map[string]any)["email"] != "ruth@example.com" {
		t.Fatalf("consent info: %v", info)
	}
	wantCode(t, get(e, "/api/auth/oidc/consent?request=nope", cookie), 404, "request_not_found")
	wantCode(t, get(e, "/api/auth/oidc/consent?request=x", ""), 401, "unauthorized")

	// Wrong secret, wrong verifier and wrong redirect all fail, and spend the code.
	form := func(code, v, redirect string) url.Values {
		return url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {redirect}, "code_verifier": {v}}
	}
	if r := tokenCall(e, form(code, verifier, "https://app1.test/cb"), "app1", "wrong-secret-wrong-secret-wrong-secret"); r.Status != 401 {
		t.Fatalf("wrong secret: %d %s", r.Status, r.Body)
	}
	if r := tokenCall(e, form(code, "another-verifier", "https://app1.test/cb"), "app1", appSecret); r.Status != 400 {
		t.Fatalf("wrong verifier: %d", r.Status)
	}
	if r := tokenCall(e, form(code, verifier, "https://app1.test/cb"), "app1", appSecret); r.Status != 400 {
		t.Fatalf("a spent code worked: %d", r.Status)
	}

	// Consent is remembered, so the next request goes straight back with a code.
	code = location(t, get(e, authorizeURL("app1", "https://app1.test/cb", "openid profile email", nil), cookie)).Query().Get("code")
	tok := want(t, tokenCall(e, form(code, verifier, "https://app1.test/cb"), "app1", appSecret), 200)
	if tok["token_type"] != "Bearer" || tok["scope"] != "openid profile email" {
		t.Fatalf("token: %v", tok)
	}
	// The ID token: signature with the published key, and the claims.
	parts := strings.Split(tok["id_token"].(string), ".")
	if len(parts) != 3 {
		t.Fatal("not a JWT")
	}
	sig, _ := base64.RawURLEncoding.DecodeString(parts[2])
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	pub := testKey("1").PublicKey
	if !ecdsa.Verify(&pub, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		t.Fatal("the ID token signature does not check against the key")
	}
	var hdr, claims map[string]any
	b, _ := base64.RawURLEncoding.DecodeString(parts[0])
	_ = json.Unmarshal(b, &hdr)
	b, _ = base64.RawURLEncoding.DecodeString(parts[1])
	_ = json.Unmarshal(b, &claims)
	if hdr["alg"] != "ES256" || hdr["kid"] != "1" || claims["iss"] != origin+"/api/auth" || claims["aud"] != "app1" || claims["nonce"] != "n-1" ||
		claims["email"] != "ruth@example.com" || claims["email_verified"] != false || claims["sub"] != userID(t, h, "ruth@example.com") {
		t.Fatalf("claims: %v %v", hdr, claims)
	}
	for k := range claims {
		switch k {
		case "iss", "sub", "aud", "iat", "exp", "auth_time", "nonce", "email", "email_verified", "name":
		default:
			t.Fatalf("an unexpected claim: %s", k)
		}
	}
	// Userinfo.
	ui := e.Handle(context.Background(), Request{Method: "GET", URL: origin + "/api/auth/oidc/userinfo", Headers: map[string]string{"authorization": "Bearer " + tok["access_token"].(string)}})
	if got := want(t, ui, 200); got["email"] != "ruth@example.com" || got["sub"] != claims["sub"] {
		t.Fatalf("userinfo: %v", got)
	}
	if ui := e.Handle(context.Background(), Request{Method: "GET", URL: origin + "/api/auth/oidc/userinfo", Headers: map[string]string{"authorization": "Bearer kat_nonsense"}}); ui.Status != 401 {
		t.Fatalf("a made-up token: %d", ui.Status)
	}
	for _, row := range h.data["oidc_token"] {
		if strings.Contains(jsonOf(row), tok["access_token"].(string)[8:]) {
			t.Fatal("the access token is stored in the clear")
		}
	}

	// Remembered consent: no screen the second time. Revoking brings it back and ends the token.
	r = get(e, authorizeURL("app1", "https://app1.test/cb", "openid email", nil), cookie)
	if location(t, r).Host != "app1.test" || location(t, r).Query().Get("code") == "" {
		t.Fatalf("a remembered yes: %s", r.Headers["location"])
	}
	grants := want(t, get(e, "/api/auth/oidc/grants", cookie), 200)["grants"].([]any)
	if len(grants) != 1 || grants[0].(map[string]any)["clientId"] != "app1" {
		t.Fatalf("grants: %v", grants)
	}
	want(t, post(e, "/api/auth/oidc/grants/revoke", `{"clientId":"app1"}`, cookie), 200)
	ui = e.Handle(context.Background(), Request{Method: "GET", URL: origin + "/api/auth/oidc/userinfo", Headers: map[string]string{"authorization": "Bearer " + tok["access_token"].(string)}})
	if ui.Status != 401 {
		t.Fatalf("a revoked token still works: %d", ui.Status)
	}
	r = get(e, authorizeURL("app1", "https://app1.test/cb", "openid", url.Values{"prompt": {"none"}}), cookie)
	if location(t, r).Query().Get("error") != "consent_required" {
		t.Fatalf("after revoking: %s", r.Headers["location"])
	}
}

func TestOIDCClientsAndRequests(t *testing.T) {
	e, _ := oidcEngine(t)
	cookie := signedUp(t, e, "ruth@example.com")

	// An address the app did not register is never redirected to.
	wantCode(t, get(e, authorizeURL("app1", "https://evil.test/cb", "openid", nil), cookie), 400, "invalid_request")
	wantCode(t, get(e, authorizeURL("nobody", "https://app1.test/cb", "openid", nil), cookie), 400, "invalid_client")
	// Problems with the request go back to the app.
	for name, c := range map[string]struct {
		q     url.Values
		scope string
		err   string
	}{
		"no pkce":           {url.Values{"code_challenge": {""}}, "openid", "invalid_request"},
		"plain pkce":        {url.Values{"code_challenge_method": {"plain"}}, "openid", "invalid_request"},
		"implicit":          {url.Values{"response_type": {"token"}}, "openid", "unsupported_response_type"},
		"no openid":         {nil, "email", "invalid_scope"},
		"a scope not given": {nil, "openid offline_access", "invalid_scope"},
	} {
		r := get(e, authorizeURL("app1", "https://app1.test/cb", c.scope, c.q), cookie)
		if got := location(t, r).Query().Get("error"); got != c.err || location(t, r).Query().Get("state") != "st-1" {
			t.Errorf("%s: got %q at %s", name, got, r.Headers["location"])
		}
	}
	// A client limited to openid cannot ask for the email.
	r := get(e, authorizeURL("spa", "http://localhost:5173/cb", "openid email", nil), cookie)
	if location(t, r).Query().Get("error") != "invalid_scope" {
		t.Fatalf("%s", r.Headers["location"])
	}
	// First party apps skip the screen; public clients need no secret.
	r = get(e, authorizeURL("own", "https://own.test/cb", "openid profile email", nil), cookie)
	code := location(t, r).Query().Get("code")
	if code == "" {
		t.Fatalf("first party: %s", r.Headers["location"])
	}
	tok := tokenCall(e, url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {"https://own.test/cb"}, "code_verifier": {verifier}, "client_id": {"own"}}, "", "")
	want(t, tok, 200)
	// A code is for one client.
	r = get(e, authorizeURL("own", "https://own.test/cb", "openid", nil), cookie)
	code = location(t, r).Query().Get("code")
	if r := tokenCall(e, url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {"https://own.test/cb"}, "code_verifier": {verifier}, "client_id": {"app1"}, "client_secret": {appSecret}}, "", ""); r.Status != 400 {
		t.Fatalf("a code used by another client: %d", r.Status)
	}
	// A confidential client cannot skip its secret.
	if r := tokenCall(e, url.Values{"grant_type": {"authorization_code"}, "code": {"x"}, "client_id": {"app1"}}, "", ""); r.Status != 401 {
		t.Fatalf("no secret: %d", r.Status)
	}
}

func TestOIDCConfigAndDefaults(t *testing.T) {
	bad := []OIDCProviderConfig{
		{Enabled: true, LoginPage: "/in", ConsentPage: "/c"}, // no clients
		{Enabled: true, LoginPage: "", ConsentPage: "/c", Clients: []OIDCClient{{ID: "a", RedirectURIs: []string{"https://a.test/cb"}}}},
		{Enabled: true, LoginPage: "/in", ConsentPage: "/c", Clients: []OIDCClient{{ID: "a", RedirectURIs: []string{"http://a.test/cb"}}}},
		{Enabled: true, LoginPage: "/in", ConsentPage: "/c", Clients: []OIDCClient{{ID: "a", RedirectURIs: []string{"https://a.test/cb#x"}}}},
		{Enabled: true, LoginPage: "/in", ConsentPage: "/c", Clients: []OIDCClient{{ID: "a", RedirectURIs: []string{"https://a.test/cb"}, Secret: "short"}}},
		{Enabled: true, LoginPage: "/in", ConsentPage: "/c", Clients: []OIDCClient{{ID: "a", RedirectURIs: []string{"https://a.test/cb"}, Scopes: []string{"admin"}}}},
	}
	for i, c := range bad {
		if _, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, OIDCProvider: c}, newFakeHost()); err == nil {
			t.Errorf("case %d: expected a configuration error", i)
		}
	}
	e, _ := testEngine(t)
	if r := get(e, "/api/auth/.well-known/openid-configuration", ""); r.Status != 404 {
		t.Fatalf("off by default: %d", r.Status)
	}
}
