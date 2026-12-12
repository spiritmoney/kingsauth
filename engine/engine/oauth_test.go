package engine

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// fakeProvider plays an OAuth 2.0 provider. It remembers each code's PKCE
// challenge and redirect URI and checks them at the token endpoint, as a
// real provider would.
type fakeProvider struct {
	codes    map[string]url.Values // code -> authorize query
	profile  map[string]any
	basic    bool
	tokenErr bool
}

func (f *fakeProvider) authorize(t *testing.T, location string) string {
	t.Helper()
	u, _ := url.Parse(location)
	q := u.Query()
	if u.Host != "provider.example" || q.Get("response_type") != "code" || q.Get("code_challenge_method") != "S256" ||
		q.Get("client_id") != "client-1" || q.Get("scope") != "openid email profile" || q.Get("state") == "" {
		t.Fatalf("bad authorization URL: %s", location)
	}
	code := fmt.Sprintf("code-%d", len(f.codes)+1)
	f.codes[code] = q
	return code
}

func (f *fakeProvider) do(r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	switch {
	case r.URL == "https://provider.example/token":
		form, _ := url.ParseQuery(r.Body)
		q, ok := f.codes[form.Get("code")]
		delete(f.codes, form.Get("code")) // codes work once
		if !ok || f.tokenErr {
			return hostapi.HTTPResponse{Status: 400, Body: `{"error":"invalid_grant"}`}, nil
		}
		if pkceChallenge(form.Get("code_verifier")) != q.Get("code_challenge") {
			return hostapi.HTTPResponse{Status: 400, Body: `{"error":"invalid_grant","error_description":"PKCE"}`}, nil
		}
		if form.Get("redirect_uri") != q.Get("redirect_uri") || form.Get("grant_type") != "authorization_code" {
			return hostapi.HTTPResponse{Status: 400, Body: `{"error":"invalid_request"}`}, nil
		}
		if f.basic {
			if r.Headers["Authorization"] != "Basic "+base64.StdEncoding.EncodeToString([]byte("client-1:secret-1")) || form.Get("client_secret") != "" {
				return hostapi.HTTPResponse{Status: 401, Body: `{"error":"invalid_client"}`}, nil
			}
		} else if form.Get("client_secret") != "secret-1" {
			return hostapi.HTTPResponse{Status: 401, Body: `{"error":"invalid_client"}`}, nil
		}
		return hostapi.HTTPResponse{Status: 200, Body: `{"access_token":"at-1","token_type":"Bearer"}`}, nil
	case r.URL == "https://provider.example/userinfo":
		if r.Headers["Authorization"] != "Bearer at-1" {
			return hostapi.HTTPResponse{Status: 401}, nil
		}
		b, _ := json.Marshal(f.profile)
		return hostapi.HTTPResponse{Status: 200, Body: string(b)}, nil
	}
	return hostapi.HTTPResponse{Status: 404}, nil
}

func oauthEngine(t *testing.T, change func(*OAuthProvider)) (*Engine, *fakeHost, *fakeProvider) {
	t.Helper()
	p := OAuthProvider{
		ID: "acme", ClientID: "client-1", ClientSecret: "secret-1",
		AuthorizationURL: "https://provider.example/authorize", TokenURL: "https://provider.example/token",
		UserInfoURL: "https://provider.example/userinfo", Scopes: []string{"openid", "email", "profile"},
	}
	if change != nil {
		change(&p)
	}
	h := newFakeHost()
	fp := &fakeProvider{codes: map[string]url.Values{}, profile: map[string]any{
		"sub": "u-42", "email": "Ada@Example.com", "email_verified": true, "name": "Ada", "picture": "https://img.example/ada.png",
	}, basic: p.TokenAuth == "client_secret_basic"}
	h.http = fp.do
	e, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		EmailPassword: true, Password: PasswordConfig{DisableBreachCheck: true}, OAuthProviders: []OAuthProvider{p}}, h)
	if err != nil {
		t.Fatal(err)
	}
	return e, h, fp
}

func cookieFrom(r Response, name string) string {
	all := append([]string{r.Headers["set-cookie"]}, r.Cookies...)
	for _, c := range all {
		if strings.HasPrefix(c, name+"=") {
			return strings.SplitN(c, ";", 2)[0]
		}
	}
	return ""
}

// signInWith runs the browser's side: start, consent at the provider, return.
func signInWith(t *testing.T, e *Engine, fp *fakeProvider, start string) (Response, string, string) {
	t.Helper()
	r := get(e, start, "")
	if r.Status != 302 {
		t.Fatalf("start: %d %s", r.Status, r.Body)
	}
	stateCookie := cookieFrom(r, oauthStateCookie)
	if stateCookie == "" || !strings.Contains(strings.Join(r.Cookies, ""), "HttpOnly") {
		t.Fatalf("no state cookie: %v", r.Cookies)
	}
	code := fp.authorize(t, r.Headers["location"])
	state := fp.codes[code].Get("state")
	back := get(e, "/api/auth/callback/acme?code="+code+"&state="+url.QueryEscape(state), stateCookie)
	return back, stateCookie, state
}

func TestOAuthSignUpAndSignIn(t *testing.T) {
	e, h, fp := oauthEngine(t, nil)
	r, _, _ := signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme?callbackURL=/home")
	if r.Status != 302 || r.Headers["location"] != "/home" {
		t.Fatalf("callback: %d %v %s", r.Status, r.Headers, r.Body)
	}
	session := cookieFrom(r, "__Host-kingsauth.session")
	if session == "" || !strings.Contains(strings.Join(r.Cookies, ""), oauthStateCookie+"=; ") {
		t.Fatalf("expected a session cookie and a cleared state cookie: %v %v", r.Headers, r.Cookies)
	}
	body := get(e, "/api/auth/session", session).Body
	if !strings.Contains(body, `"email":"ada@example.com"`) || !strings.Contains(body, `"emailVerified":true`) {
		t.Fatalf("session: %s", body)
	}
	if h.data["user"][0]["image"] != "https://img.example/ada.png" {
		t.Fatal("image not kept")
	}
	// The same provider account signs into the same user.
	r, _, _ = signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme")
	if r.Status != 302 || len(h.data["user"]) != 1 || len(h.data["account"]) != 1 {
		t.Fatalf("second sign-in: %d, %d users", r.Status, len(h.data["user"]))
	}
	// Provider tokens are not stored.
	for _, a := range h.data["account"] {
		for k, v := range a {
			if s, ok := v.(string); ok && s == "at-1" {
				t.Fatalf("access token stored in account.%s", k)
			}
		}
	}
}

func TestOAuthStateMustMatchTheBrowser(t *testing.T) {
	e, _, fp := oauthEngine(t, nil)
	r := get(e, "/api/auth/sign-in/oauth/acme", "")
	code := fp.authorize(t, r.Headers["location"])
	state := fp.codes[code].Get("state")

	// An attacker sends the victim their own callback link: no cookie.
	if r := get(e, "/api/auth/callback/acme?code="+code+"&state="+url.QueryEscape(state), ""); r.Status != 400 || !strings.Contains(r.Body, "state_mismatch") {
		t.Fatalf("no cookie: %d %s", r.Status, r.Body)
	}
	// A cookie from another sign-in does not match either.
	if r := get(e, "/api/auth/callback/acme?code="+code+"&state="+url.QueryEscape(state), oauthStateCookie+"=other"); r.Status != 400 {
		t.Fatalf("wrong cookie: %d", r.Status)
	}
}

func TestOAuthStateWorksOnceAndExpires(t *testing.T) {
	e, h, fp := oauthEngine(t, nil)
	r, stateCookie, state := signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme")
	if r.Status != 302 {
		t.Fatal(r.Body)
	}
	if r := get(e, "/api/auth/callback/acme?code=x&state="+url.QueryEscape(state), stateCookie); r.Status != 400 {
		t.Fatalf("state reused: %d", r.Status)
	}

	start := get(e, "/api/auth/sign-in/oauth/acme", "")
	code := fp.authorize(t, start.Headers["location"])
	h.now = h.now.Add(oauthStateTTL + time.Second)
	if r := get(e, "/api/auth/callback/acme?code="+code+"&state="+url.QueryEscape(fp.codes[code].Get("state")), cookieFrom(start, oauthStateCookie)); r.Status != 400 {
		t.Fatalf("expired state accepted: %d", r.Status)
	}
}

func TestOAuthNeverLinksByEmailAlone(t *testing.T) {
	e, h, fp := oauthEngine(t, nil)
	post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	r, _, _ := signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme?callbackURL=/home&errorCallbackURL=/login")
	if r.Status != 302 || r.Headers["location"] != "/login?error=account_exists" || cookieFrom(r, "__Host-kingsauth.session") != "" {
		t.Fatalf("linked by email: %d %v", r.Status, r.Headers)
	}
	if len(h.data["account"]) != 1 {
		t.Fatal("an OAuth account was added to the existing user")
	}
}

func TestOAuthErrors(t *testing.T) {
	cases := map[string]struct {
		change func(*fakeProvider)
		query  func(code, state string) string
		want   string
	}{
		"person said no": {nil, func(_, s string) string { return "error=access_denied&state=" + url.QueryEscape(s) }, "error=access_denied"},
		"token refused":  {func(f *fakeProvider) { f.tokenErr = true }, nil, "error=oauth_token_failed"},
		"no email":       {func(f *fakeProvider) { delete(f.profile, "email") }, nil, "error=email_missing"},
		"no id":          {func(f *fakeProvider) { delete(f.profile, "sub") }, nil, "error=oauth_profile_failed"},
		"odd error code": {nil, func(_, s string) string { return "error=%3Cscript%3E&state=" + url.QueryEscape(s) }, "error=oauth_error"},
	}
	for name, c := range cases {
		e, _, fp := oauthEngine(t, nil)
		if c.change != nil {
			c.change(fp)
		}
		start := get(e, "/api/auth/sign-in/oauth/acme?errorCallbackURL=/login", "")
		code := fp.authorize(t, start.Headers["location"])
		state := fp.codes[code].Get("state")
		q := "code=" + code + "&state=" + url.QueryEscape(state)
		if c.query != nil {
			q = c.query(code, state)
		}
		r := get(e, "/api/auth/callback/acme?"+q, cookieFrom(start, oauthStateCookie))
		if r.Status != 302 || !strings.HasPrefix(r.Headers["location"], "/login?") || !strings.Contains(r.Headers["location"], c.want) {
			t.Errorf("%s: %d %v", name, r.Status, r.Headers)
		}
	}
}

func TestOAuthBasicAuthAndNestedProfile(t *testing.T) {
	e, _, fp := oauthEngine(t, func(p *OAuthProvider) {
		p.TokenAuth = "client_secret_basic"
		p.Profile = ProfileFields{ID: "data.id", Email: "data.contact.email", Name: "data.display_name"}
	})
	fp.profile = map[string]any{"data": map[string]any{"id": 9007199254740993, "display_name": "Grace", "contact": map[string]any{"email": "grace@example.com"}}}
	r, _, _ := signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme")
	if r.Status != 302 {
		t.Fatalf("%d %v %s", r.Status, r.Headers, r.Body)
	}
	s := get(e, "/api/auth/session", cookieFrom(r, "__Host-kingsauth.session")).Body
	if !strings.Contains(s, "grace@example.com") || !strings.Contains(s, `"emailVerified":false`) {
		t.Fatalf("session: %s", s)
	}
}

func TestOAuthLargeNumericIDsStayExact(t *testing.T) {
	e, h, fp := oauthEngine(t, func(p *OAuthProvider) { p.Profile.ID = "id" })
	fp.profile = map[string]any{"id": json.Number("9007199254740993"), "email": "big@example.com"}
	if r, _, _ := signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme"); r.Status != 302 || len(h.data["account"]) != 1 {
		t.Fatalf("sign-in failed: %d %v", r.Status, r.Headers)
	}
	if got := h.data["account"][0]["providerAccountId"]; got != "9007199254740993" {
		t.Fatalf("id changed: %v", got)
	}
}

func TestOAuthConfigIsChecked(t *testing.T) {
	bad := []OAuthProvider{
		{ID: "Bad Id", ClientID: "c", AuthorizationURL: "https://a", TokenURL: "https://a", UserInfoURL: "https://a"},
		{ID: "x", AuthorizationURL: "https://a", TokenURL: "https://a", UserInfoURL: "https://a"},
		{ID: "x", ClientID: "c", AuthorizationURL: "http://a.example", TokenURL: "https://a", UserInfoURL: "https://a"},
		{ID: "x", ClientID: "c", AuthorizationURL: "https://a", TokenURL: "https://a", UserInfoURL: "https://a", TokenAuth: "private_key_jwt"},
	}
	for i, p := range bad {
		_, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, OAuthProviders: []OAuthProvider{p}}, newFakeHost())
		if err == nil {
			t.Errorf("case %d accepted", i)
		}
	}
	if r := get(mustEngine(t), "/api/auth/sign-in/oauth/unknown", ""); r.Status != 404 {
		t.Fatalf("unknown provider: %d", r.Status)
	}
}

func mustEngine(t *testing.T) *Engine {
	e, _ := testEngine(t)
	return e
}
