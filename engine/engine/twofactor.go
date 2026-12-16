package engine

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// TwoFactorConfig turns on two-step verification: after a password, email
// code, magic link or OAuth sign-in, people who set it up also give a code
// from an authenticator app, a backup code or a passkey. A passkey sign-in
// already proves two things (the device and the fingerprint, face or PIN),
// so it needs no second step.
type TwoFactorConfig struct {
	Enabled bool `json:"enabled"`
	// Issuer names the app in authenticator apps. Defaults to the app name.
	Issuer string `json:"issuer"`
	// Page is where sign-ins that end in a redirect (magic links, OAuth)
	// send people for their second step. Defaults to "/two-factor".
	Page string `json:"page"`
}

const (
	twoFactorPendingTTL      = 5 * time.Minute
	twoFactorMaxAttempts     = 5
	twoFactorCookie          = "kingsauth.two_factor"
	backupCodeCount          = 10
	defaultStepUpSeconds     = 10 * 60
	backupCodeAlphabet       = "0123456789abcdefghjkmnpqrstvwxyz" // Crockford base32
	securityNoticeEnabled    = "two_factor_enabled"
	securityNoticeDisabled   = "two_factor_disabled"
	securityNoticeNewBackups = "backup_codes_replaced"
	securityNoticePasskey    = "passkey_added"
)

func (e *Engine) checkTwoFactorConfig() error {
	if e.cfg.StepUpSeconds <= 0 {
		e.cfg.StepUpSeconds = defaultStepUpSeconds
	}
	t := &e.cfg.TwoFactor
	if t.Issuer == "" {
		t.Issuer = e.cfg.AppName
	}
	page, ok := e.safeRedirect(t.Page, "/two-factor")
	if !ok {
		return &ConfigError{"twoFactor.page", "Use a path on your site, such as /two-factor."}
	}
	t.Page = page
	return nil
}

// ----- Signing in -----

// signIn finishes a first step. With two-step verification on for this
// user it stops short of a session and asks for the second step; callback
// is where a redirect sign-in should land ("" answers with JSON).
func (e *Engine) signIn(ctx context.Context, req Request, user hostapi.Row, method, callback string) Response {
	if e.banned(user) {
		e.audit(ctx, rowString(user, "id"), "sign_in.banned", map[string]any{"method": method, "ip": clientIP(req)})
		return bannedResponse()
	}
	if e.cfg.TwoFactor.Enabled {
		tf, err := e.twoFactorRow(ctx, rowString(user, "id"))
		if err != nil {
			return e.storeError(err)
		}
		if tf != nil && tf["totpEnabled"] == true {
			return e.startTwoFactor(ctx, req, user, method, callback)
		}
	}
	if callback == "" {
		return e.startSession(ctx, req, user, 200, method)
	}
	resp := e.startSession(ctx, req, user, 302, method)
	if resp.Status == 302 {
		resp.Headers["location"] = callback
		delete(resp.Headers, "content-type")
		resp.Body = ""
	}
	return resp
}

func (e *Engine) twoFactorRow(ctx context.Context, userID string) (hostapi.Row, error) {
	return e.host.Store().FindOne(ctx, "two_factor", hostapi.Where{"userId": userID})
}

func (e *Engine) pendingCookie(value string, maxAge int) string {
	parts := []string{twoFactorCookie + "=" + value, "Path=" + e.cfg.BasePath, "HttpOnly", "SameSite=Lax", fmt.Sprintf("Max-Age=%d", max(maxAge, 0))}
	if e.secure {
		parts = append(parts, "Secure")
	}
	return strings.Join(parts, "; ")
}

func (e *Engine) secondFactorMethods(ctx context.Context, userID string) []string {
	methods := []string{"totp", "backup_code"}
	if e.cfg.Passkey.Enabled {
		if n, err := e.host.Store().Count(ctx, "passkey", hostapi.Where{"userId": userID}); err == nil && n > 0 {
			methods = append(methods, "passkey")
		}
	}
	return methods
}

func (e *Engine) startTwoFactor(ctx context.Context, req Request, user hostapi.Row, method, callback string) Response {
	token, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	userID := rowString(user, "id")
	if err := e.storeVerification(ctx, "2fa-pending:"+e.keyedHash("2fa-pending-id", token), e.keyedHash("2fa-pending", token),
		twoFactorPendingTTL, map[string]string{"userId": userID, "method": method, "callbackURL": callback}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "sign_in.two_factor_required", map[string]any{"method": method, "ip": clientIP(req)})
	var r Response
	if callback != "" {
		r = redirect(withQuery(e.cfg.TwoFactor.Page, "callbackURL", callback))
	} else {
		r = jsonResponse(200, map[string]any{"twoFactorRequired": true, "methods": e.secondFactorMethods(ctx, userID)})
	}
	r.Cookies = []string{e.pendingCookie(token, int(twoFactorPendingTTL.Seconds()))}
	return r
}

// pendingTwoFactor reads the browser's pending sign-in without using it up.
func (e *Engine) pendingTwoFactor(ctx context.Context, req Request) (string, hostapi.Row, *Response) {
	token := cookieValue(header(req, "cookie"), twoFactorCookie)
	expired := func() (string, hostapi.Row, *Response) {
		r := errorResponse(400, "two_factor_expired", "This sign-in has expired. Sign in again.")
		r.Cookies = []string{e.pendingCookie("", -1)}
		return "", nil, &r
	}
	if token == "" || len(token) > 128 {
		return expired()
	}
	row, err := e.host.Store().FindOne(ctx, "verification", hostapi.Where{"value": e.keyedHash("2fa-pending", token)})
	if err != nil {
		r := e.storeError(err)
		return "", nil, &r
	}
	if row == nil || !strings.HasPrefix(rowString(row, "identifier"), "2fa-pending:") || e.host.Now().After(rowTime(row, "expiresAt")) {
		return expired()
	}
	return token, row, nil
}

// wrongSecondFactor counts a failed try; the fifth ends the sign-in.
func (e *Engine) wrongSecondFactor(ctx context.Context, token string, pending hostapi.Row, userID string) Response {
	e.failed(ctx, "sign-in", userID)
	row, err := e.host.Store().Increment(ctx, "rate_limit", e.keyedHash("2fa-attempts", token), "count",
		hostapi.Row{"expiresAt": pending["expiresAt"]})
	if err == nil {
		if n, _ := row["count"].(float64); n >= twoFactorMaxAttempts {
			_ = e.host.Store().Delete(ctx, "verification", hostapi.Where{"id": pending["id"]})
			r := errorResponse(429, "too_many_attempts", "Too many wrong codes. Sign in again.")
			r.Cookies = []string{e.pendingCookie("", -1)}
			return r
		}
	}
	return errorResponse(400, "invalid_two_factor_code", "That code is not right. Try again.")
}

// finishTwoFactor spends the pending sign-in and starts the session.
func (e *Engine) finishTwoFactor(ctx context.Context, req Request, pending hostapi.Row, second string) Response {
	row, err := e.host.Store().Consume(ctx, "verification", hostapi.Where{"id": pending["id"]})
	if err != nil {
		return e.storeError(err)
	}
	if row == nil {
		r := errorResponse(400, "two_factor_expired", "This sign-in has expired. Sign in again.")
		r.Cookies = []string{e.pendingCookie("", -1)}
		return r
	}
	data := rowData(row)
	user, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": data["userId"]})
	if err != nil {
		return e.storeError(err)
	}
	if user == nil {
		return errorResponse(400, "two_factor_expired", "This sign-in has expired. Sign in again.")
	}
	resp := e.startSession(ctx, req, user, 200, data["method"]+"+"+second)
	if resp.Status != 200 {
		return resp
	}
	body := map[string]any{"user": publicUser(user)}
	if data["callbackURL"] != "" {
		body["callbackURL"] = data["callbackURL"]
	}
	out := jsonResponse(200, body)
	out.Headers["set-cookie"] = resp.Headers["set-cookie"]
	out.Cookies = []string{e.pendingCookie("", -1)}
	return out
}

// checkSecondFactor checks a TOTP code or a backup code for the user.
// It returns the method used, or "" when neither is right.
func (e *Engine) checkSecondFactor(ctx context.Context, userID, code, backupCode string) (string, error) {
	store := e.host.Store()
	if backupCode != "" {
		norm := normalizeBackupCode(backupCode)
		if len(norm) != 10 {
			return "", nil
		}
		row, err := store.Consume(ctx, "backup_code", hostapi.Where{"userId": userID, "codeHash": e.keyedHash("backup-code", userID+":"+norm)})
		if err != nil || row == nil {
			return "", err
		}
		left, _ := store.Count(ctx, "backup_code", hostapi.Where{"userId": userID})
		e.audit(ctx, userID, "two_factor.backup_code_used", map[string]any{"remaining": left})
		return "backup_code", nil
	}
	if code == "" {
		return "", nil
	}
	tf, err := e.twoFactorRow(ctx, userID)
	if err != nil || tf == nil || tf["totpEnabled"] != true {
		return "", err
	}
	secret, err := e.openTOTP(userID, rowString(tf, "totpSecret"))
	if err != nil {
		e.host.Log("error", err.Error(), map[string]any{"userId": userID})
		return "", nil
	}
	last, _ := tf["totpLastStep"].(float64)
	step, ok := totpMatch(secret, code, e.host.Now(), int64(last))
	if !ok {
		return "", nil
	}
	// Two requests racing with the same code: only the first may win.
	marker, err := store.Increment(ctx, "rate_limit", e.keyedHash("totp-step", fmt.Sprintf("%s:%d", userID, step)), "count",
		hostapi.Row{"expiresAt": float64((step + totpSkew + 2) * totpPeriod * 1000)})
	if err != nil {
		return "", err
	}
	if n, _ := marker["count"].(float64); n > 1 {
		return "", nil
	}
	if _, err := store.Update(ctx, "two_factor", hostapi.Where{"id": tf["id"]}, hostapi.Row{"totpLastStep": float64(step)}); err != nil {
		return "", err
	}
	return "totp", nil
}

// POST /two-factor/verify: the second step, with a TOTP or backup code.
func (e *Engine) verifyTwoFactor(ctx context.Context, req Request) Response {
	var body struct {
		Code       string `json:"code"`
		BackupCode string `json:"backupCode"`
	}
	if !decodeBody(req, &body) || (body.Code == "") == (body.BackupCode == "") {
		return errorResponse(400, "bad_request", "Send JSON with code or backupCode.")
	}
	token, pending, r := e.pendingTwoFactor(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowData(pending)["userId"]
	if r := e.limit(ctx, req, "sign-in", userID); r != nil {
		return *r
	}
	method, err := e.checkSecondFactor(ctx, userID, body.Code, body.BackupCode)
	if err != nil {
		return e.storeError(err)
	}
	if method == "" {
		return e.wrongSecondFactor(ctx, token, pending, userID)
	}
	return e.finishTwoFactor(ctx, req, pending, method)
}

// POST /two-factor/passkey/options and /verify: a passkey as the second step.
func (e *Engine) twoFactorPasskeyOptions(ctx context.Context, req Request) Response {
	token, pending, r := e.pendingTwoFactor(ctx, req)
	if r != nil {
		return *r
	}
	return e.passkeyRequestOptions(ctx, "passkey-2fa", "passkey-2fa:"+e.keyedHash("2fa-pending-id", token), rowData(pending)["userId"])
}

func (e *Engine) twoFactorPasskeyVerify(ctx context.Context, req Request) Response {
	var body struct {
		Credential credentialJSON `json:"credential"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with credential.")
	}
	_, pending, r := e.pendingTwoFactor(ctx, req)
	if r != nil {
		return *r
	}
	if _, _, r := e.verifyPasskeyAssertion(ctx, req, body.Credential, "passkey-2fa", rowData(pending)["userId"]); r != nil {
		return *r
	}
	return e.finishTwoFactor(ctx, req, pending, "passkey")
}

// ----- Setting it up -----

func normalizeBackupCode(s string) string {
	s = strings.ToLower(s)
	s = strings.NewReplacer("-", "", " ", "", "o", "0", "i", "1", "l", "1").Replace(s)
	for _, c := range s {
		if !strings.ContainsRune(backupCodeAlphabet, c) {
			return ""
		}
	}
	return s
}

// newBackupCodes replaces the user's backup codes and returns the new ones.
// They are shown once; only keyed hashes are kept.
func (e *Engine) newBackupCodes(ctx context.Context, userID string) ([]string, error) {
	store := e.host.Store()
	if err := store.Delete(ctx, "backup_code", hostapi.Where{"userId": userID}); err != nil {
		return nil, err
	}
	codes := make([]string, 0, backupCodeCount)
	now := millis(e.host.Now())
	for range backupCodeCount {
		b, err := e.host.RandomBytes(10)
		if err != nil {
			return nil, err
		}
		var sb strings.Builder
		for i, x := range b {
			if i == 5 {
				sb.WriteByte('-')
			}
			sb.WriteByte(backupCodeAlphabet[x&31]) // 32 letters: every code equally likely
		}
		code := sb.String()
		id, _ := e.newID()
		if _, err := store.Create(ctx, "backup_code", hostapi.Row{
			"id": id, "userId": userID, "codeHash": e.keyedHash("backup-code", userID+":"+normalizeBackupCode(code)), "createdAt": now,
		}); err != nil {
			return nil, err
		}
		codes = append(codes, code)
	}
	return codes, nil
}

func (e *Engine) securityNotice(ctx context.Context, user hostapi.Row, event string) {
	if !e.cfg.Mailer {
		return
	}
	what := map[string]string{
		securityNoticeEnabled:    "Two-step verification was turned on for your account.",
		securityNoticeDisabled:   "Two-step verification was turned off for your account.",
		securityNoticePasskey:    "A new passkey was added to your account.",
		securityNoticeNewBackups: "New backup codes were made for your account. The old ones no longer work.",
		securityNoticeLinked:     "Another sign-in account was connected to your account.",
		securityNoticeUnlinked:   "A sign-in account was disconnected from your account.",
	}[event]
	if what == "" {
		what = "A security setting on your account was changed."
	}
	e.sendMail(ctx, hostapi.Message{
		To: rowString(user, "email"), Kind: "security-notice", Data: map[string]string{"event": event},
		Subject: "A change to your " + e.cfg.AppName + " account",
		Text:    what + "\n\nIf this was you, there is nothing to do. If it was not, reset your password straight away.\n",
	})
}

// GET /two-factor
func (e *Engine) twoFactorStatus(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowString(user, "id")
	tf, err := e.twoFactorRow(ctx, userID)
	if err != nil {
		return e.storeError(err)
	}
	left, err := e.host.Store().Count(ctx, "backup_code", hostapi.Where{"userId": userID})
	if err != nil {
		return e.storeError(err)
	}
	passkeys := 0
	if e.cfg.Passkey.Enabled {
		passkeys, _ = e.host.Store().Count(ctx, "passkey", hostapi.Where{"userId": userID})
	}
	return jsonResponse(200, map[string]any{
		"enabled": tf != nil && tf["totpEnabled"] == true, "backupCodesLeft": left, "passkeys": passkeys,
	})
}

// POST /two-factor/totp/setup: makes a new secret for the authenticator app.
func (e *Engine) setupTOTP(ctx context.Context, req Request) Response {
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowString(user, "id")
	store := e.host.Store()
	tf, err := e.twoFactorRow(ctx, userID)
	if err != nil {
		return e.storeError(err)
	}
	if tf != nil && tf["totpEnabled"] == true {
		return errorResponse(409, "two_factor_enabled", "Two-step verification is already on. Turn it off first to use a new app.")
	}
	secret, err := e.host.RandomBytes(totpSecretLen)
	if err != nil {
		return e.storeError(err)
	}
	sealed, err := e.sealTOTP(userID, secret)
	if err != nil {
		return e.storeError(err)
	}
	now := millis(e.host.Now())
	if tf != nil {
		_, err = store.Update(ctx, "two_factor", hostapi.Where{"id": tf["id"]}, hostapi.Row{"totpSecret": sealed, "totpLastStep": float64(0), "updatedAt": now})
	} else {
		id, _ := e.newID()
		_, err = store.Create(ctx, "two_factor", hostapi.Row{
			"id": id, "userId": userID, "totpSecret": sealed, "totpEnabled": false, "totpLastStep": float64(0), "createdAt": now, "updatedAt": now,
		})
	}
	if err != nil {
		return e.storeError(err)
	}
	return jsonResponse(200, map[string]any{
		"secret": base32NoPad.EncodeToString(secret),
		"uri":    totpURI(e.cfg.TwoFactor.Issuer, firstNonEmpty(rowString(user, "email"), rowString(user, "name"), rowString(user, "id")), secret),
	})
}

// POST /two-factor/totp/enable: the first code from the app turns it on.
func (e *Engine) enableTOTP(ctx context.Context, req Request) Response {
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		Code string `json:"code"`
	}
	if !decodeBody(req, &body) || body.Code == "" {
		return errorResponse(400, "bad_request", "Send JSON with code.")
	}
	userID := rowString(user, "id")
	if r := e.limit(ctx, req, "sign-in", userID); r != nil {
		return *r
	}
	tf, err := e.twoFactorRow(ctx, userID)
	if err != nil {
		return e.storeError(err)
	}
	if tf == nil {
		return errorResponse(400, "two_factor_not_set_up", "Start with /two-factor/totp/setup.")
	}
	if tf["totpEnabled"] == true {
		return errorResponse(409, "two_factor_enabled", "Two-step verification is already on.")
	}
	secret, err := e.openTOTP(userID, rowString(tf, "totpSecret"))
	if err != nil {
		return errorResponse(400, "two_factor_not_set_up", "Start again with /two-factor/totp/setup.")
	}
	step, ok := totpMatch(secret, body.Code, e.host.Now(), 0)
	if !ok {
		e.failed(ctx, "sign-in", userID)
		return errorResponse(400, "invalid_two_factor_code", "That code is not right. Check the time on your device and try again.")
	}
	if _, err := e.host.Store().Update(ctx, "two_factor", hostapi.Where{"id": tf["id"]}, hostapi.Row{
		"totpEnabled": true, "totpLastStep": float64(step), "updatedAt": millis(e.host.Now()),
	}); err != nil {
		return e.storeError(err)
	}
	codes, err := e.newBackupCodes(ctx, userID)
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "two_factor.enabled", map[string]any{"ip": clientIP(req)})
	e.securityNotice(ctx, user, securityNoticeEnabled)
	return jsonResponse(200, map[string]any{"status": "enabled", "backupCodes": codes})
}

// POST /two-factor/disable
func (e *Engine) disableTwoFactor(ctx context.Context, req Request) Response {
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowString(user, "id")
	store := e.host.Store()
	if err := store.Delete(ctx, "two_factor", hostapi.Where{"userId": userID}); err != nil && err != hostapi.ErrNotFound {
		return e.storeError(err)
	}
	if err := store.Delete(ctx, "backup_code", hostapi.Where{"userId": userID}); err != nil && err != hostapi.ErrNotFound {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "two_factor.disabled", map[string]any{"ip": clientIP(req)})
	e.securityNotice(ctx, user, securityNoticeDisabled)
	return jsonResponse(200, map[string]any{"status": "disabled"})
}

// POST /two-factor/backup-codes: a fresh set; the old ones stop working.
func (e *Engine) regenerateBackupCodes(ctx context.Context, req Request) Response {
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowString(user, "id")
	tf, err := e.twoFactorRow(ctx, userID)
	if err != nil {
		return e.storeError(err)
	}
	if tf == nil || tf["totpEnabled"] != true {
		return errorResponse(400, "two_factor_not_set_up", "Turn on two-step verification first.")
	}
	codes, err := e.newBackupCodes(ctx, userID)
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "two_factor.backup_codes_replaced", map[string]any{"ip": clientIP(req)})
	e.securityNotice(ctx, user, securityNoticeNewBackups)
	return jsonResponse(200, map[string]any{"backupCodes": codes})
}

// ----- Step-up -----

func (e *Engine) stepUpFresh(session hostapi.Row) bool {
	at, ok := session["stepUpAt"].(float64)
	return ok && e.host.Now().Sub(time.UnixMilli(int64(at))) <= time.Duration(e.cfg.StepUpSeconds)*time.Second
}

// requireStepUp is for sensitive actions: the session must have proved
// who it is recently (at sign-in or with POST /step-up).
func (e *Engine) requireStepUp(ctx context.Context, req Request) (hostapi.Row, hostapi.Row, *Response) {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return nil, nil, r
	}
	if !e.stepUpFresh(session) {
		r := errorResponse(403, "step_up_required", "Confirm it's you first: enter your password, a code or use a passkey.")
		return nil, nil, &r
	}
	return session, user, nil
}

func (e *Engine) markStepUp(ctx context.Context, req Request, session hostapi.Row, method string) Response {
	now := e.host.Now()
	if _, err := e.host.Store().Update(ctx, "session", hostapi.Where{"id": session["id"]}, hostapi.Row{"stepUpAt": millis(now)}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, rowString(session, "userId"), "session.step_up", map[string]any{"method": method, "ip": clientIP(req)})
	e.sentinelCleared(ctx, req, session)
	return jsonResponse(200, map[string]any{
		"status": "verified", "stepUpExpiresAt": millis(now.Add(time.Duration(e.cfg.StepUpSeconds) * time.Second)),
	})
}

// POST /step-up: confirm with a password, a TOTP code or a backup code.
func (e *Engine) stepUp(ctx context.Context, req Request) Response {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		Password   string `json:"password"`
		Code       string `json:"code"`
		BackupCode string `json:"backupCode"`
	}
	given := 0
	if decodeBody(req, &body) {
		for _, s := range []string{body.Password, body.Code, body.BackupCode} {
			if s != "" {
				given++
			}
		}
	}
	if given != 1 {
		return errorResponse(400, "bad_request", "Send JSON with one of password, code or backupCode.")
	}
	userID := rowString(user, "id")
	if r := e.limit(ctx, req, "sign-in", userID); r != nil {
		return *r
	}
	if body.Password != "" {
		account, err := e.host.Store().FindOne(ctx, "account", hostapi.Where{"userId": userID, "providerId": "credential"})
		if err != nil {
			return e.storeError(err)
		}
		hash := rowString(account, "passwordHash")
		if hash == "" {
			return errorResponse(400, "no_password", "This account has no password. Use a code or a passkey.")
		}
		res, err := e.host.Passwords().Verify(ctx, hash, body.Password)
		if err != nil {
			return e.storeError(err)
		}
		if !res.Match {
			e.failed(ctx, "sign-in", userID)
			return errorResponse(401, "invalid_credentials", "That password is not right.")
		}
		return e.markStepUp(ctx, req, session, "password")
	}
	if !e.cfg.TwoFactor.Enabled {
		return errorResponse(400, "bad_request", "Two-step verification is not turned on; confirm with your password or a passkey.")
	}
	method, err := e.checkSecondFactor(ctx, userID, body.Code, body.BackupCode)
	if err != nil {
		return e.storeError(err)
	}
	if method == "" {
		e.failed(ctx, "sign-in", userID)
		return errorResponse(400, "invalid_two_factor_code", "That code is not right. Try again.")
	}
	return e.markStepUp(ctx, req, session, method)
}

// POST /step-up/passkey/options and /verify: confirm with a passkey.
func (e *Engine) stepUpPasskeyOptions(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowString(user, "id")
	return e.passkeyRequestOptions(ctx, "passkey-stepup", "passkey-stepup:"+userID, userID)
}

func (e *Engine) stepUpPasskeyVerify(ctx context.Context, req Request) Response {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		Credential credentialJSON `json:"credential"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with credential.")
	}
	if r := e.limit(ctx, req, "sign-in", rowString(user, "id")); r != nil {
		return *r
	}
	if _, _, r := e.verifyPasskeyAssertion(ctx, req, body.Credential, "passkey-stepup", rowString(user, "id")); r != nil {
		return *r
	}
	return e.markStepUp(ctx, req, session, "passkey")
}

func (e *Engine) twoFactorRoute(ctx context.Context, req Request, method, route string) (Response, bool) {
	switch {
	case method == "POST" && route == "/step-up":
		return e.stepUp(ctx, req), true
	case method == "POST" && route == "/step-up/passkey/options" && e.cfg.Passkey.Enabled:
		return e.stepUpPasskeyOptions(ctx, req), true
	case method == "POST" && route == "/step-up/passkey/verify" && e.cfg.Passkey.Enabled:
		return e.stepUpPasskeyVerify(ctx, req), true
	}
	if !e.cfg.TwoFactor.Enabled {
		return Response{}, false
	}
	switch {
	case method == "GET" && route == "/two-factor":
		return e.twoFactorStatus(ctx, req), true
	case method == "POST" && route == "/two-factor/totp/setup":
		return e.setupTOTP(ctx, req), true
	case method == "POST" && route == "/two-factor/totp/enable":
		return e.enableTOTP(ctx, req), true
	case method == "POST" && route == "/two-factor/disable":
		return e.disableTwoFactor(ctx, req), true
	case method == "POST" && route == "/two-factor/backup-codes":
		return e.regenerateBackupCodes(ctx, req), true
	case method == "POST" && route == "/two-factor/verify":
		return e.verifyTwoFactor(ctx, req), true
	case method == "POST" && route == "/two-factor/passkey/options" && e.cfg.Passkey.Enabled:
		return e.twoFactorPasskeyOptions(ctx, req), true
	case method == "POST" && route == "/two-factor/passkey/verify" && e.cfg.Passkey.Enabled:
		return e.twoFactorPasskeyVerify(ctx, req), true
	}
	return Response{}, false
}
