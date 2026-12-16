package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Lifetimes and limits for codes and links.
const (
	otpTTL           = 5 * time.Minute
	otpMaxAttempts   = 3
	magicLinkTTL     = 15 * time.Minute
	verifyEmailTTL   = 24 * time.Hour
	passwordResetTTL = time.Hour
)

// codeTTL and codeAttempts are what emailOTP.expiresInSeconds and
// emailOTP.attempts say, or the defaults: 5 minutes and 3 tries.
func (e *Engine) codeTTL() time.Duration {
	if s := e.cfg.EmailOTP.ExpiresInSeconds; s > 0 {
		return time.Duration(s) * time.Second
	}
	return otpTTL
}

func (e *Engine) codeAttempts() float64 {
	if n := e.cfg.EmailOTP.Attempts; n > 0 {
		return float64(n)
	}
	return otpMaxAttempts
}

func (e *Engine) linkTTL() time.Duration {
	if s := e.cfg.MagicLink.ExpiresInSeconds; s > 0 {
		return time.Duration(s) * time.Second
	}
	return magicLinkTTL
}

// minutesText says how long a lifetime is, in words for an email.
func minutesText(d time.Duration) string {
	if d < time.Minute {
		return fmt.Sprintf("%d seconds", int(d.Seconds()))
	}
	m := int((d + 30*time.Second) / time.Minute)
	if m == 1 {
		return "1 minute"
	}
	if m >= 120 && m%60 == 0 {
		return fmt.Sprintf("%d hours", m/60)
	}
	return fmt.Sprintf("%d minutes", m)
}

// Every "sent" answer is the same whether or not the address has an
// account, so these routes cannot be used to find out who is registered.
var sentResponse = map[string]any{"status": "sent"}

func decodeBody(req Request, v any) bool { return json.Unmarshal([]byte(req.Body), v) == nil }

// issueToken stores the keyed hash of a fresh random token under
// identifier, replacing any earlier one, and returns the token itself.
func (e *Engine) issueToken(ctx context.Context, purpose, identifier string, ttl time.Duration, data map[string]string) (string, error) {
	token, err := e.newToken()
	if err != nil {
		return "", err
	}
	return token, e.storeVerification(ctx, identifier, e.keyedHash(purpose, token), ttl, data)
}

func (e *Engine) storeVerification(ctx context.Context, identifier, value string, ttl time.Duration, data map[string]string) error {
	store := e.host.Store()
	if err := store.Delete(ctx, "verification", hostapi.Where{"identifier": identifier}); err != nil {
		return err
	}
	id, err := e.newID()
	if err != nil {
		return err
	}
	d, _ := json.Marshal(data)
	now := e.host.Now()
	_, err = store.Create(ctx, "verification", hostapi.Row{
		"id": id, "identifier": identifier, "value": value, "data": string(d),
		"attempts": float64(0), "createdAt": millis(now), "expiresAt": millis(now.Add(ttl)),
	})
	return err
}

// redeemToken takes a token's record out of the store, once. It returns
// nil when the token is unknown, already used, expired, or meant for
// another purpose.
func (e *Engine) redeemToken(ctx context.Context, purpose, token string) (map[string]string, error) {
	if token == "" || len(token) > 128 {
		return nil, nil
	}
	row, err := e.host.Store().Consume(ctx, "verification", hostapi.Where{"value": e.keyedHash(purpose, token)})
	if err != nil || row == nil {
		return nil, err
	}
	if !strings.HasPrefix(rowString(row, "identifier"), purpose+":") || e.host.Now().After(rowTime(row, "expiresAt")) {
		return nil, nil
	}
	return rowData(row), nil
}

func rowData(row hostapi.Row) map[string]string {
	out := map[string]string{}
	switch d := row["data"].(type) {
	case string:
		_ = json.Unmarshal([]byte(d), &out)
	case map[string]any:
		for k, v := range d {
			if s, ok := v.(string); ok {
				out[k] = s
			}
		}
	}
	if out == nil { // stored data of "null" decodes to a nil map
		out = map[string]string{}
	}
	return out
}

// safeRedirect accepts a path on this site ("/welcome") or a full URL on a
// trusted origin. Anything else could send people to another site.
func (e *Engine) safeRedirect(target, fallback string) (string, bool) {
	if target == "" {
		return fallback, true
	}
	if strings.ContainsAny(target, "\\\r\n\t") || len(target) > 2048 {
		return "", false
	}
	if strings.HasPrefix(target, "/") && !strings.HasPrefix(target, "//") {
		return target, true
	}
	u, err := url.Parse(target)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "", false
	}
	origin := u.Scheme + "://" + u.Host
	if strings.EqualFold(origin, e.base.Scheme+"://"+e.base.Host) || e.originAllowed(origin) {
		return target, true
	}
	return "", false
}

func withQuery(target string, key, value string) string {
	u, err := url.Parse(target)
	if err != nil {
		return target
	}
	q := u.Query()
	q.Set(key, value)
	u.RawQuery = q.Encode()
	return u.String()
}

// absolute turns a path on this site into a full URL for an email.
func (e *Engine) absolute(target string) string {
	if strings.HasPrefix(target, "/") {
		return strings.TrimSuffix(e.cfg.BaseURL, "/") + target
	}
	return target
}

func (e *Engine) routeURL(route string, query url.Values) string {
	return strings.TrimSuffix(e.cfg.BaseURL, "/") + e.cfg.BasePath + route + "?" + query.Encode()
}

// sendMail hands a message to the developer's mailer. A failure is logged
// and never changes the response, so it cannot reveal who has an account.
func (e *Engine) sendMail(ctx context.Context, msg hostapi.Message) {
	if msg.To == "" { // a person who signed in with KingsChat may have no email
		return
	}
	m := e.host.Mail()
	if m == nil {
		e.host.Log("error", "no mailer is configured", map[string]any{"kind": msg.Kind})
		return
	}
	if err := m.Send(ctx, msg); err != nil {
		e.host.Log("error", "the mailer could not send an email", map[string]any{"kind": msg.Kind, "error": err.Error()})
	}
}

func (e *Engine) findUserByEmail(ctx context.Context, email string) (hostapi.Row, error) {
	return e.host.Store().FindOne(ctx, "user", hostapi.Where{"email": email})
}

func (e *Engine) createUser(ctx context.Context, email, name string, verified bool) (hostapi.Row, error) {
	now := e.host.Now()
	id, err := e.newID()
	if err != nil {
		return nil, err
	}
	return e.host.Store().Create(ctx, "user", hostapi.Row{
		"id": id, "email": email, "name": strings.TrimSpace(name),
		"emailVerified": verified, "createdAt": millis(now), "updatedAt": millis(now),
	})
}

func (e *Engine) markVerified(ctx context.Context, userID string) error {
	_, err := e.host.Store().Update(ctx, "user", hostapi.Where{"id": userID},
		hostapi.Row{"emailVerified": true, "updatedAt": millis(e.host.Now())})
	return err
}

// ----- Email verification -----

func (e *Engine) sendVerificationLink(ctx context.Context, user hostapi.Row, callbackURL string) error {
	email := rowString(user, "email")
	if email == "" {
		return nil // nobody to write to
	}
	q := url.Values{}
	token, err := e.issueToken(ctx, "email-verification", "email-verification:"+email, verifyEmailTTL,
		map[string]string{"userId": rowString(user, "id"), "email": email})
	if err != nil {
		return err
	}
	q.Set("token", token)
	if callbackURL != "" {
		q.Set("callbackURL", callbackURL)
	}
	link := e.routeURL("/verify-email", q)
	e.sendMail(ctx, e.mailVerifyEmail(email, link))
	return nil
}

func (e *Engine) sendVerificationEmail(ctx context.Context, req Request) Response {
	var body struct {
		Email       string `json:"email"`
		CallbackURL string `json:"callbackURL"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with email.")
	}
	email, ok := normalizeEmail(body.Email)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	if _, ok := e.safeRedirect(body.CallbackURL, ""); !ok {
		return errorResponse(400, "invalid_callback_url", "callbackURL must be a path on this site or a URL on a trusted origin.")
	}
	if r := e.limit(ctx, req, "send-email", email); r != nil {
		return *r
	}
	user, err := e.findUserByEmail(ctx, email)
	if err != nil {
		return e.storeError(err)
	}
	if user != nil && user["emailVerified"] != true {
		if err := e.sendVerificationLink(ctx, user, body.CallbackURL); err != nil {
			return e.storeError(err)
		}
	}
	return jsonResponse(200, sentResponse)
}

func (e *Engine) verifyEmail(ctx context.Context, q url.Values) Response {
	callback, ok := e.safeRedirect(q.Get("callbackURL"), "")
	if !ok {
		return errorResponse(400, "invalid_callback_url", "callbackURL must be a path on this site or a URL on a trusted origin.")
	}
	fail := func(code, msg string) Response {
		if callback != "" {
			return redirect(withQuery(callback, "error", code))
		}
		return errorResponse(400, code, msg)
	}
	data, err := e.redeemToken(ctx, "email-verification", q.Get("token"))
	if err != nil {
		return e.storeError(err)
	}
	if data == nil {
		return fail("invalid_token", "This link is not valid or has expired. Ask for a new one.")
	}
	user, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": data["userId"]})
	if err != nil {
		return e.storeError(err)
	}
	// The address must not have changed since the link was sent.
	if user == nil || rowString(user, "email") != data["email"] {
		return fail("invalid_token", "This link is not valid or has expired. Ask for a new one.")
	}
	if err := e.markVerified(ctx, rowString(user, "id")); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, rowString(user, "id"), "email.verified", map[string]any{"method": "link"})
	if callback != "" {
		return redirect(callback)
	}
	return jsonResponse(200, map[string]any{"status": "verified"})
}

// ----- Email one-time codes -----

type otpBody struct {
	Email string `json:"email"`
	Type  string `json:"type"`
	OTP   string `json:"otp"`
	Name  string `json:"name"`
}

func otpIdentifier(kind, email string) string { return "otp:" + kind + ":" + email }

func (e *Engine) sendEmailOTP(ctx context.Context, req Request) Response {
	var body otpBody
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with email and type.")
	}
	if body.Type != "sign-in" && body.Type != "email-verification" {
		return errorResponse(400, "invalid_type", `type must be "sign-in" or "email-verification".`)
	}
	email, ok := normalizeEmail(body.Email)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	if r := e.limit(ctx, req, "send-email", email); r != nil {
		return *r
	}
	user, err := e.findUserByEmail(ctx, email)
	if err != nil {
		return e.storeError(err)
	}
	send := false
	switch body.Type {
	case "sign-in":
		send = user != nil || !e.cfg.EmailOTP.DisableSignUp
	case "email-verification":
		send = user != nil && user["emailVerified"] != true
	}
	if !send {
		return jsonResponse(200, sentResponse)
	}
	code, err := e.newCode()
	if err != nil {
		return e.storeError(err)
	}
	ident := otpIdentifier(body.Type, email)
	if err := e.storeVerification(ctx, ident, e.keyedHash(ident, code), e.codeTTL(), map[string]string{"email": email}); err != nil {
		return e.storeError(err)
	}
	e.sendMail(ctx, e.mailOTP(email, body.Type, code))
	return jsonResponse(200, sentResponse)
}

// checkOTP spends one attempt on the code for (kind, email). After the
// allowed wrong tries (3 by default) the code is deleted and a new one must be requested.
func (e *Engine) checkOTP(ctx context.Context, kind, email, code string) *Response {
	invalid := errorResponse(400, "invalid_otp", "That code is not right or has expired.")
	store := e.host.Store()
	ident := otpIdentifier(kind, email)
	row, err := store.FindOne(ctx, "verification", hostapi.Where{"identifier": ident})
	if err != nil {
		r := e.storeError(err)
		return &r
	}
	if row == nil {
		return &invalid
	}
	if e.host.Now().After(rowTime(row, "expiresAt")) {
		_ = store.Delete(ctx, "verification", hostapi.Where{"id": rowString(row, "id")})
		return &invalid
	}
	create := hostapi.Row{}
	for k, v := range row {
		if k != "id" && k != "attempts" {
			create[k] = v
		}
	}
	counted, err := store.Increment(ctx, "verification", rowString(row, "id"), "attempts", create)
	if err != nil {
		r := e.storeError(err)
		return &r
	}
	if n, _ := counted["attempts"].(float64); n > e.codeAttempts() {
		_ = store.Delete(ctx, "verification", hostapi.Where{"id": rowString(row, "id")})
		r := errorResponse(429, "too_many_attempts", "Too many wrong codes. Ask for a new one.")
		return &r
	}
	if len(code) != 6 || !hashEqual(e.keyedHash(ident, code), rowString(row, "value")) {
		return &invalid
	}
	// Right code: take it out so it works only once, even under a race.
	taken, err := store.Consume(ctx, "verification", hostapi.Where{"id": rowString(row, "id")})
	if err != nil {
		r := e.storeError(err)
		return &r
	}
	if taken == nil {
		return &invalid
	}
	return nil
}

func (e *Engine) signInEmailOTP(ctx context.Context, req Request) Response {
	var body otpBody
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with email and otp.")
	}
	email, ok := normalizeEmail(body.Email)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	if r := e.limit(ctx, req, "sign-in", email); r != nil {
		return *r
	}
	if r := e.checkOTP(ctx, "sign-in", email, strings.TrimSpace(body.OTP)); r != nil {
		e.failed(ctx, "sign-in", email)
		return *r
	}
	user, err := e.findUserByEmail(ctx, email)
	if err != nil {
		return e.storeError(err)
	}
	if user == nil {
		if e.cfg.EmailOTP.DisableSignUp {
			return errorResponse(400, "invalid_otp", "That code is not right or has expired.")
		}
		if user, err = e.createUser(ctx, email, body.Name, true); err != nil {
			return e.storeError(err)
		}
		e.audit(ctx, rowString(user, "id"), "user.created", map[string]any{"method": "email-otp"})
	} else if user["emailVerified"] != true {
		// Receiving the code proves the address.
		_ = e.markVerified(ctx, rowString(user, "id"))
		user["emailVerified"] = true
	}
	return e.signIn(ctx, req, user, "email-otp", "")
}

func (e *Engine) verifyEmailOTP(ctx context.Context, req Request) Response {
	var body otpBody
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with email and otp.")
	}
	email, ok := normalizeEmail(body.Email)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	if r := e.limit(ctx, req, "sign-in", email); r != nil {
		return *r
	}
	if r := e.checkOTP(ctx, "email-verification", email, strings.TrimSpace(body.OTP)); r != nil {
		e.failed(ctx, "sign-in", email)
		return *r
	}
	user, err := e.findUserByEmail(ctx, email)
	if err != nil {
		return e.storeError(err)
	}
	if user == nil {
		return errorResponse(400, "invalid_otp", "That code is not right or has expired.")
	}
	if err := e.markVerified(ctx, rowString(user, "id")); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, rowString(user, "id"), "email.verified", map[string]any{"method": "otp"})
	return jsonResponse(200, map[string]any{"status": "verified"})
}

// ----- Magic links -----

func (e *Engine) sendMagicLink(ctx context.Context, req Request) Response {
	var body struct {
		Email       string `json:"email"`
		Name        string `json:"name"`
		CallbackURL string `json:"callbackURL"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with email.")
	}
	email, ok := normalizeEmail(body.Email)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	if _, ok := e.safeRedirect(body.CallbackURL, ""); !ok {
		return errorResponse(400, "invalid_callback_url", "callbackURL must be a path on this site or a URL on a trusted origin.")
	}
	if r := e.limit(ctx, req, "send-email", email); r != nil {
		return *r
	}
	user, err := e.findUserByEmail(ctx, email)
	if err != nil {
		return e.storeError(err)
	}
	if user == nil && e.cfg.MagicLink.DisableSignUp {
		return jsonResponse(200, sentResponse)
	}
	if utf8.RuneCountInString(body.Name) > 200 {
		body.Name = ""
	}
	token, err := e.issueToken(ctx, "magic-link", "magic-link:"+email, e.linkTTL(),
		map[string]string{"email": email, "name": body.Name})
	if err != nil {
		return e.storeError(err)
	}
	q := url.Values{"token": {token}}
	if body.CallbackURL != "" {
		q.Set("callbackURL", body.CallbackURL)
	}
	e.sendMail(ctx, e.mailMagicLink(email, e.routeURL("/magic-link/verify", q)))
	return jsonResponse(200, sentResponse)
}

func (e *Engine) verifyMagicLink(ctx context.Context, req Request, q url.Values) Response {
	callback, ok := e.safeRedirect(q.Get("callbackURL"), "/")
	if !ok {
		return errorResponse(400, "invalid_callback_url", "callbackURL must be a path on this site or a URL on a trusted origin.")
	}
	data, err := e.redeemToken(ctx, "magic-link", q.Get("token"))
	if err != nil {
		return e.storeError(err)
	}
	if data == nil {
		return redirect(withQuery(callback, "error", "invalid_token"))
	}
	user, err := e.findUserByEmail(ctx, data["email"])
	if err != nil {
		return e.storeError(err)
	}
	if user == nil {
		if e.cfg.MagicLink.DisableSignUp {
			return redirect(withQuery(callback, "error", "invalid_token"))
		}
		if user, err = e.createUser(ctx, data["email"], data["name"], true); err != nil {
			return e.storeError(err)
		}
		e.audit(ctx, rowString(user, "id"), "user.created", map[string]any{"method": "magic-link"})
	} else if user["emailVerified"] != true {
		_ = e.markVerified(ctx, rowString(user, "id"))
	}
	return e.signIn(ctx, req, user, "magic-link", callback)
}

// ----- Password reset -----

func (e *Engine) requestPasswordReset(ctx context.Context, req Request) Response {
	var body struct {
		Email      string `json:"email"`
		RedirectTo string `json:"redirectTo"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with email and redirectTo.")
	}
	email, ok := normalizeEmail(body.Email)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	target, ok := e.safeRedirect(body.RedirectTo, "/reset-password")
	if !ok {
		return errorResponse(400, "invalid_callback_url", "redirectTo must be a path on this site or a URL on a trusted origin.")
	}
	if r := e.limit(ctx, req, "send-email", email); r != nil {
		return *r
	}
	user, err := e.findUserByEmail(ctx, email)
	if err != nil {
		return e.storeError(err)
	}
	if user != nil {
		id := rowString(user, "id")
		token, err := e.issueToken(ctx, "password-reset", "password-reset:"+id, passwordResetTTL, map[string]string{"userId": id})
		if err != nil {
			return e.storeError(err)
		}
		e.sendMail(ctx, e.mailPasswordReset(email, withQuery(e.absolute(target), "token", token)))
	}
	return jsonResponse(200, sentResponse)
}

func (e *Engine) resetPassword(ctx context.Context, req Request) Response {
	var body struct {
		Token       string `json:"token"`
		NewPassword string `json:"newPassword"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with token and newPassword.")
	}
	// Check the password before spending the token, so a typo does not
	// cost the user their link.
	if r := e.checkPassword(ctx, body.NewPassword); r != nil {
		return *r
	}
	data, err := e.redeemToken(ctx, "password-reset", body.Token)
	if err != nil {
		return e.storeError(err)
	}
	if data == nil {
		return errorResponse(400, "invalid_token", "This link is not valid or has expired. Ask for a new one.")
	}
	userID := data["userId"]
	hash, err := e.host.Passwords().Hash(ctx, body.NewPassword)
	if err != nil {
		return e.storeError(err)
	}
	store := e.host.Store()
	now := e.host.Now()
	updated, err := store.Update(ctx, "account", hostapi.Where{"userId": userID, "providerId": "credential"},
		hostapi.Row{"passwordHash": hash, "updatedAt": millis(now)})
	if err != nil && err != hostapi.ErrNotFound {
		return e.storeError(err)
	}
	if updated == nil {
		// Users who joined with a code or a link can add a password this way.
		id, _ := e.newID()
		if _, err := store.Create(ctx, "account", hostapi.Row{
			"id": id, "userId": userID, "providerId": "credential", "providerAccountId": userID,
			"passwordHash": hash, "createdAt": millis(now), "updatedAt": millis(now),
		}); err != nil {
			return e.storeError(err)
		}
	}
	// Whoever knew the old password is signed out everywhere.
	if err := store.Delete(ctx, "session", hostapi.Where{"userId": userID}); err != nil {
		return e.storeError(err)
	}
	// The link went to the inbox, so the address is proven.
	_ = e.markVerified(ctx, userID)
	e.audit(ctx, userID, "password.reset", nil)
	return jsonResponse(200, map[string]any{"status": "password_reset"})
}

// ----- Email wording -----
// Plain, short defaults. Developers replace any of them with their own
// wording and design through email.templates in auth.ts.

func (e *Engine) mailVerifyEmail(to, link string) hostapi.Message {
	return hostapi.Message{
		To: to, Kind: "verify-email", Data: map[string]string{"url": link, "expires": "24 hours"},
		Subject: "Confirm your email for " + e.cfg.AppName,
		Text:    fmt.Sprintf("Confirm your email address for %s by opening this link:\n\n%s\n\nThe link works for 24 hours. If you did not sign up, you can ignore this email.", e.cfg.AppName, link),
	}
}

func (e *Engine) mailOTP(to, kind, code string) hostapi.Message {
	what, msgKind := "sign in to", "sign-in-otp"
	if kind == "email-verification" {
		what, msgKind = "confirm your email for", "verify-email-otp"
	}
	return hostapi.Message{
		To: to, Kind: msgKind, Data: map[string]string{"otp": code, "expires": minutesText(e.codeTTL())},
		Subject: fmt.Sprintf("%s is your code for %s", code, e.cfg.AppName),
		Text:    fmt.Sprintf("Use this code to %s %s:\n\n%s\n\nIt works for %s. If you did not ask for it, you can ignore this email.", what, e.cfg.AppName, code, minutesText(e.codeTTL())),
	}
}

func (e *Engine) mailMagicLink(to, link string) hostapi.Message {
	return hostapi.Message{
		To: to, Kind: "magic-link", Data: map[string]string{"url": link, "expires": minutesText(e.linkTTL())},
		Subject: "Your sign-in link for " + e.cfg.AppName,
		Text:    fmt.Sprintf("Open this link to sign in to %s:\n\n%s\n\nIt works once, for %s. If you did not ask for it, you can ignore this email.", e.cfg.AppName, link, minutesText(e.linkTTL())),
	}
}

func (e *Engine) mailPasswordReset(to, link string) hostapi.Message {
	return hostapi.Message{
		To: to, Kind: "password-reset", Data: map[string]string{"url": link, "expires": "1 hour"},
		Subject: "Reset your password for " + e.cfg.AppName,
		Text:    fmt.Sprintf("Open this link to choose a new password for %s:\n\n%s\n\nIt works once, for 1 hour. If you did not ask for it, you can ignore this email; your password has not changed.", e.cfg.AppName, link),
	}
}

func (e *Engine) mailExistingAccount(to string) hostapi.Message {
	return hostapi.Message{
		To: to, Kind: "existing-account",
		Subject: "Someone tried to sign up with your email on " + e.cfg.AppName,
		Text:    fmt.Sprintf("Someone tried to create a %s account with this email address, but you already have one. If this was you, sign in instead. If not, you can ignore this email.", e.cfg.AppName),
	}
}
