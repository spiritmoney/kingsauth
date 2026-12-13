package engine

import (
	"context"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// The admin API. There are no admin screens: you build them, and you
// decide who is an admin by setting user.role (for example with
// auth.setRole on your server). Reading needs an admin session; every
// change also needs a fresh step-up, and is written to the audit log with
// the admin's id.

type AdminConfig struct {
	Enabled bool `json:"enabled"`
	// Roles that count as admin. Default ["admin"].
	Roles []string `json:"roles"`
	// ResetWaitSeconds is how long an admin-assisted reset waits for the
	// person to cancel it. Default and minimum 24 hours.
	ResetWaitSeconds int `json:"resetWaitSeconds"`
	// ResetPage is where your screen to cancel a reset lives; the emailed
	// link is ResetPage?token=... Default "/account-reset".
	ResetPage string `json:"resetPage"`
	// PasswordResetPage receives the new-password link once a reset is
	// done. Default "/reset-password".
	PasswordResetPage string `json:"passwordResetPage"`
}

const (
	minResetWait     = 24 * 60 * 60
	maxBanSeconds    = 10 * 365 * 24 * 60 * 60
	maxReasonLength  = 500
	defaultAuditPage = 100
)

func (e *Engine) checkAdminConfig() error {
	a := &e.cfg.Admin
	if !a.Enabled {
		return nil
	}
	if len(a.Roles) == 0 {
		a.Roles = []string{"admin"}
	}
	for _, r := range a.Roles {
		if strings.TrimSpace(r) == "" {
			return &ConfigError{"admin.roles", "Use role names such as \"admin\"."}
		}
	}
	if a.ResetWaitSeconds < minResetWait {
		a.ResetWaitSeconds = minResetWait
	}
	if !e.cfg.Mailer {
		return &ConfigError{"email.mailer", "The admin API needs a mailer: people are emailed before an admin resets their account."}
	}
	var ok bool
	if a.ResetPage, ok = e.safeRedirect(a.ResetPage, "/account-reset"); !ok {
		return &ConfigError{"admin.resetPage", "Use a path on your site, such as /account-reset."}
	}
	if a.PasswordResetPage, ok = e.safeRedirect(a.PasswordResetPage, "/reset-password"); !ok {
		return &ConfigError{"admin.passwordResetPage", "Use a path on your site, such as /reset-password."}
	}
	return nil
}

// ----- Bans -----

// banned reports whether the user is banned right now.
func (e *Engine) banned(user hostapi.Row) bool {
	if user == nil || user["bannedAt"] == nil {
		return false
	}
	if user["banExpiresAt"] == nil {
		return true
	}
	return e.host.Now().Before(rowTime(user, "banExpiresAt"))
}

func bannedResponse() Response {
	return errorResponse(403, "user_banned", "This account is suspended. Contact the app's support.")
}

// ----- Access -----

func (e *Engine) isAdmin(user hostapi.Row) bool {
	role := rowString(user, "role")
	return role != "" && slices.Contains(e.cfg.Admin.Roles, role)
}

// requireAdmin answers for an admin session; change also needs a fresh
// step-up.
func (e *Engine) requireAdmin(ctx context.Context, req Request, change bool) (hostapi.Row, *Response) {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return nil, r
	}
	if !e.isAdmin(user) {
		r := errorResponse(403, "forbidden", "This needs an admin account.")
		return nil, &r
	}
	if change && !e.stepUpFresh(session) {
		r := errorResponse(403, "step_up_required", "Confirm it's you first: enter your password, a code or use a passkey.")
		return nil, &r
	}
	return user, nil
}

func adminUserJSON(u hostapi.Row) map[string]any {
	return map[string]any{
		"id": u["id"], "email": u["email"], "name": u["name"], "emailVerified": u["emailVerified"],
		"image": u["image"], "role": u["role"], "createdAt": u["createdAt"], "updatedAt": u["updatedAt"],
		"bannedAt": u["bannedAt"], "banReason": u["banReason"], "banExpiresAt": u["banExpiresAt"], "lastActiveAt": u["lastActiveAt"],
	}
}

func pageParams(q url.Values, def int) (limit, offset int, ok bool) {
	limit, offset = def, 0
	if s := q.Get("limit"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > hostapi.MaxPage {
			return 0, 0, false
		}
		limit = n
	}
	if s := q.Get("offset"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 0 || n > 1_000_000 {
			return 0, 0, false
		}
		offset = n
	}
	return limit, offset, true
}

// ----- Users -----

// GET /admin/users?limit&offset&email&id
func (e *Engine) adminListUsers(ctx context.Context, req Request, q url.Values) Response {
	if _, r := e.requireAdmin(ctx, req, false); r != nil {
		return *r
	}
	limit, offset, ok := pageParams(q, 50)
	if !ok {
		return errorResponse(400, "bad_request", "limit is 1 to 1000; offset is 0 or more.")
	}
	where := hostapi.Where{}
	if s := q.Get("email"); s != "" {
		email, ok := normalizeEmail(s)
		if !ok {
			return errorResponse(400, "invalid_email", "Enter a valid email address.")
		}
		where["email"] = email
	}
	if s := q.Get("id"); s != "" {
		where["id"] = s
	}
	store := e.host.Store()
	rows, err := store.FindMany(ctx, "user", hostapi.Query{Where: where, OrderBy: "createdAt", Desc: true, Limit: limit, Offset: offset})
	if err != nil {
		return e.storeError(err)
	}
	total, err := store.Count(ctx, "user", where)
	if err != nil {
		return e.storeError(err)
	}
	out := make([]map[string]any, 0, len(rows))
	for _, u := range rows {
		out = append(out, adminUserJSON(u))
	}
	return jsonResponse(200, map[string]any{"users": out, "total": total})
}

// adminTarget reads {userId} and the user it names.
func (e *Engine) adminTarget(ctx context.Context, userID string) (hostapi.Row, *Response) {
	if userID == "" {
		r := errorResponse(400, "bad_request", "Send JSON with userId.")
		return nil, &r
	}
	u, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": userID})
	if err != nil {
		r := e.storeError(err)
		return nil, &r
	}
	if u == nil {
		r := errorResponse(404, "not_found", "No user with this id.")
		return nil, &r
	}
	return u, nil
}

// POST /admin/users/ban {userId, reason, durationSeconds}
func (e *Engine) adminBan(ctx context.Context, req Request) Response {
	admin, r := e.requireAdmin(ctx, req, true)
	if r != nil {
		return *r
	}
	var body struct {
		UserID          string `json:"userId"`
		Reason          string `json:"reason"`
		DurationSeconds int    `json:"durationSeconds"`
	}
	if !decodeBody(req, &body) || len(body.Reason) > maxReasonLength || body.DurationSeconds < 0 || body.DurationSeconds > maxBanSeconds {
		return errorResponse(400, "bad_request", "Send JSON with userId, and optionally reason (up to 500 characters) and durationSeconds.")
	}
	user, r := e.adminTarget(ctx, body.UserID)
	if r != nil {
		return *r
	}
	if e.isAdmin(user) {
		// One admin cannot lock out the others; change the role first.
		return errorResponse(400, "cannot_ban_admin", "Admins cannot be banned. Remove the admin role first.")
	}
	now := e.host.Now()
	data := hostapi.Row{"bannedAt": millis(now), "banReason": body.Reason, "banExpiresAt": nil, "updatedAt": millis(now)}
	if body.DurationSeconds > 0 {
		data["banExpiresAt"] = millis(now.Add(time.Duration(body.DurationSeconds) * time.Second))
	}
	updated, err := e.host.Store().Update(ctx, "user", hostapi.Where{"id": body.UserID}, data)
	if err != nil {
		return e.storeError(err)
	}
	n, err := e.revokeAll(ctx, body.UserID, "")
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, body.UserID, "admin.user_banned", map[string]any{
		"by": rowString(admin, "id"), "reason": body.Reason, "durationSeconds": body.DurationSeconds, "sessionsEnded": n, "ip": clientIP(req),
	})
	return jsonResponse(200, map[string]any{"user": adminUserJSON(updated)})
}

// POST /admin/users/unban {userId}
func (e *Engine) adminUnban(ctx context.Context, req Request) Response {
	admin, r := e.requireAdmin(ctx, req, true)
	if r != nil {
		return *r
	}
	var body struct {
		UserID string `json:"userId"`
	}
	_ = decodeBody(req, &body)
	if _, r := e.adminTarget(ctx, body.UserID); r != nil {
		return *r
	}
	updated, err := e.host.Store().Update(ctx, "user", hostapi.Where{"id": body.UserID},
		hostapi.Row{"bannedAt": nil, "banReason": nil, "banExpiresAt": nil, "updatedAt": millis(e.host.Now())})
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, body.UserID, "admin.user_unbanned", map[string]any{"by": rowString(admin, "id"), "ip": clientIP(req)})
	return jsonResponse(200, map[string]any{"user": adminUserJSON(updated)})
}

// ----- Sessions -----

// GET /admin/sessions?userId
func (e *Engine) adminListSessions(ctx context.Context, req Request, q url.Values) Response {
	if _, r := e.requireAdmin(ctx, req, false); r != nil {
		return *r
	}
	if _, r := e.adminTarget(ctx, q.Get("userId")); r != nil {
		return *r
	}
	rows, err := e.userSessions(ctx, q.Get("userId"))
	if err != nil {
		return e.storeError(err)
	}
	out := make([]map[string]any, 0, len(rows))
	for _, s := range rows {
		j := e.sessionJSON(s, "")
		delete(j, "current")
		out = append(out, j)
	}
	return jsonResponse(200, map[string]any{"sessions": out})
}

// POST /admin/sessions/revoke {sessionId} or {userId}
func (e *Engine) adminRevokeSessions(ctx context.Context, req Request) Response {
	admin, r := e.requireAdmin(ctx, req, true)
	if r != nil {
		return *r
	}
	var body struct {
		SessionID string `json:"sessionId"`
		UserID    string `json:"userId"`
	}
	if !decodeBody(req, &body) || (body.SessionID == "") == (body.UserID == "") {
		return errorResponse(400, "bad_request", "Send JSON with either sessionId or userId.")
	}
	store := e.host.Store()
	if body.SessionID != "" {
		s, err := store.FindOne(ctx, "session", hostapi.Where{"id": body.SessionID})
		if err != nil {
			return e.storeError(err)
		}
		if s == nil {
			return errorResponse(404, "not_found", "No session with this id.")
		}
		if err := store.Delete(ctx, "session", hostapi.Where{"id": body.SessionID}); err != nil {
			return e.storeError(err)
		}
		e.audit(ctx, rowString(s, "userId"), "session.revoked", map[string]any{"reason": "admin", "by": rowString(admin, "id"), "session": body.SessionID, "ip": clientIP(req)})
		return jsonResponse(200, map[string]any{"status": "revoked", "count": 1})
	}
	if _, r := e.adminTarget(ctx, body.UserID); r != nil {
		return *r
	}
	n, err := e.revokeAll(ctx, body.UserID, "")
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, body.UserID, "session.revoked", map[string]any{"reason": "admin", "by": rowString(admin, "id"), "count": n, "ip": clientIP(req)})
	return jsonResponse(200, map[string]any{"status": "revoked", "count": n})
}

// ----- Audit log -----

// GET /admin/audit?userId&type&before&limit, newest first. Pass the last
// event's createdAt as before for the next page.
func (e *Engine) adminAudit(ctx context.Context, req Request, q url.Values) Response {
	if _, r := e.requireAdmin(ctx, req, false); r != nil {
		return *r
	}
	limit, _, ok := pageParams(q, defaultAuditPage)
	if !ok {
		return errorResponse(400, "bad_request", "limit is 1 to 1000.")
	}
	query := hostapi.Query{Where: hostapi.Where{}, OrderBy: "createdAt", Desc: true, Limit: limit}
	if s := q.Get("userId"); s != "" {
		query.Where["userId"] = s
	}
	if s := q.Get("type"); s != "" {
		query.Where["type"] = s
	}
	if s := q.Get("before"); s != "" {
		ms, err := strconv.ParseInt(s, 10, 64)
		if err != nil || ms <= 0 {
			return errorResponse(400, "bad_request", "before is a time in milliseconds since the Unix epoch.")
		}
		query.Before = &hostapi.Before{Field: "createdAt", Millis: ms}
	}
	rows, err := e.host.Store().FindMany(ctx, "audit_event", query)
	if err != nil {
		return e.storeError(err)
	}
	out := make([]map[string]any, 0, len(rows))
	for _, a := range rows {
		out = append(out, map[string]any{
			"id": a["id"], "userId": a["userId"], "type": a["type"], "ipAddress": a["ipAddress"],
			"metadata": jsonValue(a["metadata"]), "createdAt": a["createdAt"],
		})
	}
	return jsonResponse(200, map[string]any{"events": out})
}

// ----- Admin-assisted reset -----

// POST /admin/users/reset {userId, reason}: for someone who lost their
// second step or passkeys and proved who they are to you some other way.
// Nothing happens for 24 hours; the person is emailed straight away with a
// link to cancel, and can also cancel while signed in.
func (e *Engine) adminStartReset(ctx context.Context, req Request) Response {
	admin, r := e.requireAdmin(ctx, req, true)
	if r != nil {
		return *r
	}
	var body struct {
		UserID string `json:"userId"`
		Reason string `json:"reason"`
	}
	if !decodeBody(req, &body) || len(body.Reason) > maxReasonLength {
		return errorResponse(400, "bad_request", "Send JSON with userId and optionally reason (up to 500 characters).")
	}
	user, r := e.adminTarget(ctx, body.UserID)
	if r != nil {
		return *r
	}
	if rowString(user, "email") == "" {
		// The person is emailed and can cancel; with no address they could not.
		return errorResponse(400, "user_has_no_email", "This person has no email address, so they cannot be told about a reset or cancel it.")
	}
	store := e.host.Store()
	if existing, err := store.FindOne(ctx, "account_reset", hostapi.Where{"userId": body.UserID}); err != nil {
		return e.storeError(err)
	} else if existing != nil {
		return errorResponse(409, "reset_pending", "A reset is already waiting for this account.")
	}
	token, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	now := e.host.Now()
	executeAt := now.Add(time.Duration(e.cfg.Admin.ResetWaitSeconds) * time.Second)
	id, _ := e.newID()
	if _, err := store.Create(ctx, "account_reset", hostapi.Row{
		"id": id, "userId": body.UserID, "requestedBy": rowString(admin, "id"), "reason": body.Reason,
		"tokenHash": e.keyedHash("account-reset", token), "executeAt": millis(executeAt), "createdAt": millis(now),
	}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, body.UserID, "admin.reset_requested", map[string]any{"by": rowString(admin, "id"), "reason": body.Reason, "ip": clientIP(req)})
	link := withQuery(e.absolute(e.cfg.Admin.ResetPage), "token", token)
	hours := e.cfg.Admin.ResetWaitSeconds / 3600
	e.sendMail(ctx, hostapi.Message{
		To: rowString(user, "email"), Kind: "account-reset", Data: map[string]string{"url": link, "executeAt": strconv.FormatInt(executeAt.UnixMilli(), 10)},
		Subject: "Your " + e.cfg.AppName + " account will be reset",
		Text: fmt.Sprintf("An administrator of %s started a reset of your account, as you asked them to. In %d hours your "+
			"two-step verification and passkeys will be removed, every device will be signed out, and you will be sent "+
			"a link to sign in again.\n\nIf you did not ask for this, cancel it now:\n\n%s\n\nYou can also cancel it from "+
			"your account while signed in.\n", e.cfg.AppName, hours, link),
	})
	return jsonResponse(200, map[string]any{"reset": map[string]any{"id": id, "userId": body.UserID, "executeAt": millis(executeAt)}})
}

// POST /admin/users/reset/cancel {userId}
func (e *Engine) adminCancelReset(ctx context.Context, req Request) Response {
	admin, r := e.requireAdmin(ctx, req, true)
	if r != nil {
		return *r
	}
	var body struct {
		UserID string `json:"userId"`
	}
	if !decodeBody(req, &body) || body.UserID == "" {
		return errorResponse(400, "bad_request", "Send JSON with userId.")
	}
	return e.cancelReset(ctx, req, hostapi.Where{"userId": body.UserID}, "admin:"+rowString(admin, "id"))
}

func (e *Engine) cancelReset(ctx context.Context, req Request, where hostapi.Where, by string) Response {
	row, err := e.host.Store().Consume(ctx, "account_reset", where)
	if err != nil {
		return e.storeError(err)
	}
	if row == nil {
		return errorResponse(404, "not_found", "No reset is waiting for this account.")
	}
	userID := rowString(row, "userId")
	e.audit(ctx, userID, "admin.reset_cancelled", map[string]any{"by": by, "ip": clientIP(req)})
	if user, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": userID}); err == nil && user != nil {
		e.sendMail(ctx, hostapi.Message{
			To: rowString(user, "email"), Kind: "security-notice", Data: map[string]string{"event": "account_reset_cancelled"},
			Subject: "A change to your " + e.cfg.AppName + " account",
			Text:    "The reset of your account was cancelled. Nothing was changed.\n",
		})
	}
	return jsonResponse(200, map[string]any{"status": "cancelled"})
}

// GET /account-reset: the signed-in person's waiting reset, if any.
func (e *Engine) getAccountReset(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	row, err := e.host.Store().FindOne(ctx, "account_reset", hostapi.Where{"userId": rowString(user, "id")})
	if err != nil {
		return e.storeError(err)
	}
	if row == nil {
		return jsonResponse(200, map[string]any{"reset": nil})
	}
	return jsonResponse(200, map[string]any{"reset": map[string]any{"executeAt": row["executeAt"], "reason": row["reason"], "createdAt": row["createdAt"]}})
}

// POST /account-reset/cancel {token}, or signed in with an empty body.
func (e *Engine) cancelAccountReset(ctx context.Context, req Request) Response {
	var body struct {
		Token string `json:"token"`
	}
	_ = decodeBody(req, &body)
	if body.Token != "" {
		if len(body.Token) > 128 {
			return errorResponse(400, "invalid_token", "This link is not valid.")
		}
		r := e.cancelReset(ctx, req, hostapi.Where{"tokenHash": e.keyedHash("account-reset", body.Token)}, "user:link")
		if r.Status == 404 {
			return errorResponse(400, "invalid_token", "This link is not valid, or the reset already happened or was cancelled.")
		}
		return r
	}
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	return e.cancelReset(ctx, req, hostapi.Where{"userId": rowString(user, "id")}, "user:session")
}

// runDueResets carries out resets whose wait is over. Called by Maintain.
func (e *Engine) runDueResets(ctx context.Context) (int, error) {
	store := e.host.Store()
	rows, err := store.FindMany(ctx, "account_reset", hostapi.Query{
		Where: hostapi.Where{}, Before: &hostapi.Before{Field: "executeAt", Millis: e.host.Now().UnixMilli()}, OrderBy: "executeAt", Limit: 100,
	})
	if err != nil {
		return 0, err
	}
	done := 0
	for _, row := range rows {
		// Consume, so a cancel at the same moment and a second maintain
		// run cannot both act on it.
		claimed, err := store.Consume(ctx, "account_reset", hostapi.Where{"id": row["id"]})
		if err != nil {
			return done, err
		}
		if claimed == nil {
			continue
		}
		if err := e.resetAccount(ctx, claimed); err != nil {
			return done, err
		}
		done++
	}
	return done, nil
}

func (e *Engine) resetAccount(ctx context.Context, reset hostapi.Row) error {
	store := e.host.Store()
	userID := rowString(reset, "userId")
	user, err := store.FindOne(ctx, "user", hostapi.Where{"id": userID})
	if err != nil || user == nil {
		return err
	}
	for _, m := range []string{"two_factor", "backup_code", "passkey"} {
		if err := store.Delete(ctx, m, hostapi.Where{"userId": userID}); err != nil {
			return err
		}
	}
	n, err := e.revokeAll(ctx, userID, "")
	if err != nil {
		return err
	}
	e.audit(ctx, userID, "admin.reset_completed", map[string]any{"by": rowString(reset, "requestedBy"), "sessionsEnded": n})
	text := "The reset of your " + e.cfg.AppName + " account is done. Two-step verification and passkeys were removed and every device was signed out.\n\n"
	data := map[string]string{}
	if e.cfg.EmailPassword {
		token, err := e.issueToken(ctx, "password-reset", "password-reset:"+userID, passwordResetTTL, map[string]string{"userId": userID})
		if err != nil {
			return err
		}
		link := withQuery(e.absolute(e.cfg.Admin.PasswordResetPage), "token", token)
		data["url"] = link
		text += "Choose a new password here (the link works once, for 1 hour):\n\n" + link + "\n\nThen turn two-step verification back on.\n"
	} else {
		text += "Sign in again the way you usually do, then turn two-step verification back on.\n"
	}
	e.sendMail(ctx, hostapi.Message{To: rowString(user, "email"), Kind: "account-reset-done", Data: data,
		Subject: "Your " + e.cfg.AppName + " account was reset", Text: text})
	return nil
}

func (e *Engine) adminRoute(ctx context.Context, req Request, method, route string, q url.Values) (Response, bool) {
	switch {
	case method == "GET" && route == "/account-reset":
		return e.getAccountReset(ctx, req), true
	case method == "POST" && route == "/account-reset/cancel":
		return e.cancelAccountReset(ctx, req), true
	case method == "GET" && route == "/admin/users":
		return e.adminListUsers(ctx, req, q), true
	case method == "POST" && route == "/admin/users/ban":
		return e.adminBan(ctx, req), true
	case method == "POST" && route == "/admin/users/unban":
		return e.adminUnban(ctx, req), true
	case method == "POST" && route == "/admin/users/reset":
		return e.adminStartReset(ctx, req), true
	case method == "POST" && route == "/admin/users/reset/cancel":
		return e.adminCancelReset(ctx, req), true
	case method == "GET" && route == "/admin/sessions":
		return e.adminListSessions(ctx, req, q), true
	case method == "POST" && route == "/admin/sessions/revoke":
		return e.adminRevokeSessions(ctx, req), true
	case method == "GET" && route == "/admin/audit":
		return e.adminAudit(ctx, req, q), true
	}
	return Response{}, false
}
