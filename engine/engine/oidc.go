//go:build enterprise

package engine

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// KingsAuth as the sign-in provider (OpenID Connect, authorization code
// with PKCE) for the developer's own apps. One signed-in session at
// KingsAuth signs the person in to all of them. The ID token is signed with
// ES256 by a key the host derives from the app secret. There are no refresh
// tokens and no scopes beyond openid, profile and email, so the most an app
// can ever learn is the person's id, name and email.

const (
	oidcCodeTTL       = 60
	oidcTokenTTL      = 3600
	oidcRequestTTL    = 15 * time.Minute
	oidcTokenPrefix   = "kat_"
	maxOIDCClients    = 100
	maxOIDCParamBytes = 2048
)

var oidcScopeText = map[string]string{
	"openid":  "Know who you are, with a number that is the same each time you sign in",
	"profile": "Your name",
	"email":   "Your email address",
}

func (e *Engine) checkOIDCConfig() error {
	c := &e.cfg.OIDCProvider
	if !c.Enabled {
		return nil
	}
	if len(c.Clients) == 0 || len(c.Clients) > maxOIDCClients {
		return &ConfigError{"oidcProvider.clients", "List the apps that may sign people in here (at most 100)."}
	}
	for _, p := range []struct{ name, v string }{{"oidcProvider.loginPage", c.LoginPage}, {"oidcProvider.consentPage", c.ConsentPage}} {
		v, ok := e.safeRedirect(p.v, "")
		if !ok || v == "" {
			return &ConfigError{p.name, "Use a path on your site, such as /sign-in."}
		}
		if p.name == "oidcProvider.loginPage" {
			c.LoginPage = v
		} else {
			c.ConsentPage = v
		}
	}
	if c.KeyID == "" {
		c.KeyID = "1"
	}
	if c.CodeSeconds <= 0 {
		c.CodeSeconds = oidcCodeTTL
	}
	if c.TokenSeconds <= 0 {
		c.TokenSeconds = oidcTokenTTL
	}
	if c.CodeSeconds > 600 || c.TokenSeconds > 24*3600 {
		return &ConfigError{"oidcProvider.tokenSeconds", "Codes live at most 10 minutes and tokens at most a day."}
	}
	if _, ok := e.host.Signatures().(hostapi.Signer); !ok {
		return &ConfigError{"oidcProvider", "This host cannot sign tokens (hostapi.Signer)."}
	}
	seen := map[string]bool{}
	for i := range c.Clients {
		cl := &c.Clients[i]
		at := fmt.Sprintf("oidcProvider.clients[%d]", i)
		if !validProviderID(cl.ID) || seen[cl.ID] {
			return &ConfigError{at + ".id", "Give each client a unique id of lowercase letters, digits and dashes."}
		}
		seen[cl.ID] = true
		if cl.Name == "" {
			cl.Name = cl.ID
		}
		if len(cl.RedirectURIs) == 0 {
			return &ConfigError{at + ".redirectUris", "List the exact addresses this app may be sent back to."}
		}
		for _, r := range cl.RedirectURIs {
			u, err := url.Parse(r)
			local := u != nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
			if err != nil || u.Host == "" || u.Fragment != "" || (u.Scheme != "https" && !(u.Scheme == "http" && local)) {
				return &ConfigError{at + ".redirectUris", "Use https addresses without a #fragment (http only for localhost)."}
			}
		}
		if len(cl.Scopes) == 0 {
			cl.Scopes = []string{"openid", "profile", "email"}
		}
		for _, s := range cl.Scopes {
			if oidcScopeText[s] == "" {
				return &ConfigError{at + ".scopes", "The scopes are openid, profile and email."}
			}
		}
		if cl.Secret != "" && len(cl.Secret) < 32 {
			return &ConfigError{at + ".secret", "Use a secret of at least 32 random characters, or none for an app that cannot keep one."}
		}
	}
	return nil
}

func (e *Engine) oidcClient(id string) *OIDCClient {
	for i := range e.cfg.OIDCProvider.Clients {
		if e.cfg.OIDCProvider.Clients[i].ID == id {
			return &e.cfg.OIDCProvider.Clients[i]
		}
	}
	return nil
}

func (e *Engine) oidcRoute(ctx context.Context, req Request, method, route string, q url.Values) (Response, bool) {
	if !e.cfg.OIDCProvider.Enabled {
		return Response{}, false
	}
	switch {
	case method == "GET" && route == "/.well-known/openid-configuration":
		return e.oidcDiscovery(), true
	case method == "GET" && route == "/oidc/jwks":
		return e.oidcJWKS(ctx), true
	case method == "GET" && route == "/oidc/authorize":
		return e.oidcAuthorize(ctx, req, q), true
	case method == "GET" && route == "/oidc/consent":
		return e.oidcConsentInfo(ctx, req, q), true
	case method == "POST" && route == "/oidc/consent":
		return e.oidcConsent(ctx, req), true
	case method == "POST" && route == "/oidc/token":
		return e.oidcToken(ctx, req), true
	case (method == "GET" || method == "POST") && route == "/oidc/userinfo":
		return e.oidcUserinfo(ctx, req), true
	case method == "GET" && route == "/oidc/grants":
		return e.oidcGrants(ctx, req), true
	case method == "POST" && route == "/oidc/grants/revoke":
		return e.oidcRevoke(ctx, req), true
	}
	return Response{}, false
}

func noStore(r Response) Response {
	r.Headers["cache-control"] = "no-store"
	r.Headers["pragma"] = "no-cache"
	return r
}

func oidcTokenError(status int, code, desc string) Response {
	r := jsonResponse(status, map[string]any{"error": code, "error_description": desc})
	if status == 401 {
		r.Headers["www-authenticate"] = `Basic realm="kingsauth"`
	}
	return noStore(r)
}

// ----- Discovery and keys -----

func (e *Engine) oidcDiscovery() Response {
	iss := e.samlBase()
	var scopes []string
	for _, s := range []string{"openid", "profile", "email"} {
		scopes = append(scopes, s)
	}
	r := jsonResponse(200, map[string]any{
		"issuer": iss, "authorization_endpoint": iss + "/oidc/authorize", "token_endpoint": iss + "/oidc/token",
		"userinfo_endpoint": iss + "/oidc/userinfo", "jwks_uri": iss + "/oidc/jwks",
		"response_types_supported": []string{"code"}, "grant_types_supported": []string{"authorization_code"},
		"subject_types_supported": []string{"public"}, "id_token_signing_alg_values_supported": []string{"ES256"},
		"scopes_supported": scopes, "claims_supported": []string{"sub", "iss", "aud", "exp", "iat", "auth_time", "nonce", "name", "email", "email_verified"},
		"token_endpoint_auth_methods_supported": []string{"client_secret_basic", "client_secret_post", "none"},
		"code_challenge_methods_supported":      []string{"S256"},
	})
	r.Headers["cache-control"] = "public, max-age=300"
	return r
}

func (e *Engine) oidcJWKS(ctx context.Context) Response {
	c := e.cfg.OIDCProvider
	signer := e.host.Signatures().(hostapi.Signer)
	keys := []map[string]any{}
	for _, kid := range append([]string{c.KeyID}, c.PreviousKeyIDs...) {
		pt, err := signer.PublicKeyES256(ctx, kid)
		if err != nil || len(pt) != 65 {
			e.host.Log("error", "the signing key could not be read", map[string]any{"kid": kid})
			return errorResponse(500, "internal_error", "Something went wrong. Try again.")
		}
		keys = append(keys, map[string]any{"kty": "EC", "crv": "P-256", "alg": "ES256", "use": "sig", "kid": kid,
			"x": base64.RawURLEncoding.EncodeToString(pt[1:33]), "y": base64.RawURLEncoding.EncodeToString(pt[33:])})
	}
	r := jsonResponse(200, map[string]any{"keys": keys})
	r.Headers["cache-control"] = "public, max-age=300"
	return r
}

func (e *Engine) signJWT(ctx context.Context, claims map[string]any) (string, error) {
	kid := e.cfg.OIDCProvider.KeyID
	h, _ := json.Marshal(map[string]string{"alg": "ES256", "kid": kid, "typ": "JWT"})
	p, _ := json.Marshal(claims)
	enc := base64.RawURLEncoding
	input := enc.EncodeToString(h) + "." + enc.EncodeToString(p)
	sig, err := e.host.Signatures().(hostapi.Signer).SignES256(ctx, kid, []byte(input))
	if err != nil || len(sig) != 64 {
		return "", fmt.Errorf("signing failed: %v", err)
	}
	return input + "." + enc.EncodeToString(sig), nil
}

// ----- Authorization -----

// authFail answers an error that cannot go back to the app (its address is
// not trusted yet), so it is shown to the person's browser as it is.
func authFail(code, desc string) Response {
	return errorResponse(400, code, desc)
}

func backToApp(redirectURI, state string, extra map[string]string) Response {
	u, _ := url.Parse(redirectURI)
	q := u.Query()
	for k, v := range extra {
		q.Set(k, v)
	}
	if state != "" {
		q.Set("state", state)
	}
	u.RawQuery = q.Encode()
	r := redirect(u.String())
	r.Headers["cache-control"] = "no-store"
	return r
}

func hasScope(scope, s string) bool {
	for _, f := range strings.Fields(scope) {
		if f == s {
			return true
		}
	}
	return false
}

// GET /oidc/authorize
func (e *Engine) oidcAuthorize(ctx context.Context, req Request, q url.Values) Response {
	for _, v := range q {
		for _, s := range v {
			if len(s) > maxOIDCParamBytes {
				return authFail("invalid_request", "A value in the request is too long.")
			}
		}
	}
	client := e.oidcClient(q.Get("client_id"))
	if client == nil {
		return authFail("invalid_client", "This app is not known here.")
	}
	redirectURI := q.Get("redirect_uri")
	okURI := false
	for _, r := range client.RedirectURIs {
		if r == redirectURI {
			okURI = true
		}
	}
	if !okURI {
		return authFail("invalid_request", "This address is not one the app registered.")
	}
	if r := e.limit(ctx, req, "oauth", ""); r != nil {
		return *r
	}
	state := q.Get("state")
	fail := func(code, desc string) Response {
		return backToApp(redirectURI, state, map[string]string{"error": code, "error_description": desc, "iss": e.samlBase()})
	}
	if q.Get("response_type") != "code" {
		return fail("unsupported_response_type", "Only response_type=code is supported.")
	}
	scope := q.Get("scope")
	if !hasScope(scope, "openid") {
		return fail("invalid_scope", "The scope must include openid.")
	}
	allowed := map[string]bool{}
	for _, s := range client.Scopes {
		allowed[s] = true
	}
	for _, s := range strings.Fields(scope) {
		if !allowed[s] {
			return fail("invalid_scope", "The scope "+s+" is not allowed for this app.")
		}
	}
	if q.Get("code_challenge") == "" || q.Get("code_challenge_method") != "S256" || len(q.Get("code_challenge")) != 43 {
		return fail("invalid_request", "PKCE is required: send code_challenge with code_challenge_method=S256.")
	}
	prompt := q.Get("prompt")
	session, user, resp := e.currentSession(ctx, req)
	if resp != nil {
		return *resp
	}
	data := map[string]string{
		"clientId": client.ID, "redirectUri": redirectURI, "scope": normalizeScope(scope), "state": state,
		"nonce": q.Get("nonce"), "challenge": q.Get("code_challenge"), "prompt": prompt,
	}
	if session == nil {
		if prompt == "none" {
			return fail("login_required", "The person is not signed in.")
		}
		here := e.samlBase() + "/oidc/authorize?" + q.Encode()
		return noStore(redirect(withQuery(e.cfg.OIDCProvider.LoginPage, "returnTo", here)))
	}
	need, err := e.needsConsent(ctx, client, rowString(user, "id"), data["scope"], prompt)
	if err != nil {
		return e.storeError(err)
	}
	if need {
		if prompt == "none" {
			return fail("consent_required", "The person has not allowed this app yet.")
		}
		token, err := e.issueToken(ctx, "oidc-request", "oidc-request:"+e.keyedHash("oidc-request-id", q.Get("code_challenge")+state+client.ID+rowString(session, "id")), oidcRequestTTL, data)
		if err != nil {
			return e.storeError(err)
		}
		return noStore(redirect(withQuery(e.cfg.OIDCProvider.ConsentPage, "request", token)))
	}
	return e.oidcIssueCode(ctx, session, user, data)
}

func normalizeScope(s string) string {
	seen := map[string]bool{}
	var out []string
	for _, f := range strings.Fields(s) {
		if !seen[f] {
			seen[f] = true
			out = append(out, f)
		}
	}
	return strings.Join(out, " ")
}

func (e *Engine) needsConsent(ctx context.Context, c *OIDCClient, userID, scope, prompt string) (bool, error) {
	if c.FirstParty && prompt != "consent" {
		return false, nil
	}
	if prompt == "consent" {
		return true, nil
	}
	row, err := e.host.Store().FindOne(ctx, "oidc_consent", hostapi.Where{"userId": userID, "clientId": c.ID})
	if err != nil || row == nil {
		return true, err
	}
	for _, s := range strings.Fields(scope) {
		if !hasScope(rowString(row, "scope"), s) {
			return true, nil
		}
	}
	return false, nil
}

func (e *Engine) oidcIssueCode(ctx context.Context, session, user hostapi.Row, data map[string]string) Response {
	d := map[string]string{}
	for k, v := range data {
		d[k] = v
	}
	d["userId"] = rowString(user, "id")
	d["authTime"] = fmt.Sprint(int64(rowTime(session, "createdAt").Unix()))
	ttl := time.Duration(e.cfg.OIDCProvider.CodeSeconds) * time.Second
	code, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	if err := e.storeVerification(ctx, "oidc-code:"+e.keyedHash("oidc-code-id", code), e.keyedHash("oidc-code", code), ttl, d); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, rowString(user, "id"), "oidc.code.issued", map[string]any{"clientId": data["clientId"]})
	return backToApp(data["redirectUri"], data["state"], map[string]string{"code": code, "iss": e.samlBase()})
}

// ----- Consent: data for the developer's screen -----

func (e *Engine) peekRequest(ctx context.Context, token string) (map[string]string, error) {
	if token == "" || len(token) > 128 {
		return nil, nil
	}
	row, err := e.host.Store().FindOne(ctx, "verification", hostapi.Where{"value": e.keyedHash("oidc-request", token)})
	if err != nil || row == nil || !strings.HasPrefix(rowString(row, "identifier"), "oidc-request:") || e.host.Now().After(rowTime(row, "expiresAt")) {
		return nil, err
	}
	return rowData(row), nil
}

// GET /oidc/consent?request=... what to show.
func (e *Engine) oidcConsentInfo(ctx context.Context, req Request, q url.Values) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	data, err := e.peekRequest(ctx, q.Get("request"))
	if err != nil {
		return e.storeError(err)
	}
	client := (*OIDCClient)(nil)
	if data != nil {
		client = e.oidcClient(data["clientId"])
	}
	if client == nil {
		return errorResponse(404, "request_not_found", "This request has expired or was already answered. Start again from the app.")
	}
	var scopes []map[string]string
	for _, s := range strings.Fields(data["scope"]) {
		scopes = append(scopes, map[string]string{"name": s, "description": oidcScopeText[s]})
	}
	u, _ := url.Parse(data["redirectUri"])
	return noStore(jsonResponse(200, map[string]any{
		"client": map[string]any{"id": client.ID, "name": client.Name, "redirectHost": u.Host},
		"scopes": scopes,
		"user":   map[string]any{"id": user["id"], "email": user["email"], "name": user["name"]},
	}))
}

// POST /oidc/consent {request, approve}
func (e *Engine) oidcConsent(ctx context.Context, req Request) Response {
	var body struct {
		Request string `json:"request"`
		Approve bool   `json:"approve"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with request and approve.")
	}
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	data, err := e.redeemToken(ctx, "oidc-request", body.Request)
	if err != nil {
		return e.storeError(err)
	}
	client := (*OIDCClient)(nil)
	if data != nil {
		client = e.oidcClient(data["clientId"])
	}
	if client == nil {
		return errorResponse(404, "request_not_found", "This request has expired or was already answered. Start again from the app.")
	}
	uid := rowString(user, "id")
	if !body.Approve {
		e.audit(ctx, uid, "oidc.consent.denied", map[string]any{"clientId": client.ID})
		back := backToApp(data["redirectUri"], data["state"], map[string]string{"error": "access_denied", "iss": e.samlBase()})
		return jsonResponse(200, map[string]any{"redirectTo": back.Headers["location"]})
	}
	store := e.host.Store()
	now := millis(e.host.Now())
	row, err := store.FindOne(ctx, "oidc_consent", hostapi.Where{"userId": uid, "clientId": client.ID})
	if err != nil {
		return e.storeError(err)
	}
	scope := data["scope"]
	if row != nil {
		scope = normalizeScope(rowString(row, "scope") + " " + scope)
		_, err = store.Update(ctx, "oidc_consent", hostapi.Where{"id": row["id"]}, hostapi.Row{"scope": scope, "updatedAt": now})
	} else {
		id, _ := e.newID()
		_, err = store.Create(ctx, "oidc_consent", hostapi.Row{"id": id, "userId": uid, "clientId": client.ID, "scope": scope, "createdAt": now, "updatedAt": now})
	}
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, uid, "oidc.consent.granted", map[string]any{"clientId": client.ID, "scope": data["scope"]})
	back := e.oidcIssueCode(ctx, session, user, data)
	if back.Status != 302 {
		return back
	}
	return jsonResponse(200, map[string]any{"redirectTo": back.Headers["location"]})
}

// ----- Token and userinfo -----

func (e *Engine) clientAuth(req Request, form url.Values) (*OIDCClient, bool) {
	id, secret, basic := "", "", false
	if h := header(req, "authorization"); strings.HasPrefix(h, "Basic ") {
		if raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(h, "Basic ")); err == nil {
			u, p, _ := strings.Cut(string(raw), ":")
			id, _ = url.QueryUnescape(u)
			secret, _ = url.QueryUnescape(p)
			basic = true
		}
	}
	if !basic {
		id, secret = form.Get("client_id"), form.Get("client_secret")
	}
	c := e.oidcClient(id)
	if c == nil {
		return nil, false
	}
	if c.Secret == "" {
		return c, secret == ""
	}
	// Constant time over equal-length digests.
	a, b := sha256.Sum256([]byte(secret)), sha256.Sum256([]byte(c.Secret))
	return c, subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

// POST /oidc/token
func (e *Engine) oidcToken(ctx context.Context, req Request) Response {
	form, err := url.ParseQuery(req.Body)
	if err != nil || len(req.Body) > 8192 {
		return oidcTokenError(400, "invalid_request", "Send a form.")
	}
	if r := e.limit(ctx, req, "oauth", ""); r != nil {
		return *r
	}
	client, ok := e.clientAuth(req, form)
	if !ok {
		return oidcTokenError(401, "invalid_client", "The client could not be identified.")
	}
	if form.Get("grant_type") != "authorization_code" {
		return oidcTokenError(400, "unsupported_grant_type", "Only authorization_code is supported.")
	}
	d, err := e.redeemToken(ctx, "oidc-code", form.Get("code"))
	if err != nil {
		return e.storeError(err)
	}
	if d == nil || d["clientId"] != client.ID || d["redirectUri"] != form.Get("redirect_uri") {
		return oidcTokenError(400, "invalid_grant", "The code is wrong, used or expired.")
	}
	v := sha256.Sum256([]byte(form.Get("code_verifier")))
	if form.Get("code_verifier") == "" || len(form.Get("code_verifier")) > 128 ||
		subtle.ConstantTimeCompare([]byte(base64.RawURLEncoding.EncodeToString(v[:])), []byte(d["challenge"])) != 1 {
		return oidcTokenError(400, "invalid_grant", "The code verifier does not match.")
	}
	user, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": d["userId"]})
	if err != nil {
		return e.storeError(err)
	}
	if user == nil || e.banned(user) {
		return oidcTokenError(400, "invalid_grant", "This person cannot sign in.")
	}
	now := e.host.Now()
	ttl := time.Duration(e.cfg.OIDCProvider.TokenSeconds) * time.Second
	claims := map[string]any{
		"iss": e.samlBase(), "sub": d["userId"], "aud": client.ID, "iat": now.Unix(), "exp": now.Add(ttl).Unix(),
	}
	var authTime int64
	fmt.Sscan(d["authTime"], &authTime)
	claims["auth_time"] = authTime
	if d["nonce"] != "" {
		claims["nonce"] = d["nonce"]
	}
	for k, v := range userClaims(user, d["scope"]) {
		claims[k] = v
	}
	idToken, err := e.signJWT(ctx, claims)
	if err != nil {
		e.host.Log("error", "an ID token could not be signed", map[string]any{"error": err.Error()})
		return oidcTokenError(500, "server_error", "The token could not be signed.")
	}
	access, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	access = oidcTokenPrefix + access
	id, _ := e.newID()
	if _, err := e.host.Store().Create(ctx, "oidc_token", hostapi.Row{
		"id": id, "tokenHash": e.keyedHash("oidc-access", access), "userId": d["userId"], "clientId": client.ID,
		"scope": d["scope"], "createdAt": millis(now), "expiresAt": millis(now.Add(ttl)),
	}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, d["userId"], "oidc.token.issued", map[string]any{"clientId": client.ID})
	return noStore(jsonResponse(200, map[string]any{
		"access_token": access, "token_type": "Bearer", "expires_in": int(ttl.Seconds()), "id_token": idToken, "scope": d["scope"],
	}))
}

// userClaims is all an app can learn: the name with profile, the email
// with email.
func userClaims(user hostapi.Row, scope string) map[string]any {
	out := map[string]any{}
	if hasScope(scope, "profile") && rowString(user, "name") != "" {
		out["name"] = user["name"]
	}
	// A person who signed in with KingsChat may have no email. Then the
	// claims are left out, not sent empty.
	if hasScope(scope, "email") && rowString(user, "email") != "" {
		out["email"] = user["email"]
		v, _ := user["emailVerified"].(bool)
		out["email_verified"] = v
	}
	return out
}

// GET, POST /oidc/userinfo
func (e *Engine) oidcUserinfo(ctx context.Context, req Request) Response {
	deny := func() Response {
		r := noStore(jsonResponse(401, map[string]any{"error": "invalid_token"}))
		r.Headers["www-authenticate"] = `Bearer error="invalid_token"`
		return r
	}
	token, ok := strings.CutPrefix(header(req, "authorization"), "Bearer ")
	if !ok || !strings.HasPrefix(token, oidcTokenPrefix) || len(token) > 200 {
		return deny()
	}
	row, err := e.host.Store().FindOne(ctx, "oidc_token", hostapi.Where{"tokenHash": e.keyedHash("oidc-access", token)})
	if err != nil {
		return e.storeError(err)
	}
	if row == nil || e.host.Now().After(rowTime(row, "expiresAt")) {
		return deny()
	}
	user, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": rowString(row, "userId")})
	if err != nil {
		return e.storeError(err)
	}
	if user == nil || e.banned(user) {
		return deny()
	}
	out := userClaims(user, rowString(row, "scope"))
	out["sub"] = user["id"]
	return noStore(jsonResponse(200, out))
}

// ----- What the person has allowed -----

// GET /oidc/grants
func (e *Engine) oidcGrants(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	rows, err := e.host.Store().FindMany(ctx, "oidc_consent", hostapi.Query{Where: hostapi.Where{"userId": rowString(user, "id")}, OrderBy: "createdAt", Limit: maxOIDCClients})
	if err != nil {
		return e.storeError(err)
	}
	out := []map[string]any{}
	for _, c := range rows {
		if cl := e.oidcClient(rowString(c, "clientId")); cl != nil {
			out = append(out, map[string]any{"clientId": cl.ID, "name": cl.Name, "scope": c["scope"], "since": c["createdAt"]})
		}
	}
	return jsonResponse(200, map[string]any{"grants": out})
}

// POST /oidc/grants/revoke {clientId}: forgets the person's yes and ends
// the tokens the app holds.
func (e *Engine) oidcRevoke(ctx context.Context, req Request) Response {
	var body struct {
		ClientID string `json:"clientId"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with clientId.")
	}
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	uid := rowString(user, "id")
	store := e.host.Store()
	if err := store.Delete(ctx, "oidc_consent", hostapi.Where{"userId": uid, "clientId": body.ClientID}); err != nil {
		return e.storeError(err)
	}
	if err := store.Delete(ctx, "oidc_token", hostapi.Where{"userId": uid, "clientId": body.ClientID}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, uid, "oidc.grant.revoked", map[string]any{"clientId": body.ClientID})
	return jsonResponse(200, map[string]any{"status": "revoked"})
}
