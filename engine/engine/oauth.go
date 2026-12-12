package engine

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// OAuthProvider is any OAuth 2.0 provider, described by its endpoints.
// KingsAuth always uses the authorization code flow with PKCE (S256) and
// a state value bound to the browser by a cookie.
type OAuthProvider struct {
	// ID names the provider in routes: /sign-in/oauth/{id}, /callback/{id}.
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	ClientID         string   `json:"clientId"`
	ClientSecret     string   `json:"clientSecret"`
	AuthorizationURL string   `json:"authorizationURL"`
	TokenURL         string   `json:"tokenURL"`
	UserInfoURL      string   `json:"userInfoURL"`
	Scopes           []string `json:"scopes"`
	// TokenAuth is how the client authenticates at the token endpoint:
	// "client_secret_post" (default) or "client_secret_basic".
	TokenAuth string `json:"tokenAuth"`
	// AuthorizationParams are added to the authorization URL as they are.
	AuthorizationParams map[string]string `json:"authorizationParams"`
	// Profile names the user-info fields to read. Dotted paths reach into
	// nested objects ("data.user.id").
	Profile ProfileFields `json:"profile"`
}

type ProfileFields struct {
	ID            string `json:"id"`
	Email         string `json:"email"`
	EmailVerified string `json:"emailVerified"`
	Name          string `json:"name"`
	Image         string `json:"image"`
}

const (
	oauthStateTTL    = 10 * time.Minute
	oauthStateCookie = "kingsauth.oauth_state"
)

// validProviderID: lowercase letters, digits and dashes, starting with a
// letter or digit, at most 32 characters.
func validProviderID(id string) bool {
	if id == "" || len(id) > 32 || id[0] == '-' {
		return false
	}
	for _, c := range id {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
			return false
		}
	}
	return true
}

// plainErrorCode: an OAuth error code we pass on as is, such as
// access_denied. Anything else becomes oauth_error.
func plainErrorCode(code string) bool {
	if code == "" || len(code) > 64 {
		return false
	}
	for _, c := range code {
		if !(c >= 'a' && c <= 'z' || c == '_') {
			return false
		}
	}
	return true
}

func checkProviders(ps []OAuthProvider) error {
	seen := map[string]bool{}
	for i := range ps {
		p := &ps[i]
		field := fmt.Sprintf("oauthProviders[%d]", i)
		if !validProviderID(p.ID) {
			return &ConfigError{field + ".id", "Use lowercase letters, digits and dashes, such as \"kingschat\"."}
		}
		if seen[p.ID] {
			return &ConfigError{field + ".id", "Each provider needs its own id."}
		}
		seen[p.ID] = true
		if p.ClientID == "" {
			return &ConfigError{field + ".clientId", "Copy the client ID from the provider's developer settings."}
		}
		for name, raw := range map[string]string{"authorizationURL": p.AuthorizationURL, "tokenURL": p.TokenURL, "userInfoURL": p.UserInfoURL} {
			u, err := url.Parse(raw)
			local := err == nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
			if err != nil || u.Host == "" || (u.Scheme != "https" && !(u.Scheme == "http" && local)) {
				return &ConfigError{field + "." + name, "Use the provider's full https:// address."}
			}
		}
		switch p.TokenAuth {
		case "":
			p.TokenAuth = "client_secret_post"
		case "client_secret_post", "client_secret_basic":
		default:
			return &ConfigError{field + ".tokenAuth", `Use "client_secret_post" or "client_secret_basic".`}
		}
		if p.Name == "" {
			p.Name = p.ID
		}
		def := func(v *string, d string) {
			if *v == "" {
				*v = d
			}
		}
		def(&p.Profile.ID, "sub")
		def(&p.Profile.Email, "email")
		def(&p.Profile.EmailVerified, "email_verified")
		def(&p.Profile.Name, "name")
		def(&p.Profile.Image, "picture")
	}
	return nil
}

func (e *Engine) provider(id string) *OAuthProvider {
	for i := range e.cfg.OAuthProviders {
		if e.cfg.OAuthProviders[i].ID == id {
			return &e.cfg.OAuthProviders[i]
		}
	}
	return nil
}

func (e *Engine) redirectURI(p *OAuthProvider) string {
	return strings.TrimSuffix(e.cfg.BaseURL, "/") + e.cfg.BasePath + "/callback/" + p.ID
}

// pkceVerifier is derived from the state with the app secret, so nothing
// secret has to be stored between the two legs of the flow.
func (e *Engine) pkceVerifier(state string) string {
	return e.keyedHash("oauth-pkce", state) // 64 hex characters, within RFC 7636's 43 to 128
}

func pkceChallenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func (e *Engine) stateCookie(value string, maxAge int) string {
	parts := []string{oauthStateCookie + "=" + value, "Path=" + e.cfg.BasePath + "/callback", "HttpOnly", "SameSite=Lax", "Max-Age=" + strconv.Itoa(max(maxAge, 0))}
	if e.secure {
		parts = append(parts, "Secure")
	}
	return strings.Join(parts, "; ")
}

// GET /sign-in/oauth/{id}: sends the browser to the provider.
func (e *Engine) startOAuth(ctx context.Context, req Request, p *OAuthProvider, q url.Values) Response {
	return e.startOAuthFor(ctx, req, p, q, nil)
}

// startOAuthFor starts a provider round trip; extra is kept with the state
// (connecting an account to a signed-in user uses it).
func (e *Engine) startOAuthFor(ctx context.Context, req Request, p *OAuthProvider, q url.Values, extra map[string]string) Response {
	callback, ok1 := e.safeRedirect(q.Get("callbackURL"), "/")
	errorCallback, ok2 := e.safeRedirect(q.Get("errorCallbackURL"), callback)
	if !ok1 || !ok2 {
		return errorResponse(400, "invalid_callback_url", "callbackURL must be a path on this site or a URL on a trusted origin.")
	}
	if r := e.limit(ctx, req, "oauth", ""); r != nil {
		return *r
	}
	state, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	data := map[string]string{"provider": p.ID, "callbackURL": callback, "errorCallbackURL": errorCallback}
	for k, v := range extra {
		data[k] = v
	}
	if err := e.storeVerification(ctx, "oauth-state:"+e.keyedHash("oauth-state-id", state), e.keyedHash("oauth-state", state), oauthStateTTL, data); err != nil {
		return e.storeError(err)
	}
	u, _ := url.Parse(p.AuthorizationURL)
	qs := u.Query()
	for k, v := range p.AuthorizationParams {
		qs.Set(k, v)
	}
	qs.Set("response_type", "code")
	qs.Set("client_id", p.ClientID)
	qs.Set("redirect_uri", e.redirectURI(p))
	qs.Set("state", state)
	qs.Set("code_challenge", pkceChallenge(e.pkceVerifier(state)))
	qs.Set("code_challenge_method", "S256")
	if len(p.Scopes) > 0 {
		qs.Set("scope", strings.Join(p.Scopes, " "))
	}
	u.RawQuery = qs.Encode()
	r := redirect(u.String())
	r.Cookies = []string{e.stateCookie(state, int(oauthStateTTL.Seconds()))}
	return r
}

// GET /callback/{id}: the provider sends the browser back here.
func (e *Engine) finishOAuth(ctx context.Context, req Request, p *OAuthProvider, q url.Values) Response {
	clear := e.stateCookie("", -1)
	state := q.Get("state")
	cookie := cookieValue(header(req, "cookie"), oauthStateCookie)
	// The state must come back in the URL and match the cookie this browser
	// got when it left; otherwise someone else started this sign-in.
	if state == "" || cookie == "" || !hashEqual(state, cookie) {
		r := errorResponse(400, "state_mismatch", "This sign-in did not start in this browser. Start again.")
		r.Cookies = []string{clear}
		return r
	}
	data, err := e.redeemToken(ctx, "oauth-state", state)
	if err != nil {
		return e.storeError(err)
	}
	if data == nil || data["provider"] != p.ID {
		r := errorResponse(400, "state_mismatch", "This sign-in has expired or was already used. Start again.")
		r.Cookies = []string{clear}
		return r
	}
	fail := func(code string) Response {
		r := redirect(withQuery(data["errorCallbackURL"], "error", code))
		r.Cookies = []string{clear}
		return r
	}
	if q.Get("error") != "" {
		// access_denied and friends: the person said no, or the provider failed.
		code := q.Get("error")
		if !plainErrorCode(code) {
			code = "oauth_error"
		}
		return fail(code)
	}
	if q.Get("code") == "" {
		return fail("oauth_error")
	}

	token, err := e.exchangeCode(ctx, p, q.Get("code"), e.pkceVerifier(state))
	if err != nil {
		e.host.Log("warn", "oauth token exchange failed", map[string]any{"provider": p.ID, "error": err.Error()})
		return fail("oauth_token_failed")
	}
	profile, err := e.fetchProfile(ctx, p, token)
	if err != nil {
		e.host.Log("warn", "oauth profile request failed", map[string]any{"provider": p.ID, "error": err.Error()})
		return fail("oauth_profile_failed")
	}

	if data["linkUserId"] != "" {
		resp := e.finishLink(ctx, req, p, profile, data, fail)
		resp.Cookies = append(resp.Cookies, clear)
		return resp
	}

	store := e.host.Store()
	account, err := store.FindOne(ctx, "account", hostapi.Where{"providerId": p.ID, "providerAccountId": profile.id})
	if err != nil {
		return e.storeError(err)
	}
	var user hostapi.Row
	if account != nil {
		if user, err = store.FindOne(ctx, "user", hostapi.Where{"id": rowString(account, "userId")}); err != nil {
			return e.storeError(err)
		}
	}
	if user == nil {
		email, ok := normalizeEmail(profile.email)
		if !ok {
			return fail("email_missing")
		}
		existing, err := e.findUserByEmail(ctx, email)
		if err != nil {
			return e.storeError(err)
		}
		if existing != nil {
			// Never join a provider account to an existing user on email
			// alone: the owner must sign in first and connect it.
			return fail("account_exists")
		}
		if user, err = e.createUser(ctx, email, profile.name, profile.emailVerified); err != nil {
			return e.storeError(err)
		}
		if profile.image != "" {
			_, _ = store.Update(ctx, "user", hostapi.Where{"id": rowString(user, "id")}, hostapi.Row{"image": profile.image})
		}
		now := e.host.Now()
		id, _ := e.newID()
		if _, err := store.Create(ctx, "account", hostapi.Row{
			"id": id, "userId": rowString(user, "id"), "providerId": p.ID, "providerAccountId": profile.id,
			"createdAt": millis(now), "updatedAt": millis(now),
		}); err != nil {
			return e.storeError(err)
		}
		e.audit(ctx, rowString(user, "id"), "user.created", map[string]any{"method": "oauth:" + p.ID})
	}
	if e.banned(user) {
		e.audit(ctx, rowString(user, "id"), "sign_in.banned", map[string]any{"method": "oauth:" + p.ID, "ip": clientIP(req)})
		return fail("user_banned")
	}
	resp := e.signIn(ctx, req, user, "oauth:"+p.ID, data["callbackURL"])
	resp.Cookies = append(resp.Cookies, clear)
	return resp
}

func (e *Engine) exchangeCode(ctx context.Context, p *OAuthProvider, code, verifier string) (string, error) {
	client := e.host.HTTP()
	if client == nil {
		return "", fmt.Errorf("the host has no HTTP client")
	}
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"redirect_uri":  {e.redirectURI(p)},
		"client_id":     {p.ClientID},
		"code_verifier": {verifier},
	}
	headers := map[string]string{"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"}
	if p.TokenAuth == "client_secret_basic" {
		creds := url.QueryEscape(p.ClientID) + ":" + url.QueryEscape(p.ClientSecret)
		headers["Authorization"] = "Basic " + base64.StdEncoding.EncodeToString([]byte(creds))
	} else if p.ClientSecret != "" {
		form.Set("client_secret", p.ClientSecret)
	}
	resp, err := client.Do(ctx, hostapi.HTTPRequest{Method: "POST", URL: p.TokenURL, Headers: headers, Body: form.Encode()})
	if err != nil {
		return "", err
	}
	if resp.Status != 200 {
		return "", fmt.Errorf("token endpoint answered %d", resp.Status)
	}
	var body struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
	}
	if json.Unmarshal([]byte(resp.Body), &body) != nil {
		// Some providers answer with a form-encoded body.
		v, _ := url.ParseQuery(resp.Body)
		body.AccessToken, body.Error = v.Get("access_token"), v.Get("error")
	}
	if body.AccessToken == "" {
		return "", fmt.Errorf("no access token (error %q)", body.Error)
	}
	return body.AccessToken, nil
}

type oauthProfile struct {
	id, email, name, image string
	emailVerified          bool
}

func (e *Engine) fetchProfile(ctx context.Context, p *OAuthProvider, token string) (oauthProfile, error) {
	resp, err := e.host.HTTP().Do(ctx, hostapi.HTTPRequest{
		Method: "GET", URL: p.UserInfoURL,
		Headers: map[string]string{"Authorization": "Bearer " + token, "Accept": "application/json"},
	})
	if err != nil {
		return oauthProfile{}, err
	}
	if resp.Status != 200 {
		return oauthProfile{}, fmt.Errorf("user info answered %d", resp.Status)
	}
	// UseNumber keeps large numeric ids exact.
	dec := json.NewDecoder(strings.NewReader(resp.Body))
	dec.UseNumber()
	var raw map[string]any
	if err := dec.Decode(&raw); err != nil {
		return oauthProfile{}, fmt.Errorf("user info is not JSON")
	}
	out := oauthProfile{
		id:    pickString(raw, p.Profile.ID),
		email: pickString(raw, p.Profile.Email),
		name:  pickString(raw, p.Profile.Name),
		image: pickString(raw, p.Profile.Image),
	}
	switch v := pick(raw, p.Profile.EmailVerified).(type) {
	case bool:
		out.emailVerified = v
	case string:
		out.emailVerified = v == "true"
	}
	if out.id == "" {
		return oauthProfile{}, fmt.Errorf("user info has no %q field", p.Profile.ID)
	}
	if len(out.name) > 200 {
		out.name = out.name[:200]
	}
	if len(out.image) > 2048 || !(strings.HasPrefix(out.image, "https://") || strings.HasPrefix(out.image, "http://")) {
		out.image = ""
	}
	return out, nil
}

func pick(m map[string]any, path string) any {
	var cur any = m
	for _, part := range strings.Split(path, ".") {
		obj, ok := cur.(map[string]any)
		if !ok {
			return nil
		}
		cur = obj[part]
	}
	return cur
}

func pickString(m map[string]any, path string) string {
	switch v := pick(m, path).(type) {
	case string:
		return v
	case json.Number:
		return v.String()
	}
	return ""
}
