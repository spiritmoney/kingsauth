package engine

// Sign-in with KingsChat.
//
// How it works, in the order it happens:
//
//  1. The app sends the browser to GET /sign-in/kingschat. The engine makes a
//     random state value ("origin" in KingsChat's words), keeps a hash of it
//     in the database for ten minutes, puts the value itself in a cookie, and
//     redirects to KingsChat's login page.
//  2. KingsChat sends the browser back with a form POST of code and origin to
//     the redirect URL registered in the KingsChat developer portal. That URL
//     is fixed, so the path here is fixed too: /api/auth/callback/kingschat.
//  3. The engine checks origin against the cookie and the stored hash (single
//     use), exchanges the code at once, verifies the access token's signature
//     and claims, optionally reads the profile, and starts a session.
//
// KingsChat has no PKCE and no client secret, so the state check and the
// immediate exchange are what protect the flow. Tokens from KingsChat are
// stored encrypted and are never sent to the browser.

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// KingsChatConfig is the kingschat part of auth.ts.
type KingsChatConfig struct {
	// ClientID comes from the KingsChat developer portal. Required.
	ClientID string `json:"clientId"`
	// APIKey is optional. With it, KingsAuth also reads the user's profile.
	APIKey string `json:"apiKey,omitempty"`
	// The three below are for tests and for KingsChat address changes.
	AccountsURL string `json:"accountsURL,omitempty"` // default https://accounts.kingschat.online
	LoginPath   string `json:"loginPath,omitempty"`   // default /login (the docs also show /log-in)
	ConnectURL  string `json:"connectURL,omitempty"`  // default https://connect.kingsch.at
}

const (
	kcDefaultAccounts = "https://accounts.kingschat.online"
	kcDefaultLogin    = "/login"
	kcDefaultConnect  = "https://connect.kingsch.at"

	kcCallbackRoute = "/callback/kingschat"
	// kcTestOrigin is what the portal's "Test Redirect URL" button posts.
	kcTestOrigin = "kingschat-redirect-url-test"

	kcStateTTL = 10 * time.Minute
	kcCertsTTL = 24 * time.Hour
	// A stored access token this close to expiry is refreshed before use.
	kcRefreshMargin = 60 * time.Second
)

// ErrNoKingsChatAccount means the user has not signed in with KingsChat.
var ErrNoKingsChatAccount = errors.New("kingsauth: this user has no KingsChat account")

type kingsChat struct {
	cfg         KingsChatConfig
	stateCookie string
	statePath   string

	certMu  sync.Mutex
	certs   map[string]string // kid -> PEM certificate
	certsAt time.Time

	refreshMu sync.Mutex
}

func newKingsChat(cfg KingsChatConfig, secure bool, basePath string) (*kingsChat, error) {
	cfg.ClientID = strings.TrimSpace(cfg.ClientID)
	if cfg.ClientID == "" {
		return nil, &ConfigError{"kingschat.clientId", "Set kingschat.clientId to the client ID from the KingsChat developer portal."}
	}
	cfg.APIKey = strings.TrimSpace(cfg.APIKey)
	if cfg.AccountsURL == "" {
		cfg.AccountsURL = kcDefaultAccounts
	}
	if cfg.ConnectURL == "" {
		cfg.ConnectURL = kcDefaultConnect
	}
	if cfg.LoginPath == "" {
		cfg.LoginPath = kcDefaultLogin
	}
	if !strings.HasPrefix(cfg.LoginPath, "/") {
		return nil, &ConfigError{"kingschat.loginPath", "loginPath must start with a slash, for example /login."}
	}
	cfg.AccountsURL = strings.TrimSuffix(cfg.AccountsURL, "/")
	cfg.ConnectURL = strings.TrimSuffix(cfg.ConnectURL, "/")
	name := "kingsauth.kc_state"
	if secure {
		name = "__Secure-kingsauth.kc_state"
	}
	return &kingsChat{cfg: cfg, stateCookie: name, statePath: basePath + kcCallbackRoute}, nil
}

// cookie builds the state cookie. KingsChat's callback is a cross-site POST,
// so the cookie must be SameSite=None, which browsers only accept with
// Secure. It is limited to the callback path and unreadable by page scripts.
func (k *kingsChat) cookie(value string, maxAge int) string {
	return strings.Join([]string{
		k.stateCookie + "=" + value, "Path=" + k.statePath, "HttpOnly", "SameSite=None", "Secure",
		fmt.Sprintf("Max-Age=%d", maxAge),
	}, "; ")
}

// apiError is a failure with the status and stable code the client sees.
type apiError struct {
	status int
	code   string
	msg    string
}

func (a *apiError) Error() string { return a.code + ": " + a.msg }

func (a *apiError) response() Response { return errorResponse(a.status, a.code, a.msg) }

func fail(status int, code, msg string) *apiError { return &apiError{status, code, msg} }

// ---- Step 1: start ----

func (e *Engine) kingsChatStart(ctx context.Context, _ Request, u *url.URL) Response {
	state, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	id, _ := e.newID()
	now := e.host.Now()
	if _, err := e.host.Store().Create(ctx, "verification", hostapi.Row{
		"id": id, "kind": "kingschat_state", "valueHash": e.keyedHash("kingschat-state", state),
		"returnTo":  e.safeReturnTo(u.Query().Get("callbackURL")),
		"createdAt": millis(now), "expiresAt": millis(now.Add(kcStateTTL)),
	}); err != nil {
		return e.storeError(err)
	}
	q := url.Values{"clientId": {e.kc.cfg.ClientID}, "origin": {state}}
	if u.Query().Get("forceLogin") == "true" {
		q.Set("forceLogin", "true")
	}
	return Response{
		Status: 302,
		Headers: map[string]string{
			"location":      e.kc.cfg.AccountsURL + e.kc.cfg.LoginPath + "?" + q.Encode(),
			"cache-control": "no-store",
		},
		Cookies: []string{e.kc.cookie(state, int(kcStateTTL.Seconds()))},
	}
}

// safeReturnTo accepts a path on this app or an address on a trusted origin.
// Anything else goes to "/", so the sign-in route cannot be used to send
// people to another site.
func (e *Engine) safeReturnTo(raw string) string {
	if raw == "" || strings.ContainsAny(raw, "\\\r\n\t") {
		return "/"
	}
	if strings.HasPrefix(raw, "/") && !strings.HasPrefix(raw, "//") {
		return raw
	}
	if u, err := url.Parse(raw); err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" && u.User == nil &&
		e.originAllowed(u.Scheme+"://"+u.Host) {
		return raw
	}
	return "/"
}

// ---- Step 2: callback (browser) and code (mobile) ----

func (e *Engine) kingsChatCallback(ctx context.Context, req Request) Response {
	form, err := url.ParseQuery(req.Body)
	if err != nil {
		return errorResponse(400, "kingschat_bad_callback", "The sign-in reply from KingsChat could not be read.")
	}
	origin, code := form.Get("origin"), form.Get("code")
	if origin == kcTestOrigin {
		// The portal's test button sends no cookies and no real code.
		return errorResponse(400, "kingschat_redirect_test",
			"This is the KingsChat portal's Test Redirect URL check. The address is reachable, and no one was signed in.")
	}
	clear := e.kc.cookie("", 0)
	failed := func(a *apiError) Response {
		e.audit(ctx, "", "sign_in.failure", map[string]any{"method": "kingschat", "reason": a.code})
		r := a.response()
		r.Cookies = append(r.Cookies, clear)
		return r
	}
	if origin == "" || code == "" {
		return failed(fail(400, "kingschat_bad_callback", "The sign-in reply from KingsChat was missing its code or state. Start sign-in again."))
	}
	mismatch := fail(400, "kingschat_state_mismatch", "This sign-in did not start in this browser, or was already used. Start sign-in again.")
	cookie := cookieValue(header(req, "cookie"), e.kc.stateCookie)
	if cookie == "" || subtle.ConstantTimeCompare([]byte(cookie), []byte(origin)) != 1 {
		return failed(mismatch)
	}
	store := e.host.Store()
	row, err := store.FindOne(ctx, "verification", hostapi.Where{"kind": "kingschat_state", "valueHash": e.keyedHash("kingschat-state", origin)})
	if err != nil {
		return e.storeError(err)
	}
	if row == nil {
		return failed(mismatch)
	}
	// Single use: gone before the exchange, whatever happens next.
	if err := store.Delete(ctx, "verification", hostapi.Where{"id": rowString(row, "id")}); err != nil {
		return e.storeError(err)
	}
	if e.host.Now().After(rowTime(row, "expiresAt")) {
		return failed(fail(400, "kingschat_state_expired", "Sign-in took longer than 10 minutes. Start sign-in again."))
	}
	user, aerr := e.kingsChatSignIn(ctx, code)
	if aerr != nil {
		return failed(aerr)
	}
	session, err := e.createSession(ctx, req, user, "kingschat")
	if err != nil {
		return e.storeError(err)
	}
	return Response{
		Status:  302,
		Headers: map[string]string{"location": rowString(row, "returnTo"), "cache-control": "no-store"},
		Cookies: []string{session, clear},
	}
}

// kingsChatCode finishes a sign-in that a native KingsChat SDK started: the
// app has a code and sends it here. The exchange and checks are the same.
func (e *Engine) kingsChatCode(ctx context.Context, req Request) Response {
	var body struct {
		Code string `json:"code"`
	}
	if json.Unmarshal([]byte(req.Body), &body) != nil || body.Code == "" || len(body.Code) > 4096 {
		return errorResponse(400, "bad_request", "Send JSON with the KingsChat code.")
	}
	user, aerr := e.kingsChatSignIn(ctx, body.Code)
	if aerr != nil {
		e.audit(ctx, "", "sign_in.failure", map[string]any{"method": "kingschat", "reason": aerr.code})
		return aerr.response()
	}
	session, err := e.createSession(ctx, req, user, "kingschat")
	if err != nil {
		return e.storeError(err)
	}
	resp := jsonResponse(200, map[string]any{"user": publicUser(user)})
	resp.Cookies = append(resp.Cookies, session)
	return resp
}

// kingsChatSignIn turns a code into a signed-in user.
func (e *Engine) kingsChatSignIn(ctx context.Context, code string) (hostapi.Row, *apiError) {
	tok, aerr := e.kcToken(ctx, map[string]string{"grant_type": "code", "client_id": e.kc.cfg.ClientID, "code": code})
	if aerr != nil {
		return nil, aerr
	}
	if tok.refresh == "" {
		return nil, fail(502, "kingschat_bad_response", "KingsChat answered without a refresh token. Try again.")
	}
	claims, aerr := e.kcVerify(ctx, tok.access)
	if aerr != nil {
		return nil, aerr
	}
	return e.kcUpsertUser(ctx, claims.sub, tok, e.kcProfile(ctx, tok.access))
}

// ---- KingsChat calls ----

type kcTokens struct {
	access, refresh string
	expiresAt       time.Time
}

func (e *Engine) kcDo(ctx context.Context, req hostapi.HTTPRequest) (hostapi.HTTPResponse, *apiError) {
	h := e.host.HTTP()
	if h == nil {
		return hostapi.HTTPResponse{}, fail(500, "internal_error", "This host cannot make outbound HTTP calls.")
	}
	resp, err := h.Do(ctx, req)
	if err != nil {
		e.host.Log("warn", "KingsChat could not be reached", map[string]any{"url": req.URL, "error": err.Error()})
		return resp, fail(502, "kingschat_unavailable", "KingsChat could not be reached. Try again in a moment.")
	}
	return resp, nil
}

// kcToken posts a code or refresh grant to the token endpoint.
func (e *Engine) kcToken(ctx context.Context, grant map[string]string) (kcTokens, *apiError) {
	body, _ := json.Marshal(grant)
	resp, aerr := e.kcDo(ctx, hostapi.HTTPRequest{
		Method: "POST", URL: e.kc.cfg.ConnectURL + "/developer/api/oauth2/token",
		Headers: map[string]string{"content-type": "application/json", "accept": "application/json"},
		Body:    string(body),
	})
	if aerr != nil {
		return kcTokens{}, aerr
	}
	refreshing := grant["grant_type"] == "refresh_token"
	var reply struct {
		AccessToken  string  `json:"access_token"`
		RefreshToken string  `json:"refresh_token"`
		ExpiresIn    float64 `json:"expires_in_millis"`
		Code         string  `json:"code"`
		UserMessage  string  `json:"user_message"`
	}
	parsed := json.Unmarshal([]byte(resp.Body), &reply) == nil
	switch {
	case resp.Status == 200 && parsed && reply.AccessToken != "":
		tok := kcTokens{access: reply.AccessToken, refresh: reply.RefreshToken}
		tok.expiresAt = e.host.Now().Add(time.Duration(reply.ExpiresIn) * time.Millisecond)
		return tok, nil
	case resp.Status == 200:
		return kcTokens{}, fail(502, "kingschat_bad_response", "KingsChat sent a reply KingsAuth could not read.")
	case resp.Status == 403 && reply.Code == "invalid_client":
		e.host.Log("error", "KingsChat rejected the client ID", map[string]any{"clientId": e.kc.cfg.ClientID})
		return kcTokens{}, fail(500, "kingschat_invalid_client", "KingsChat does not recognise this app's client ID. Check kingschat.clientId.")
	case resp.Status == 422 && refreshing:
		return kcTokens{}, fail(401, "kingschat_reauth_required", "The KingsChat session has ended. The user needs to sign in with KingsChat again.")
	case resp.Status == 422:
		msg := strings.TrimSpace(reply.UserMessage)
		if msg == "" || utf8.RuneCountInString(msg) > 200 {
			msg = "KingsChat did not accept this sign-in code. It may have expired or been used already. Start sign-in again."
		}
		return kcTokens{}, fail(401, "kingschat_code_rejected", msg)
	}
	e.host.Log("warn", "KingsChat token endpoint failed", map[string]any{"status": resp.Status})
	return kcTokens{}, fail(502, "kingschat_unavailable", "KingsChat could not complete the sign-in. Try again in a moment.")
}

type kcVerified struct{ sub string }

// kcVerify checks a KingsChat access token: RS256 signature against the
// published certificates, then issuer, app and expiry.
func (e *Engine) kcVerify(ctx context.Context, token string) (kcVerified, *apiError) {
	bad := func(why string) (kcVerified, *apiError) {
		e.host.Log("warn", "KingsChat token rejected", map[string]any{"reason": why})
		return kcVerified{}, fail(401, "kingschat_token_invalid", "KingsChat sent a token that could not be trusted. Start sign-in again.")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return bad("not a three-part token")
	}
	var hdr struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	if b, err := base64.RawURLEncoding.DecodeString(parts[0]); err != nil || json.Unmarshal(b, &hdr) != nil {
		return bad("unreadable header")
	}
	// Exactly RS256. Never "none", never a shared-secret algorithm.
	if hdr.Alg != "RS256" || hdr.Kid == "" {
		return bad("algorithm is not RS256 or kid is missing")
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) == 0 {
		return bad("unreadable signature")
	}
	pem, aerr := e.kcCertificate(ctx, hdr.Kid)
	if aerr != nil {
		return kcVerified{}, aerr
	}
	if pem == "" {
		return bad("unknown key id")
	}
	sv := e.host.Signatures()
	if sv == nil {
		return kcVerified{}, fail(500, "internal_error", "This host cannot verify signatures.")
	}
	ok, err := sv.Verify(ctx, hostapi.SignatureCheck{
		Algorithm: "RS256", Certificate: pem, Message: []byte(parts[0] + "." + parts[1]), Signature: sig,
	})
	if err != nil {
		e.host.Log("error", "signature check could not run", map[string]any{"error": err.Error()})
		return kcVerified{}, fail(500, "internal_error", "Something went wrong. Try again.")
	}
	if !ok {
		return bad("signature does not match")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return bad("unreadable payload")
	}
	var c map[string]any
	dec := json.NewDecoder(strings.NewReader(string(payload)))
	dec.UseNumber()
	if dec.Decode(&c) != nil {
		return bad("unreadable payload")
	}
	// aud holds scopes for KingsChat, so it is deliberately not checked.
	if c["iss"] != "kingschat" {
		return bad("issuer is not kingschat")
	}
	if c["acid"] != e.kc.cfg.ClientID {
		return bad("token was issued to a different app")
	}
	// exp is in milliseconds, not seconds.
	expNum, _ := c["exp"].(json.Number)
	exp, err := expNum.Float64()
	if err != nil || exp <= millis(e.host.Now()) {
		return bad("expired or missing exp")
	}
	sub, _ := c["sub"].(string)
	if sub == "" || len(sub) > 256 {
		return bad("missing sub")
	}
	return kcVerified{sub: sub}, nil
}

// kcCertificate returns the PEM certificate for a key id, or "" if KingsChat
// does not publish one. Certificates are cached for 24 hours; an unknown key
// id triggers one refetch, so a key rotation is picked up at once.
func (e *Engine) kcCertificate(ctx context.Context, kid string) (string, *apiError) {
	k := e.kc
	k.certMu.Lock()
	defer k.certMu.Unlock()
	fresh := k.certs != nil && e.host.Now().Sub(k.certsAt) < kcCertsTTL
	if fresh {
		if pem, ok := k.certs[kid]; ok {
			return pem, nil
		}
	}
	resp, aerr := e.kcDo(ctx, hostapi.HTTPRequest{
		Method: "GET", URL: k.cfg.ConnectURL + "/oauth2/certs", Headers: map[string]string{"accept": "application/json"},
	})
	if aerr != nil {
		return "", aerr
	}
	var reply struct {
		Certificates []struct {
			Kid string `json:"kid"`
			PEM string `json:"pem_certificate"`
		} `json:"certificates"`
	}
	if resp.Status != 200 || json.Unmarshal([]byte(resp.Body), &reply) != nil {
		e.host.Log("warn", "KingsChat certificates could not be read", map[string]any{"status": resp.Status})
		return "", fail(502, "kingschat_unavailable", "KingsChat could not complete the sign-in. Try again in a moment.")
	}
	certs := map[string]string{}
	for _, c := range reply.Certificates {
		if c.Kid != "" && c.PEM != "" {
			certs[c.Kid] = c.PEM
		}
	}
	k.certs, k.certsAt = certs, e.host.Now()
	return certs[kid], nil
}

type kcProfileData struct {
	name, username, email, avatar string
	emailVerified                 bool
}

// kcProfile reads the user's profile. It needs the developer's API key, and
// it never blocks sign-in: without it the user simply has less filled in.
func (e *Engine) kcProfile(ctx context.Context, access string) *kcProfileData {
	if e.kc.cfg.APIKey == "" {
		return nil
	}
	resp, aerr := e.kcDo(ctx, hostapi.HTTPRequest{
		Method: "GET", URL: e.kc.cfg.ConnectURL + "/developer/api/user/profile",
		Headers: map[string]string{"api-key": e.kc.cfg.APIKey, "authorization": "Bearer " + access, "accept": "application/json"},
	})
	if aerr != nil {
		return nil
	}
	if resp.Status != 200 {
		var errBody struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal([]byte(resp.Body), &errBody)
		if resp.Status == 403 && errBody.Code == "project_cannot_access_profile" {
			e.host.Log("warn", "KingsChat project cannot read profiles; continuing without one. Ask KingsChat to enable profile access for this project.", nil)
		} else {
			e.host.Log("warn", "KingsChat profile call failed; continuing without a profile", map[string]any{"status": resp.Status})
		}
		return nil
	}
	var wrapped struct {
		Profile map[string]any `json:"profile"`
	}
	var p map[string]any
	if json.Unmarshal([]byte(resp.Body), &wrapped) != nil {
		return nil
	}
	if p = wrapped.Profile; p == nil {
		if json.Unmarshal([]byte(resp.Body), &p) != nil {
			return nil
		}
	}
	str := func(k string) string { s, _ := p[k].(string); return strings.TrimSpace(s) }
	verified, _ := p["is_email_verified"].(bool)
	return &kcProfileData{name: str("name"), username: str("username"), email: str("email"), avatar: str("avatar"), emailVerified: verified}
}

// ---- Users and stored tokens ----

// kcUpsertUser finds the user for a KingsChat id or creates one.
//
// A KingsChat account is linked only by its KingsChat id. An email address is
// never enough to attach it to an existing user, so someone who controls a
// KingsChat profile cannot take over an account by using its email.
func (e *Engine) kcUpsertUser(ctx context.Context, sub string, tok kcTokens, p *kcProfileData) (hostapi.Row, *apiError) {
	store := e.host.Store()
	storeFail := func(err error) (hostapi.Row, *apiError) {
		e.host.Log("error", "host call failed", map[string]any{"error": err.Error()})
		return nil, fail(500, "storage_error", "KingsAuth could not reach the database. Run `npx kingsauth doctor`.")
	}
	sealed, err := e.kcSealTokens(sub, tok)
	if err != nil {
		return storeFail(err)
	}
	account, err := store.FindOne(ctx, "account", hostapi.Where{"providerId": "kingschat", "providerAccountId": sub})
	if err != nil {
		return storeFail(err)
	}
	now := millis(e.host.Now())
	displayName := ""
	if p != nil {
		displayName = p.name
		if displayName == "" {
			displayName = p.username
		}
	}

	if account != nil {
		user, err := store.FindOne(ctx, "user", hostapi.Where{"id": rowString(account, "userId")})
		if err != nil {
			return storeFail(err)
		}
		if user == nil {
			return nil, fail(500, "internal_error", "Something went wrong. Try again.")
		}
		if _, err := store.Update(ctx, "account", hostapi.Where{"id": rowString(account, "id")}, sealed); err != nil {
			return storeFail(err)
		}
		if p != nil {
			upd := hostapi.Row{"updatedAt": now}
			if displayName != "" {
				upd["name"] = displayName
			}
			if p.avatar != "" {
				upd["image"] = p.avatar
			}
			if user, err = store.Update(ctx, "user", hostapi.Where{"id": rowString(user, "id")}, upd); err != nil {
				return storeFail(err)
			}
		}
		return user, nil
	}

	// New user. The email is kept only if KingsChat vouches for it and no one
	// else already uses it; otherwise the user has no email until they add one
	// and confirm it.
	var email any
	verified := false
	if p != nil && p.emailVerified {
		if n, ok := normalizeEmail(p.email); ok {
			taken, err := store.FindOne(ctx, "user", hostapi.Where{"email": n})
			if err != nil {
				return storeFail(err)
			}
			if taken == nil {
				email, verified = n, true
			}
		}
	}
	var image any
	if p != nil && p.avatar != "" {
		image = p.avatar
	}
	userID, _ := e.newID()
	user, err := store.Create(ctx, "user", hostapi.Row{
		"id": userID, "email": email, "name": displayName, "emailVerified": verified, "image": image,
		"createdAt": now, "updatedAt": now,
	})
	if err != nil {
		return storeFail(err)
	}
	accountID, _ := e.newID()
	row := hostapi.Row{"id": accountID, "userId": userID, "providerId": "kingschat", "providerAccountId": sub}
	for k, v := range sealed {
		row[k] = v
	}
	if _, err := store.Create(ctx, "account", row); err != nil {
		return storeFail(err)
	}
	return user, nil
}

func (e *Engine) kcSealTokens(sub string, tok kcTokens) (hostapi.Row, error) {
	row := hostapi.Row{"accessTokenExpiresAt": millis(tok.expiresAt)}
	a, err := e.seal(tok.access, "kingschat:"+sub+":access")
	if err != nil {
		return nil, err
	}
	row["accessToken"] = a
	if tok.refresh != "" {
		r, err := e.seal(tok.refresh, "kingschat:"+sub+":refresh")
		if err != nil {
			return nil, err
		}
		row["refreshToken"] = r
	}
	return row, nil
}

// KingsChatAccessToken returns a working KingsChat access token for a user,
// refreshing it first if it is about to expire. It is for the developer's own
// server code. No route returns it, and the refresh token never leaves the
// database.
func (e *Engine) KingsChatAccessToken(ctx context.Context, userID string) (string, error) {
	if e.kc == nil {
		return "", errors.New("kingsauth: KingsChat is not configured")
	}
	e.kc.refreshMu.Lock()
	defer e.kc.refreshMu.Unlock()
	store := e.host.Store()
	account, err := store.FindOne(ctx, "account", hostapi.Where{"userId": userID, "providerId": "kingschat"})
	if err != nil {
		return "", err
	}
	if account == nil {
		return "", ErrNoKingsChatAccount
	}
	sub := rowString(account, "providerAccountId")
	if e.host.Now().Add(kcRefreshMargin).Before(rowTime(account, "accessTokenExpiresAt")) {
		return e.open(rowString(account, "accessToken"), "kingschat:"+sub+":access")
	}
	refresh, err := e.open(rowString(account, "refreshToken"), "kingschat:"+sub+":refresh")
	if err != nil {
		return "", err
	}
	tok, aerr := e.kcToken(ctx, map[string]string{"grant_type": "refresh_token", "refresh_token": refresh})
	if aerr != nil {
		return "", aerr
	}
	// KingsChat may issue a new refresh token. Whenever it does, the new one
	// replaces the old; the old one may stop working.
	sealed, err := e.kcSealTokens(sub, tok)
	if err != nil {
		return "", err
	}
	if _, err := store.Update(ctx, "account", hostapi.Where{"id": rowString(account, "id")}, sealed); err != nil {
		return "", err
	}
	return tok.access, nil
}
