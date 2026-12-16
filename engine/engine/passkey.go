package engine

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// PasskeyConfig turns on passkeys (WebAuthn).
type PasskeyConfig struct {
	Enabled bool `json:"enabled"`
	// RPID is the domain passkeys are bound to. Defaults to the baseURL's
	// host. It may be a parent domain (example.com for app.example.com) so
	// passkeys work across subdomains. Changing it later strands every
	// passkey already registered.
	RPID string `json:"rpId"`
	// RPName is shown by the browser when a passkey is created. Defaults
	// to the app name.
	RPName string `json:"rpName"`
	// UserVerification is "required" (the default: a PIN, fingerprint or
	// face check every time) or "preferred".
	UserVerification string `json:"userVerification"`
}

const (
	passkeyChallengeTTL = 5 * time.Minute
	maxPasskeysPerUser  = 25
)

func (e *Engine) checkPasskeyConfig() error {
	p := &e.cfg.Passkey
	if !p.Enabled {
		return nil
	}
	host := e.base.Hostname()
	if p.RPID == "" {
		p.RPID = host
	}
	p.RPID = strings.ToLower(p.RPID)
	if host != p.RPID && !strings.HasSuffix(host, "."+p.RPID) {
		return &ConfigError{"passkey.rpId", fmt.Sprintf("rpId must be your baseURL's host (%s) or a parent domain of it.", host)}
	}
	if p.RPName == "" {
		p.RPName = e.cfg.AppName
	}
	switch p.UserVerification {
	case "":
		p.UserVerification = "required"
	case "required", "preferred":
	default:
		return &ConfigError{"passkey.userVerification", `Use "required" or "preferred".`}
	}
	return nil
}

func unauthorized() Response {
	return errorResponse(401, "unauthorized", "Sign in first.")
}

// requireSession is for routes that act on the signed-in user.
func (e *Engine) requireSession(ctx context.Context, req Request) (hostapi.Row, hostapi.Row, *Response) {
	session, user, resp := e.currentSession(ctx, req)
	if resp != nil {
		return nil, nil, resp
	}
	if session == nil {
		r := unauthorized()
		return nil, nil, &r
	}
	return session, user, nil
}

func invalidPasskey(msg string) Response {
	if msg == "" {
		msg = "This passkey could not be verified. Try again."
	}
	return errorResponse(400, "invalid_passkey", msg)
}

// credentialJSON is PublicKeyCredential.toJSON() from the browser.
type credentialJSON struct {
	ID       string `json:"id"`
	RawID    string `json:"rawId"`
	Type     string `json:"type"`
	Response struct {
		ClientDataJSON    string   `json:"clientDataJSON"`
		AttestationObject string   `json:"attestationObject"`
		AuthenticatorData string   `json:"authenticatorData"`
		Signature         string   `json:"signature"`
		UserHandle        string   `json:"userHandle"`
		Transports        []string `json:"transports"`
	} `json:"response"`
}

// rawID returns the credential id, checking id and rawId agree.
func (c credentialJSON) rawID() ([]byte, bool) {
	raw, err := b64url(c.RawID)
	if err != nil || len(raw) == 0 || len(raw) > maxCredentialID || c.Type != "public-key" {
		return nil, false
	}
	if id, err := b64url(c.ID); err != nil || string(id) != string(raw) {
		return nil, false
	}
	return raw, true
}

func (e *Engine) userPasskeys(ctx context.Context, userID string) ([]hostapi.Row, error) {
	return e.host.Store().FindMany(ctx, "passkey", hostapi.Query{
		Where: hostapi.Where{"userId": userID}, OrderBy: "createdAt", Limit: maxPasskeysPerUser + 1,
	})
}

func publicPasskey(p hostapi.Row) map[string]any {
	var transports []string
	if t := rowString(p, "transports"); t != "" {
		transports = strings.Split(t, ",")
	}
	return map[string]any{
		"id": p["id"], "name": p["name"], "createdAt": p["createdAt"], "lastUsedAt": p["lastUsedAt"],
		"backedUp": p["backedUp"], "transports": transports,
	}
}

// ----- Registration -----

// POST /passkey/register/options: the signed-in user asks to add a passkey.
func (e *Engine) passkeyRegisterOptions(ctx context.Context, req Request) Response {
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowString(user, "id")
	existing, err := e.userPasskeys(ctx, userID)
	if err != nil {
		return e.storeError(err)
	}
	if len(existing) >= maxPasskeysPerUser {
		return errorResponse(400, "passkey_limit", fmt.Sprintf("You can have up to %d passkeys. Remove one first.", maxPasskeysPerUser))
	}
	challenge, err := e.issueToken(ctx, "passkey-register", "passkey-register:"+userID, passkeyChallengeTTL, map[string]string{"userId": userID})
	if err != nil {
		return e.storeError(err)
	}
	exclude := []map[string]any{}
	for _, p := range existing {
		exclude = append(exclude, map[string]any{"type": "public-key", "id": p["credentialId"], "transports": publicPasskey(p)["transports"]})
	}
	display := rowString(user, "name")
	if display == "" {
		display = rowString(user, "email")
	}
	// WebAuthn needs a non-empty account name; a person with no email gets
	// their display name, then their id.
	account := rowString(user, "email")
	if account == "" {
		account = display
	}
	if account == "" {
		account = userID
	}
	if display == "" {
		display = account
	}
	return jsonResponse(200, map[string]any{"options": map[string]any{
		"challenge": challenge,
		"rp":        map[string]any{"id": e.cfg.Passkey.RPID, "name": e.cfg.Passkey.RPName},
		"user":      map[string]any{"id": b64urlEncode([]byte(userID)), "name": account, "displayName": display},
		"pubKeyCredParams": []map[string]any{
			{"type": "public-key", "alg": algES256},
			{"type": "public-key", "alg": algRS256},
		},
		"timeout":     passkeyChallengeTTL.Milliseconds(),
		"attestation": "none",
		"authenticatorSelection": map[string]any{
			"residentKey": "required", "requireResidentKey": true, "userVerification": e.cfg.Passkey.UserVerification,
		},
		"excludeCredentials": exclude,
	}})
}

// POST /passkey/register/verify: checks the new credential and stores it.
func (e *Engine) passkeyRegisterVerify(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		Credential credentialJSON `json:"credential"`
		Name       string         `json:"name"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with credential and name.")
	}
	if utf8.RuneCountInString(body.Name) > 100 {
		return errorResponse(400, "invalid_name", "Use a passkey name of at most 100 characters.")
	}
	userID := rowString(user, "id")
	fail := func(err error) Response {
		e.host.Log("warn", "passkey registration refused", map[string]any{"userId": userID, "reason": err.Error()})
		return invalidPasskey("")
	}
	raw, ok := body.Credential.rawID()
	if !ok {
		return fail(fmt.Errorf("%w: bad credential id", errPasskey))
	}
	cdRaw, err1 := b64url(body.Credential.Response.ClientDataJSON)
	attRaw, err2 := b64url(body.Credential.Response.AttestationObject)
	if err1 != nil || err2 != nil {
		return fail(fmt.Errorf("%w: response is not base64url", errPasskey))
	}
	cd, err := e.parseClientData(cdRaw, "webauthn.create")
	if err != nil {
		return fail(err)
	}
	data, err := e.redeemToken(ctx, "passkey-register", cd.Challenge)
	if err != nil {
		return e.storeError(err)
	}
	if data == nil || data["userId"] != userID {
		return invalidPasskey("This passkey request has expired or was already used. Try again.")
	}
	att, _, err := cborDecode(attRaw)
	attMap, ok := att.(map[any]any)
	if err != nil || !ok {
		return fail(fmt.Errorf("%w: attestation object is not a CBOR map", errPasskey))
	}
	// KingsAuth asks for no attestation and does not trust any it gets:
	// which authenticator made the passkey is not checked.
	authRaw, _ := attMap["authData"].([]byte)
	ad, err := parseAuthenticatorData(authRaw, true)
	if err != nil {
		return fail(err)
	}
	if err := e.checkAuthenticatorData(ad); err != nil {
		return fail(err)
	}
	if string(ad.credentialID) != string(raw) {
		return fail(fmt.Errorf("%w: credential id differs from authenticator data", errPasskey))
	}
	alg, key, err := parseCOSEKey(ad.publicKey)
	if err != nil {
		return fail(err)
	}
	if err := e.checkPasskeyKey(ctx, key); err != nil {
		return fail(err)
	}
	credID := b64urlEncode(raw)
	store := e.host.Store()
	if other, err := store.FindOne(ctx, "passkey", hostapi.Where{"credentialId": credID}); err != nil {
		return e.storeError(err)
	} else if other != nil {
		return errorResponse(409, "passkey_exists", "This passkey is already registered.")
	}
	if n, err := store.Count(ctx, "passkey", hostapi.Where{"userId": userID}); err != nil {
		return e.storeError(err)
	} else if n >= maxPasskeysPerUser {
		return errorResponse(400, "passkey_limit", fmt.Sprintf("You can have up to %d passkeys. Remove one first.", maxPasskeysPerUser))
	}
	var transports []string
	for _, t := range body.Credential.Response.Transports {
		if len(t) <= 16 && len(transports) < 8 && !strings.ContainsAny(t, ",") {
			transports = append(transports, t)
		}
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		name = "Passkey"
	}
	id, _ := e.newID()
	now := e.host.Now()
	row, err := store.Create(ctx, "passkey", hostapi.Row{
		"id": id, "userId": userID, "credentialId": credID, "publicKey": b64urlEncode(ad.publicKey),
		"algorithm": float64(alg), "counter": float64(ad.signCount), "transports": strings.Join(transports, ","),
		"name": name, "aaguid": fmt.Sprintf("%x", ad.aaguid), "backedUp": ad.flags&flagBS != 0,
		"createdAt": millis(now),
	})
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "passkey.added", map[string]any{"passkeyId": id, "ip": clientIP(req)})
	e.securityNotice(ctx, user, securityNoticePasskey)
	return jsonResponse(200, map[string]any{"passkey": publicPasskey(row)})
}

// ----- Sign-in -----

// POST /passkey/authenticate/options: anyone may ask; the passkey itself
// tells KingsAuth who is signing in.
func (e *Engine) passkeyAuthenticateOptions(ctx context.Context, req Request) Response {
	if r := e.limit(ctx, req, "sign-in", ""); r != nil {
		return *r
	}
	challenge, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	// One row per challenge, so sign-in can be open in several tabs.
	if err := e.storeVerification(ctx, "passkey-auth:"+e.keyedHash("passkey-auth-id", challenge),
		e.keyedHash("passkey-auth", challenge), passkeyChallengeTTL, nil); err != nil {
		return e.storeError(err)
	}
	return jsonResponse(200, map[string]any{"options": map[string]any{
		"challenge":        challenge,
		"rpId":             e.cfg.Passkey.RPID,
		"timeout":          passkeyChallengeTTL.Milliseconds(),
		"userVerification": e.cfg.Passkey.UserVerification,
		"allowCredentials": []any{},
	}})
}

// verifyPasskeyAssertion checks a sign-in assertion against a challenge
// of the given purpose and returns the passkey and its user.
// wantUser, when set, is the only user whose passkey is accepted (for a
// second step or a step-up); the challenge must have been issued to them.
func (e *Engine) verifyPasskeyAssertion(ctx context.Context, req Request, cred credentialJSON, purpose, wantUser string) (hostapi.Row, hostapi.Row, *Response) {
	fail := func(err error) (hostapi.Row, hostapi.Row, *Response) {
		e.host.Log("warn", "passkey sign-in refused", map[string]any{"reason": err.Error()})
		r := invalidPasskey("")
		return nil, nil, &r
	}
	raw, ok := cred.rawID()
	if !ok {
		return fail(fmt.Errorf("%w: bad credential id", errPasskey))
	}
	cdRaw, err1 := b64url(cred.Response.ClientDataJSON)
	adRaw, err2 := b64url(cred.Response.AuthenticatorData)
	sig, err3 := b64url(cred.Response.Signature)
	if err1 != nil || err2 != nil || err3 != nil {
		return fail(fmt.Errorf("%w: response is not base64url", errPasskey))
	}
	cd, err := e.parseClientData(cdRaw, "webauthn.get")
	if err != nil {
		return fail(err)
	}
	if data, err := e.redeemToken(ctx, purpose, cd.Challenge); err != nil {
		r := e.storeError(err)
		return nil, nil, &r
	} else if data == nil || data["userId"] != wantUser {
		r := invalidPasskey("This passkey request has expired or was already used. Try again.")
		return nil, nil, &r
	}
	ad, err := parseAuthenticatorData(adRaw, false)
	if err != nil {
		return fail(err)
	}
	if err := e.checkAuthenticatorData(ad); err != nil {
		return fail(err)
	}
	store := e.host.Store()
	pk, err := store.FindOne(ctx, "passkey", hostapi.Where{"credentialId": b64urlEncode(raw)})
	if err != nil {
		r := e.storeError(err)
		return nil, nil, &r
	}
	if pk == nil {
		r := errorResponse(400, "unknown_passkey", "This passkey is not registered here. Sign in another way, then add it.")
		return nil, nil, &r
	}
	if wantUser != "" && rowString(pk, "userId") != wantUser {
		return fail(fmt.Errorf("%w: passkey belongs to another user", errPasskey))
	}
	if cred.Response.UserHandle != "" {
		if h, err := b64url(cred.Response.UserHandle); err != nil || string(h) != rowString(pk, "userId") {
			return fail(fmt.Errorf("%w: user handle does not match the passkey", errPasskey))
		}
	}
	keyRaw, err := b64url(rowString(pk, "publicKey"))
	if err != nil {
		return fail(fmt.Errorf("%w: stored key is damaged", errPasskey))
	}
	alg, key, err := parseCOSEKey(keyRaw)
	if err != nil || float64(alg) != pk["algorithm"] {
		return fail(fmt.Errorf("%w: stored key is damaged", errPasskey))
	}
	if err := e.verifyAssertion(ctx, key, adRaw, cdRaw, sig); err != nil {
		return fail(err)
	}
	// The signature counter must grow, unless the authenticator does not
	// keep one (both zero). A counter that goes back suggests a cloned key.
	stored, _ := pk["counter"].(float64)
	if (ad.signCount != 0 || stored != 0) && float64(ad.signCount) <= stored {
		e.audit(ctx, rowString(pk, "userId"), "passkey.counter_mismatch", map[string]any{
			"passkeyId": pk["id"], "stored": stored, "received": ad.signCount, "ip": clientIP(req),
		})
		return fail(fmt.Errorf("%w: signature counter went from %.0f to %d", errPasskey, stored, ad.signCount))
	}
	user, err := store.FindOne(ctx, "user", hostapi.Where{"id": rowString(pk, "userId")})
	if err != nil {
		r := e.storeError(err)
		return nil, nil, &r
	}
	if user == nil {
		return fail(fmt.Errorf("%w: passkey has no user", errPasskey))
	}
	if _, err := store.Update(ctx, "passkey", hostapi.Where{"id": pk["id"]}, hostapi.Row{
		"counter": float64(ad.signCount), "lastUsedAt": millis(e.host.Now()), "backedUp": ad.flags&flagBS != 0,
	}); err != nil {
		r := e.storeError(err)
		return nil, nil, &r
	}
	return pk, user, nil
}

// POST /passkey/authenticate/verify: signs in with a passkey.
func (e *Engine) passkeyAuthenticateVerify(ctx context.Context, req Request) Response {
	var body struct {
		Credential credentialJSON `json:"credential"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with credential.")
	}
	if r := e.limit(ctx, req, "sign-in", ""); r != nil {
		return *r
	}
	_, user, r := e.verifyPasskeyAssertion(ctx, req, body.Credential, "passkey-auth", "")
	if r != nil {
		return *r
	}
	return e.startSession(ctx, req, user, 200, "passkey")
}

// passkeyRequestOptions starts a passkey check for one known user (a second
// step or a step-up), listing only their passkeys.
func (e *Engine) passkeyRequestOptions(ctx context.Context, purpose, identifier, userID string) Response {
	passkeys, err := e.userPasskeys(ctx, userID)
	if err != nil {
		return e.storeError(err)
	}
	if len(passkeys) == 0 {
		return errorResponse(400, "unknown_passkey", "This account has no passkeys.")
	}
	challenge, err := e.issueToken(ctx, purpose, identifier, passkeyChallengeTTL, map[string]string{"userId": userID})
	if err != nil {
		return e.storeError(err)
	}
	allow := []map[string]any{}
	for _, p := range passkeys {
		allow = append(allow, map[string]any{"type": "public-key", "id": p["credentialId"], "transports": publicPasskey(p)["transports"]})
	}
	return jsonResponse(200, map[string]any{"options": map[string]any{
		"challenge": challenge, "rpId": e.cfg.Passkey.RPID, "timeout": passkeyChallengeTTL.Milliseconds(),
		"userVerification": e.cfg.Passkey.UserVerification, "allowCredentials": allow,
	}})
}

// ----- Managing passkeys -----

// GET /passkeys
func (e *Engine) listPasskeys(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	rows, err := e.userPasskeys(ctx, rowString(user, "id"))
	if err != nil {
		return e.storeError(err)
	}
	out := []map[string]any{}
	for _, p := range rows {
		out = append(out, publicPasskey(p))
	}
	return jsonResponse(200, map[string]any{"passkeys": out})
}

// POST /passkey/rename and /passkey/delete act only on the user's own.
func (e *Engine) ownPasskey(ctx context.Context, req Request, body any, id func() string) (hostapi.Row, hostapi.Row, *Response) {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return nil, nil, r
	}
	if !decodeBody(req, body) || id() == "" {
		r := errorResponse(400, "bad_request", "Send JSON with the passkey's id.")
		return nil, nil, &r
	}
	pk, err := e.host.Store().FindOne(ctx, "passkey", hostapi.Where{"id": id(), "userId": rowString(user, "id")})
	if err != nil {
		r := e.storeError(err)
		return nil, nil, &r
	}
	if pk == nil {
		r := errorResponse(404, "not_found", "No passkey with this id.")
		return nil, nil, &r
	}
	return pk, user, nil
}

func (e *Engine) renamePasskey(ctx context.Context, req Request) Response {
	var body struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	pk, _, r := e.ownPasskey(ctx, req, &body, func() string { return body.ID })
	if r != nil {
		return *r
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || utf8.RuneCountInString(name) > 100 {
		return errorResponse(400, "invalid_name", "Use a passkey name of 1 to 100 characters.")
	}
	row, err := e.host.Store().Update(ctx, "passkey", hostapi.Where{"id": pk["id"]}, hostapi.Row{"name": name})
	if err != nil {
		return e.storeError(err)
	}
	return jsonResponse(200, map[string]any{"passkey": publicPasskey(row)})
}

func (e *Engine) deletePasskey(ctx context.Context, req Request) Response {
	var body struct {
		ID string `json:"id"`
	}
	if _, _, r := e.requireStepUp(ctx, req); r != nil {
		return *r
	}
	pk, user, r := e.ownPasskey(ctx, req, &body, func() string { return body.ID })
	if r != nil {
		return *r
	}
	if err := e.host.Store().Delete(ctx, "passkey", hostapi.Where{"id": pk["id"]}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, rowString(user, "id"), "passkey.removed", map[string]any{"passkeyId": pk["id"], "ip": clientIP(req)})
	return jsonResponse(200, map[string]any{"status": "deleted"})
}

// passkeyRoute dispatches the passkey routes; ok is false for other paths.
func (e *Engine) passkeyRoute(ctx context.Context, req Request, method, route string) (Response, bool) {
	switch {
	case method == "POST" && route == "/passkey/register/options":
		return e.passkeyRegisterOptions(ctx, req), true
	case method == "POST" && route == "/passkey/register/verify":
		return e.passkeyRegisterVerify(ctx, req), true
	case method == "POST" && route == "/passkey/authenticate/options":
		return e.passkeyAuthenticateOptions(ctx, req), true
	case method == "POST" && route == "/passkey/authenticate/verify":
		return e.passkeyAuthenticateVerify(ctx, req), true
	case method == "GET" && route == "/passkeys":
		return e.listPasskeys(ctx, req), true
	case method == "POST" && route == "/passkey/rename":
		return e.renamePasskey(ctx, req), true
	case method == "POST" && route == "/passkey/delete":
		return e.deletePasskey(ctx, req), true
	}
	return Response{}, false
}
