package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

type emailBody struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	Name     string `json:"name"`
}

// normalizeEmail lower-cases and checks an address of the plain
// local@domain form people type. Quoted local parts, comments, display
// names and IP address domains are refused. Letters beyond ASCII are
// allowed (RFC 6531).
func normalizeEmail(s string) (string, bool) {
	s = strings.ToLower(strings.TrimSpace(s))
	at := strings.LastIndexByte(s, '@')
	if len(s) > 254 || at < 1 || at > 64 || at == len(s)-1 {
		return "", false
	}
	local, domain := s[:at], s[at+1:]
	if strings.HasPrefix(local, ".") || strings.HasSuffix(local, ".") || strings.Contains(local, "..") {
		return "", false
	}
	for _, c := range local {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c >= 0x80 && c != 0xFFFD || strings.ContainsRune(".!#$%&'*+/=?^_`{|}~-", c)) {
			return "", false
		}
	}
	for _, label := range strings.Split(domain, ".") {
		if label == "" || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return "", false
		}
		for _, c := range label {
			if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c >= 0x80 && c != 0xFFFD) {
				return "", false
			}
		}
	}
	return s, true
}

func (e *Engine) signUpEmail(ctx context.Context, req Request) Response {
	var body emailBody
	if json.Unmarshal([]byte(req.Body), &body) != nil {
		return errorResponse(400, "bad_request", "Send JSON with email, password and name.")
	}
	email, ok := normalizeEmail(body.Email)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	if r := e.limit(ctx, req, "sign-up", ""); r != nil {
		return *r
	}
	if r := e.checkPassword(ctx, body.Password); r != nil {
		return *r
	}
	if utf8.RuneCountInString(body.Name) > 200 {
		return errorResponse(400, "invalid_name", "Use a name of at most 200 characters.")
	}
	store := e.host.Store()
	existing, err := store.FindOne(ctx, "user", hostapi.Where{"email": email})
	if err != nil {
		return e.storeError(err)
	}
	if existing != nil {
		// Same answer as a new sign-up that needs verification, so this
		// route cannot be used to find out who is registered. The owner
		// hears about it by email.
		if e.cfg.Mailer {
			e.sendMail(ctx, e.mailExistingAccount(email))
		}
		return jsonResponse(200, map[string]any{"status": "verification_sent"})
	}
	hash, err := e.host.Passwords().Hash(ctx, body.Password)
	if err != nil {
		return e.storeError(err)
	}
	now := e.host.Now()
	user, err := e.createUser(ctx, email, body.Name, false)
	if err != nil {
		return e.storeError(err)
	}
	userID := rowString(user, "id")
	accountID, _ := e.newID()
	if _, err := store.Create(ctx, "account", hostapi.Row{
		"id": accountID, "userId": userID, "providerId": "credential",
		"providerAccountId": userID, "passwordHash": hash,
		"createdAt": millis(now), "updatedAt": millis(now),
	}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "user.created", map[string]any{"method": "email"})
	if e.cfg.EmailVerification.SendOnSignUp || e.cfg.EmailVerification.Required {
		if err := e.sendVerificationLink(ctx, user, ""); err != nil {
			return e.storeError(err)
		}
	}
	if e.cfg.EmailVerification.Required {
		return jsonResponse(200, map[string]any{"status": "verification_sent"})
	}
	return e.startSession(ctx, req, user, 200, "email")
}

func (e *Engine) signInEmail(ctx context.Context, req Request) Response {
	var body emailBody
	if json.Unmarshal([]byte(req.Body), &body) != nil {
		return errorResponse(400, "bad_request", "Send JSON with email and password.")
	}
	fail := errorResponse(401, "invalid_credentials", "The email or password is not right.")
	email, ok := normalizeEmail(body.Email)
	if r := e.limit(ctx, req, "sign-in", email); r != nil {
		return *r
	}
	if r := e.sentinelGate(ctx, req); r != nil {
		return *r
	}
	store := e.host.Store()
	var user, account hostapi.Row
	var err error
	if ok {
		user, err = store.FindOne(ctx, "user", hostapi.Where{"email": email})
		if err != nil {
			return e.storeError(err)
		}
	}
	if user != nil {
		account, err = store.FindOne(ctx, "account", hostapi.Where{"userId": rowString(user, "id"), "providerId": "credential"})
		if err != nil {
			return e.storeError(err)
		}
	}
	stored, err := e.dummyHash(ctx)
	if err != nil {
		return e.storeError(err)
	}
	if account != nil {
		stored = rowString(account, "passwordHash")
	}
	result, err := e.host.Passwords().Verify(ctx, stored, body.Password)
	if err != nil {
		return e.storeError(err)
	}
	if user == nil || account == nil || !result.Match {
		e.failed(ctx, "sign-in", email)
		e.sentinelFailure(ctx, req, email)
		e.audit(ctx, "", "sign_in.failure", map[string]any{"method": "email", "ip": clientIP(req)})
		return fail
	}
	if e.cfg.EmailVerification.Required && user["emailVerified"] != true {
		if err := e.sendVerificationLink(ctx, user, ""); err != nil {
			return e.storeError(err)
		}
		return errorResponse(403, "email_not_verified", "Confirm your email first. We sent you a new link.")
	}
	if result.NeedsRehash {
		if fresh, err := e.host.Passwords().Hash(ctx, body.Password); err == nil {
			_, _ = e.host.Store().Update(ctx, "account", hostapi.Where{"id": rowString(account, "id")},
				hostapi.Row{"passwordHash": fresh, "updatedAt": millis(e.host.Now())})
		}
	}
	return e.signIn(ctx, req, user, "email", "")
}

func (e *Engine) startSession(ctx context.Context, req Request, user hostapi.Row, status int, method string) Response {
	if e.banned(user) {
		return bannedResponse()
	}
	token, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	risk, blocked := e.sentinelBefore(ctx, req, user)
	if blocked != nil {
		return *blocked
	}
	now := e.host.Now()
	id, _ := e.newID()
	stepUpAt := millis(now)
	if risk.stepUp {
		stepUpAt = 0 // sensitive actions need the person to confirm first
	}
	if _, err := e.host.Store().Create(ctx, "session", hostapi.Row{
		"id": id, "userId": rowString(user, "id"), "tokenHash": e.tokenHash(token),
		"userAgent": header(req, "user-agent"), "ipAddress": clientIP(req),
		"createdAt": millis(now), "lastActiveAt": millis(now), "stepUpAt": stepUpAt,
		"expiresAt": millis(now.Add(time.Duration(e.cfg.SessionAbsolute) * time.Second)),
	}); err != nil {
		return e.storeError(err)
	}
	e.sentinelAfter(ctx, req, id, rowString(user, "id"), risk)
	e.audit(ctx, rowString(user, "id"), "sign_in.success", map[string]any{"method": method, "ip": clientIP(req)})
	e.touchUser(ctx, user)
	resp := jsonResponse(status, map[string]any{"user": publicUser(user)})
	resp.Headers["set-cookie"] = e.cookie(token, e.cfg.SessionIdle)
	return resp
}

func (e *Engine) getSession(ctx context.Context, req Request) Response {
	session, user, resp := e.currentSession(ctx, req)
	if resp != nil {
		return *resp
	}
	if session == nil {
		return jsonResponse(200, map[string]any{"session": nil, "user": nil})
	}
	sess := map[string]any{
		"id": rowString(session, "id"), "expiresAt": session["expiresAt"],
		"stepUpAt": session["stepUpAt"], "stepUpFresh": e.stepUpFresh(session),
	}
	if risk := e.sentinelInfo(ctx, session); risk != nil {
		sess["risk"] = risk
	}
	out := jsonResponse(200, map[string]any{"session": sess, "user": publicUser(user)})
	// Sliding refresh, at most once a day.
	now := e.host.Now()
	if now.Sub(rowTime(session, "lastActiveAt")) > sessionRefreshAfter*time.Second {
		if _, err := e.host.Store().Update(ctx, "session", hostapi.Where{"id": rowString(session, "id")},
			hostapi.Row{"lastActiveAt": millis(now)}); err == nil {
			out.Headers["set-cookie"] = e.cookie(cookieValue(header(req, "cookie"), e.cookieName), e.cfg.SessionIdle)
			e.touchUser(ctx, user)
		}
	}
	return out
}

func (e *Engine) signOut(ctx context.Context, req Request) Response {
	session, _, resp := e.currentSession(ctx, req)
	if resp != nil {
		return *resp
	}
	if session != nil {
		_ = e.host.Store().Delete(ctx, "session", hostapi.Where{"id": rowString(session, "id")})
		e.audit(ctx, rowString(session, "userId"), "session.revoked", map[string]any{"reason": "sign_out"})
	}
	out := jsonResponse(200, map[string]any{"status": "signed_out"})
	out.Headers["set-cookie"] = e.cookie("", -1)
	return out
}

// currentSession resolves the session cookie. Expired or idle sessions are
// deleted and treated as absent.
func (e *Engine) currentSession(ctx context.Context, req Request) (hostapi.Row, hostapi.Row, *Response) {
	token := cookieValue(header(req, "cookie"), e.cookieName)
	if token == "" {
		return nil, nil, nil
	}
	store := e.host.Store()
	session, err := store.FindOne(ctx, "session", hostapi.Where{"tokenHash": e.tokenHash(token)})
	if err != nil {
		r := e.storeError(err)
		return nil, nil, &r
	}
	if session == nil {
		return nil, nil, nil
	}
	now := e.host.Now()
	idleLimit := rowTime(session, "lastActiveAt").Add(time.Duration(e.cfg.SessionIdle) * time.Second)
	if now.After(rowTime(session, "expiresAt")) || now.After(idleLimit) {
		_ = store.Delete(ctx, "session", hostapi.Where{"id": rowString(session, "id")})
		return nil, nil, nil
	}
	user, err := store.FindOne(ctx, "user", hostapi.Where{"id": rowString(session, "userId")})
	if err != nil {
		r := e.storeError(err)
		return nil, nil, &r
	}
	if user == nil || e.banned(user) {
		return nil, nil, nil
	}
	session, ok := e.sentinelSession(ctx, req, session)
	if !ok {
		return nil, nil, nil
	}
	return session, user, nil
}

func (e *Engine) cookie(value string, maxAge int) string {
	parts := []string{fmt.Sprintf("%s=%s", e.cookieName, value), "Path=/", "HttpOnly", "SameSite=Lax", fmt.Sprintf("Max-Age=%d", max(maxAge, 0))}
	if e.secure {
		parts = append(parts, "Secure")
	}
	return strings.Join(parts, "; ")
}

func cookieValue(cookieHeader, name string) string {
	for _, part := range strings.Split(cookieHeader, ";") {
		k, v, ok := strings.Cut(strings.TrimSpace(part), "=")
		if ok && k == name {
			return v
		}
	}
	return ""
}

func publicUser(u hostapi.Row) map[string]any {
	return map[string]any{
		"id": u["id"], "email": u["email"], "name": u["name"], "emailVerified": u["emailVerified"],
		"role": u["role"],
	}
}

func (e *Engine) audit(ctx context.Context, userID, kind string, meta map[string]any) {
	id, _ := e.newID()
	m, _ := json.Marshal(meta)
	at := millis(e.host.Now())
	if _, err := e.host.Store().Create(ctx, "audit_event", hostapi.Row{
		"id": id, "userId": userID, "type": kind, "metadata": string(m), "createdAt": at,
	}); err == nil {
		e.queueDrain(ctx, id, userID, kind, meta, at)
	}
}

func (e *Engine) storeError(err error) Response {
	e.host.Log("error", "host call failed", map[string]any{"error": err.Error()})
	return errorResponse(500, "storage_error", "KingsAuth could not reach the database. Run `npx kingsauth doctor`.")
}
