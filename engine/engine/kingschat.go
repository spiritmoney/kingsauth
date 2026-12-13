package engine

// Sign-in with KingsChat.
//
// The order of events:
//
//  1. The app sends the browser to GET /sign-in/kingschat. The engine makes a
//     random state value ("origin" in KingsChat's words), stores a keyed hash
//     of it for ten minutes, puts the value in a cookie, and redirects to
//     KingsChat's login page.
//  2. KingsChat sends the browser back with a form POST of code and origin to
//     the redirect URL registered in its developer portal. That URL is fixed,
//     so the path here is fixed too: /api/auth/callback/kingschat.
//  3. The engine checks origin against the cookie and the stored record
//     (single use), exchanges the code at once, verifies the access token,
//     optionally reads the profile, and signs the person in.
//
// KingsChat has no PKCE and no client secret, so the state check and the
// immediate exchange are what protect the flow. KingsChat tokens are stored
// sealed and never reach the browser.

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// KingsChatConfig turns on sign-in with KingsChat.
type KingsChatConfig struct {
	Enabled bool `json:"enabled"`
	// ClientID comes from the KingsChat developer portal. Required.
	ClientID string `json:"clientId"`
	// APIKey is optional. With it, KingsAuth also reads the user's profile.
	APIKey string `json:"apiKey"`
	// For tests, or if KingsChat changes its addresses.
	AccountsURL string `json:"accountsURL"` // default https://accounts.kingschat.online
	LoginPath   string `json:"loginPath"`   // default /login (the docs also show /log-in)
	ConnectURL  string `json:"connectURL"`  // default https://connect.kingsch.at
}

const (
	kcID              = "kingschat"
	kcStateTTL        = 10 * time.Minute
	kcStateCookie     = "kingsauth.kingschat_state"
	kcCertsTTL        = 24 * time.Hour
	kcRefreshMargin   = 60 * time.Second
	kcMaxCodeLength   = 4096
	kcRedirectTestOrg = "kingschat-redirect-url-test" // what the portal's "Test Redirect URL" posts
)

// kingsChatState is what a running engine keeps for KingsChat.
type kingsChatState struct {
	certMu  sync.Mutex
	certs   map[string][]byte // kid -> RSA public key, PKCS #1 DER
	certsAt time.Time

	refreshMu sync.Mutex
}

func (e *Engine) checkKingsChatConfig() error {
	k := &e.cfg.KingsChat
	if !k.Enabled {
		return nil
	}
	if p := e.provider(kcID); p != nil {
		return &ConfigError{"oauthProviders", `The id "kingschat" is used by kingschat sign-in. Remove this entry and set kingschat: { clientId } instead.`}
	}
	k.ClientID = strings.TrimSpace(k.ClientID)
	if k.ClientID == "" {
		return &ConfigError{"kingschat.clientId", "Copy the client ID from the KingsChat developer portal."}
	}
	k.APIKey = strings.TrimSpace(k.APIKey)
	if k.AccountsURL == "" {
		k.AccountsURL = "https://accounts.kingschat.online"
	}
	if k.ConnectURL == "" {
		k.ConnectURL = "https://connect.kingsch.at"
	}
	if k.LoginPath == "" {
		k.LoginPath = "/login"
	}
	if !strings.HasPrefix(k.LoginPath, "/") {
		return &ConfigError{"kingschat.loginPath", "Start it with a slash, for example /login."}
	}
	for name, raw := range map[string]string{"accountsURL": k.AccountsURL, "connectURL": k.ConnectURL} {
		u, err := url.Parse(raw)
		local := err == nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
		if err != nil || u.Host == "" || (u.Scheme != "https" && !(u.Scheme == "http" && local)) {
			return &ConfigError{"kingschat." + name, "Use a full https:// address."}
		}
	}
	k.AccountsURL = strings.TrimSuffix(k.AccountsURL, "/")
	k.ConnectURL = strings.TrimSuffix(k.ConnectURL, "/")
	e.kc = &kingsChatState{}
	return nil
}

func (e *Engine) kcCallbackPath() string { return e.cfg.BasePath + "/callback/" + kcID }

// kcCookie is the state cookie. KingsChat's callback is a cross-site POST,
// so it must be SameSite=None, which browsers accept only with Secure. It is
// limited to the callback path and hidden from page scripts.
func (e *Engine) kcCookie(value string, maxAge int) string {
	return strings.Join([]string{kcStateCookie + "=" + value, "Path=" + e.kcCallbackPath(), "HttpOnly", "SameSite=None", "Secure", "Max-Age=" + strconv.Itoa(max(maxAge, 0))}, "; ")
}

// kcFailure is a failed sign-in: the status and code the mobile route
// answers with, and the code a browser gets as ?error= on the redirect.
type kcFailure struct {
	status int
	code   string
	msg    string
}

func (f *kcFailure) Error() string { return f.code + ": " + f.msg }

func (e *Engine) kingsChatRoute(ctx context.Context, req Request, method, route string, q url.Values) (Response, bool) {
	if !e.cfg.KingsChat.Enabled {
		return Response{}, false
	}
	switch {
	case method == "GET" && route == "/sign-in/kingschat":
		return e.startKingsChat(ctx, req, q), true
	case method == "POST" && route == "/callback/kingschat":
		return e.finishKingsChat(ctx, req), true
	case method == "POST" && route == "/kingschat/code":
		return e.kingsChatCode(ctx, req), true
	}
	return Response{}, false
}

// GET /sign-in/kingschat
func (e *Engine) startKingsChat(ctx context.Context, req Request, q url.Values) Response {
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
	if err := e.storeVerification(ctx, "kingschat-state:"+e.keyedHash("kingschat-state-id", state), e.keyedHash("kingschat-state", state), kcStateTTL,
		map[string]string{"callbackURL": callback, "errorCallbackURL": errorCallback}); err != nil {
		return e.storeError(err)
	}
	k := e.cfg.KingsChat
	v := url.Values{"clientId": {k.ClientID}, "origin": {state}}
	if q.Get("forceLogin") == "true" {
		v.Set("forceLogin", "true")
	}
	r := redirect(k.AccountsURL + k.LoginPath + "?" + v.Encode())
	r.Cookies = []string{e.kcCookie(state, int(kcStateTTL.Seconds()))}
	return r
}

// POST /callback/kingschat: KingsChat sends the browser back here.
func (e *Engine) finishKingsChat(ctx context.Context, req Request) Response {
	form, err := url.ParseQuery(req.Body)
	if err != nil || len(req.Body) > 16*1024 {
		return errorResponse(400, "kingschat_bad_callback", "The reply from KingsChat could not be read.")
	}
	state, code := form.Get("origin"), form.Get("code")
	if state == kcRedirectTestOrg {
		// The portal's Test Redirect URL button: no cookies, no real code.
		return errorResponse(400, "kingschat_redirect_test", "This is the KingsChat portal's Test Redirect URL check. The address is registered and reachable. No one was signed in.")
	}
	clear := e.kcCookie("", -1)
	with := func(r Response) Response { r.Cookies = append(r.Cookies, clear); return r }
	if state == "" || code == "" {
		return with(errorResponse(400, "kingschat_bad_callback", "The reply from KingsChat had no code or no state. Start sign-in again."))
	}
	cookie := cookieValue(header(req, "cookie"), kcStateCookie)
	// The state must come back in the form and match the cookie this
	// browser got when it left; otherwise someone else started this.
	if cookie == "" || !hashEqual(state, cookie) {
		return with(errorResponse(400, "state_mismatch", "This sign-in did not start in this browser. Start again."))
	}
	if r := e.limit(ctx, req, "oauth", ""); r != nil {
		return with(*r)
	}
	data, err := e.redeemToken(ctx, "kingschat-state", state)
	if err != nil {
		return with(e.storeError(err))
	}
	if data == nil {
		return with(errorResponse(400, "state_mismatch", "This sign-in has expired or was already used. Start again."))
	}
	back := func(code string) Response { return with(redirect(withQuery(data["errorCallbackURL"], "error", code))) }

	user, failure, err := e.kingsChatSignIn(ctx, req, code)
	if err != nil {
		return with(e.storeError(err))
	}
	if failure != nil {
		return back(failure.code)
	}
	if e.banned(user) {
		e.audit(ctx, rowString(user, "id"), "sign_in.banned", map[string]any{"method": kcID, "ip": clientIP(req)})
		return back("user_banned")
	}
	return with(e.signIn(ctx, req, user, kcID, data["callbackURL"]))
}

// POST /kingschat/code: a native app finishes a sign-in with a code from the
// KingsChat SDK. The exchange and every check are the same as on the web.
// Native apps send no Origin header; a browser that sends one must be trusted.
func (e *Engine) kingsChatCode(ctx context.Context, req Request) Response {
	if o := header(req, "origin"); o != "" && !e.originAllowed(o) {
		return errorResponse(403, "origin_not_trusted", "This origin is not in trustedOrigins.")
	}
	var body struct {
		Code string `json:"code"`
	}
	if !decodeBody(req, &body) || body.Code == "" || len(body.Code) > kcMaxCodeLength {
		return errorResponse(400, "bad_request", "Send JSON with the KingsChat code.")
	}
	if r := e.limit(ctx, req, "oauth", ""); r != nil {
		return *r
	}
	user, failure, err := e.kingsChatSignIn(ctx, req, body.Code)
	if err != nil {
		return e.storeError(err)
	}
	if failure != nil {
		return kcJSON(failure)
	}
	if e.banned(user) {
		e.audit(ctx, rowString(user, "id"), "sign_in.banned", map[string]any{"method": kcID, "ip": clientIP(req)})
		return bannedResponse()
	}
	return e.signIn(ctx, req, user, kcID, "")
}

// kcJSON answers a failure as JSON. Each code is written out here once so
// the docs test can find it.
func kcJSON(f *kcFailure) Response {
	switch f.code {
	case "kingschat_code_rejected":
		return errorResponse(401, "kingschat_code_rejected", f.msg)
	case "kingschat_token_invalid":
		return errorResponse(401, "kingschat_token_invalid", f.msg)
	case "kingschat_reauth_required":
		return errorResponse(401, "kingschat_reauth_required", f.msg)
	case "kingschat_invalid_client":
		return errorResponse(500, "kingschat_invalid_client", f.msg)
	case "kingschat_bad_response":
		return errorResponse(502, "kingschat_bad_response", f.msg)
	case "account_exists":
		return errorResponse(409, "account_exists", f.msg)
	}
	return errorResponse(502, "kingschat_unavailable", f.msg)
}

// kingsChatSignIn turns a code into a user. A KingsChat failure comes back
// as the second value; a store failure as the third.
func (e *Engine) kingsChatSignIn(ctx context.Context, req Request, code string) (hostapi.Row, *kcFailure, error) {
	failed := func(f *kcFailure) (hostapi.Row, *kcFailure, error) {
		e.audit(ctx, "", "sign_in.failure", map[string]any{"method": kcID, "reason": f.code, "ip": clientIP(req)})
		return nil, f, nil
	}
	tok, f := e.kcToken(ctx, map[string]string{"grant_type": "code", "client_id": e.cfg.KingsChat.ClientID, "code": code})
	if f != nil {
		return failed(f)
	}
	if tok.refresh == "" {
		return failed(&kcFailure{502, "kingschat_bad_response", "KingsChat answered without a refresh token. Try again."})
	}
	sub, f := e.kcVerify(ctx, tok.access)
	if f != nil {
		return failed(f)
	}
	user, f, err := e.kcUpsertUser(ctx, req, sub, tok, e.kcProfile(ctx, tok.access))
	if err != nil {
		return nil, nil, err
	}
	if f != nil {
		return failed(f)
	}
	return user, nil, nil
}

// ----- Calls to KingsChat -----

type kcTokens struct {
	access, refresh string
	expiresAt       time.Time
}

func (e *Engine) kcDo(ctx context.Context, r hostapi.HTTPRequest) (hostapi.HTTPResponse, *kcFailure) {
	h := e.host.HTTP()
	if h == nil {
		return hostapi.HTTPResponse{}, &kcFailure{500, "internal_error", "This host cannot make outbound HTTP calls."}
	}
	resp, err := h.Do(ctx, r)
	if err != nil {
		e.host.Log("warn", "KingsChat could not be reached", map[string]any{"url": r.URL, "error": err.Error()})
		return resp, &kcFailure{502, "kingschat_unavailable", "KingsChat could not be reached. Try again in a moment."}
	}
	return resp, nil
}

func kcUnavailable() *kcFailure {
	return &kcFailure{502, "kingschat_unavailable", "KingsChat could not complete the sign-in. Try again in a moment."}
}

// kcToken posts a code grant or a refresh grant to KingsChat's token endpoint.
func (e *Engine) kcToken(ctx context.Context, grant map[string]string) (kcTokens, *kcFailure) {
	body, _ := json.Marshal(grant)
	resp, f := e.kcDo(ctx, hostapi.HTTPRequest{
		Method: "POST", URL: e.cfg.KingsChat.ConnectURL + "/developer/api/oauth2/token",
		Headers: map[string]string{"Content-Type": "application/json", "Accept": "application/json"}, Body: string(body),
	})
	if f != nil {
		return kcTokens{}, f
	}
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
		return kcTokens{access: reply.AccessToken, refresh: reply.RefreshToken,
			expiresAt: e.host.Now().Add(time.Duration(reply.ExpiresIn) * time.Millisecond)}, nil
	case resp.Status == 200:
		return kcTokens{}, &kcFailure{502, "kingschat_bad_response", "KingsChat sent a reply KingsAuth could not read."}
	case resp.Status == 403 && reply.Code == "invalid_client":
		e.host.Log("error", "KingsChat does not recognise the client ID", map[string]any{"clientId": e.cfg.KingsChat.ClientID})
		return kcTokens{}, &kcFailure{500, "kingschat_invalid_client", "KingsChat does not recognise this app's client ID. Check kingschat.clientId."}
	case resp.Status == 422 && grant["grant_type"] == "refresh_token":
		return kcTokens{}, &kcFailure{401, "kingschat_reauth_required", "The KingsChat session has ended. The person needs to sign in with KingsChat again."}
	case resp.Status == 422:
		msg := strings.TrimSpace(reply.UserMessage)
		if msg == "" || utf8.RuneCountInString(msg) > 200 {
			msg = "KingsChat did not accept this sign-in code. It may have expired or been used already. Start sign-in again."
		}
		return kcTokens{}, &kcFailure{401, "kingschat_code_rejected", msg}
	}
	e.host.Log("warn", "KingsChat token endpoint failed", map[string]any{"status": resp.Status})
	return kcTokens{}, kcUnavailable()
}

// kcVerify checks a KingsChat access token and returns its subject, the
// stable KingsChat user id. RS256 only, checked by the host against the
// certificates KingsChat publishes; then issuer, app and expiry.
func (e *Engine) kcVerify(ctx context.Context, token string) (string, *kcFailure) {
	bad := func(why string) (string, *kcFailure) {
		e.host.Log("warn", "KingsChat token rejected", map[string]any{"reason": why})
		return "", &kcFailure{401, "kingschat_token_invalid", "KingsChat sent a token that could not be trusted. Start sign-in again."}
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return bad("not a three-part token")
	}
	var hdr struct{ Alg, Kid string }
	if b, err := base64.RawURLEncoding.DecodeString(parts[0]); err != nil || json.Unmarshal(b, &hdr) != nil {
		return bad("unreadable header")
	}
	if hdr.Alg != "RS256" || hdr.Kid == "" { // never "none", never a shared-secret algorithm
		return bad("algorithm is not RS256, or kid is missing")
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) == 0 {
		return bad("unreadable signature")
	}
	key, f := e.kcKey(ctx, hdr.Kid)
	if f != nil {
		return "", f
	}
	if key == nil {
		return bad("unknown key id")
	}
	ok, err := e.host.Signatures().Verify(ctx, hostapi.AlgRS256, key, []byte(parts[0]+"."+parts[1]), sig)
	if err != nil {
		e.host.Log("error", "KingsChat signature check could not run", map[string]any{"error": err.Error()})
		return "", &kcFailure{500, "internal_error", "Something went wrong. Try again."}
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
	if c["acid"] != e.cfg.KingsChat.ClientID {
		return bad("token was issued to a different app")
	}
	n, _ := c["exp"].(json.Number) // exp is in milliseconds, not seconds
	exp, err := n.Float64()
	if err != nil || exp <= millis(e.host.Now()) {
		return bad("expired, or no exp")
	}
	sub, _ := c["sub"].(string)
	if sub == "" || len(sub) > 256 {
		return bad("no sub")
	}
	return sub, nil
}

// kcKey returns the public key for a key id, or nil if KingsChat does not
// publish one. Keys are cached for 24 hours; an unknown key id makes one
// refetch, so a rotation is picked up at once.
func (e *Engine) kcKey(ctx context.Context, kid string) ([]byte, *kcFailure) {
	s := e.kc
	s.certMu.Lock()
	defer s.certMu.Unlock()
	if s.certs != nil && e.host.Now().Sub(s.certsAt) < kcCertsTTL {
		if k, ok := s.certs[kid]; ok {
			return k, nil
		}
	}
	resp, f := e.kcDo(ctx, hostapi.HTTPRequest{Method: "GET", URL: e.cfg.KingsChat.ConnectURL + "/oauth2/certs", Headers: map[string]string{"Accept": "application/json"}})
	if f != nil {
		return nil, f
	}
	var reply struct {
		Certificates []struct {
			Kid string `json:"kid"`
			PEM string `json:"pem_certificate"`
		} `json:"certificates"`
	}
	if resp.Status != 200 || json.Unmarshal([]byte(resp.Body), &reply) != nil {
		e.host.Log("warn", "KingsChat certificates could not be read", map[string]any{"status": resp.Status})
		return nil, kcUnavailable()
	}
	certs := map[string][]byte{}
	for _, c := range reply.Certificates {
		if keys, err := rsaKeysFromCertificates(c.PEM); err == nil && c.Kid != "" && len(keys) == 1 {
			certs[c.Kid] = keys[0]
		}
	}
	s.certs, s.certsAt = certs, e.host.Now()
	return certs[kid], nil
}

type kcProfileData struct {
	name, username, email, avatar string
	emailVerified                 bool
}

// kcProfile reads the profile. It needs the developer's API key, and it
// never blocks sign-in: without it the person simply has less filled in.
func (e *Engine) kcProfile(ctx context.Context, access string) *kcProfileData {
	if e.cfg.KingsChat.APIKey == "" {
		return nil
	}
	resp, f := e.kcDo(ctx, hostapi.HTTPRequest{
		Method: "GET", URL: e.cfg.KingsChat.ConnectURL + "/developer/api/user/profile",
		Headers: map[string]string{"api-key": e.cfg.KingsChat.APIKey, "Authorization": "Bearer " + access, "Accept": "application/json"},
	})
	if f != nil {
		return nil
	}
	if resp.Status != 200 {
		var b struct{ Code string }
		_ = json.Unmarshal([]byte(resp.Body), &b)
		if resp.Status == 403 && b.Code == "project_cannot_access_profile" {
			e.host.Log("warn", "KingsChat does not let this project read profiles; signing in without one. Ask KingsChat to enable profile access for the project.", nil)
		} else {
			e.host.Log("warn", "KingsChat profile call failed; signing in without a profile", map[string]any{"status": resp.Status})
		}
		return nil
	}
	var wrapped struct {
		Profile map[string]any `json:"profile"`
	}
	if json.Unmarshal([]byte(resp.Body), &wrapped) != nil {
		return nil
	}
	p := wrapped.Profile
	if p == nil { // some answers are the profile itself
		if json.Unmarshal([]byte(resp.Body), &p) != nil {
			return nil
		}
	}
	str := func(k string) string { s, _ := p[k].(string); return strings.TrimSpace(s) }
	verified, _ := p["is_email_verified"].(bool)
	out := &kcProfileData{name: str("name"), username: str("username"), email: str("email"), avatar: str("avatar"), emailVerified: verified}
	if len(out.name) > 200 {
		out.name = out.name[:200]
	}
	if len(out.avatar) > 2048 || !(strings.HasPrefix(out.avatar, "https://") || strings.HasPrefix(out.avatar, "http://")) {
		out.avatar = ""
	}
	return out
}

// ----- Users and stored tokens -----

// kcUpsertUser finds the user for a KingsChat id, or makes one.
//
// KingsChat is matched by its own user id and nothing else. An email is
// kept only when KingsChat says it is verified, and it never joins the
// sign-in to an existing account: that person must sign in the way they
// already do. A person with no usable email gets none.
func (e *Engine) kcUpsertUser(ctx context.Context, req Request, sub string, tok kcTokens, p *kcProfileData) (hostapi.Row, *kcFailure, error) {
	store := e.host.Store()
	sealed, err := e.kcSealTokens(sub, tok)
	if err != nil {
		return nil, nil, err
	}
	account, err := store.FindOne(ctx, "account", hostapi.Where{"providerId": kcID, "providerAccountId": sub})
	if err != nil {
		return nil, nil, err
	}
	nowMs := millis(e.host.Now())
	name := ""
	if p != nil {
		if name = p.name; name == "" {
			name = p.username
		}
	}

	if account != nil {
		user, err := store.FindOne(ctx, "user", hostapi.Where{"id": rowString(account, "userId")})
		if err != nil || user == nil {
			if err == nil {
				err = errors.New("a KingsChat account has no user")
			}
			return nil, nil, err
		}
		sealed["updatedAt"] = nowMs
		if _, err := store.Update(ctx, "account", hostapi.Where{"id": rowString(account, "id")}, sealed); err != nil {
			return nil, nil, err
		}
		if p != nil {
			upd := hostapi.Row{"updatedAt": nowMs}
			if name != "" {
				upd["name"] = name
			}
			if p.avatar != "" {
				upd["image"] = p.avatar
			}
			if user, err = store.Update(ctx, "user", hostapi.Where{"id": rowString(user, "id")}, upd); err != nil {
				return nil, nil, err
			}
		}
		return user, nil, nil
	}

	var email any // NULL unless KingsChat vouches for it
	verified := false
	if p != nil && p.emailVerified {
		if n, ok := normalizeEmail(p.email); ok {
			taken, err := e.findUserByEmail(ctx, n)
			if err != nil {
				return nil, nil, err
			}
			if taken != nil {
				return nil, &kcFailure{409, "account_exists", "An account with this email already exists. Sign in the way you did before."}, nil
			}
			email, verified = n, true
		}
	}
	userID, err := e.newID()
	if err != nil {
		return nil, nil, err
	}
	var image any
	if p != nil && p.avatar != "" {
		image = p.avatar
	}
	user, err := store.Create(ctx, "user", hostapi.Row{
		"id": userID, "email": email, "name": name, "emailVerified": verified, "image": image,
		"createdAt": nowMs, "updatedAt": nowMs,
	})
	if err != nil {
		return nil, nil, err
	}
	accountID, _ := e.newID()
	row := hostapi.Row{"id": accountID, "userId": userID, "providerId": kcID, "providerAccountId": sub, "createdAt": nowMs, "updatedAt": nowMs}
	for k, v := range sealed {
		row[k] = v
	}
	if _, err := store.Create(ctx, "account", row); err != nil {
		return nil, nil, err
	}
	e.audit(ctx, userID, "user.created", map[string]any{"method": kcID, "ip": clientIP(req)})
	return user, nil, nil
}

func (e *Engine) kcSealTokens(sub string, tok kcTokens) (hostapi.Row, error) {
	a, err := e.seal(tok.access, "kingschat:"+sub+":access")
	if err != nil {
		return nil, err
	}
	row := hostapi.Row{"accessToken": a, "accessTokenExpiresAt": millis(tok.expiresAt)}
	if tok.refresh != "" { // a refresh answer may keep the old refresh token
		if row["refreshToken"], err = e.seal(tok.refresh, "kingschat:"+sub+":refresh"); err != nil {
			return nil, err
		}
	}
	return row, nil
}

// ErrNoKingsChatAccount means the user has not signed in with KingsChat.
var ErrNoKingsChatAccount = errors.New("kingsauth: this user has no KingsChat account")

// KingsChatAccessToken returns a working KingsChat access token for a user,
// refreshing it first if it is about to expire. It is for the developer's
// own server code: no route returns it, and the refresh token never leaves
// the database. When KingsChat replaces the refresh token, the new one is
// saved. If the KingsChat session has ended, the error is a *KingsChatError
// with the code kingschat_reauth_required.
func (e *Engine) KingsChatAccessToken(ctx context.Context, userID string) (string, error) {
	if !e.cfg.KingsChat.Enabled {
		return "", errors.New("kingsauth: KingsChat is not configured")
	}
	e.kc.refreshMu.Lock()
	defer e.kc.refreshMu.Unlock()
	store := e.host.Store()
	account, err := store.FindOne(ctx, "account", hostapi.Where{"userId": userID, "providerId": kcID})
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
	tok, f := e.kcToken(ctx, map[string]string{"grant_type": "refresh_token", "refresh_token": refresh})
	if f != nil {
		return "", &KingsChatError{Code: f.code, Message: f.msg}
	}
	sealed, err := e.kcSealTokens(sub, tok)
	if err != nil {
		return "", err
	}
	sealed["updatedAt"] = millis(e.host.Now())
	if _, err := store.Update(ctx, "account", hostapi.Where{"id": rowString(account, "id")}, sealed); err != nil {
		return "", err
	}
	return tok.access, nil
}

// KingsChatError is a failure talking to KingsChat from server code.
type KingsChatError struct{ Code, Message string }

func (e *KingsChatError) Error() string { return e.Code + ": " + e.Message }
