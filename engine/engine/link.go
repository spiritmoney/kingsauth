package engine

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Connecting another OAuth provider to an account the person is already
// signed in to. Accounts are never joined because an email matches: the
// person must be signed in (with a fresh step-up), go through the
// provider, come back to the same session, and then confirm.

const (
	linkCookie     = "kingsauth.link"
	linkPendingTTL = 10 * time.Minute

	securityNoticeLinked   = "account_linked"
	securityNoticeUnlinked = "account_unlinked"
)

func (e *Engine) linkCookie(value string, maxAge int) string {
	parts := []string{linkCookie + "=" + value, "Path=" + e.cfg.BasePath, "HttpOnly", "SameSite=Lax", fmt.Sprintf("Max-Age=%d", max(maxAge, 0))}
	if e.secure {
		parts = append(parts, "Secure")
	}
	return strings.Join(parts, "; ")
}

// POST /link/oauth/{id} {callbackURL, errorCallbackURL}: answers with the
// provider URL to send the browser to. A POST, so another site cannot
// start it, and it needs a fresh step-up.
func (e *Engine) startLink(ctx context.Context, req Request, p *OAuthProvider) Response {
	session, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		CallbackURL      string `json:"callbackURL"`
		ErrorCallbackURL string `json:"errorCallbackURL"`
	}
	_ = decodeBody(req, &body)
	q := url.Values{"callbackURL": {body.CallbackURL}, "errorCallbackURL": {body.ErrorCallbackURL}}
	resp := e.startOAuthFor(ctx, req, p, q, map[string]string{"linkUserId": rowString(user, "id"), "linkSessionId": rowString(session, "id")})
	if resp.Status != 302 {
		return resp
	}
	out := jsonResponse(200, map[string]any{"url": resp.Headers["location"]})
	out.Cookies = resp.Cookies
	return out
}

// finishLink runs at the OAuth callback when the flow started at
// /link/oauth. It checks the browser is still signed in as the same person
// and holds the provider account until they confirm.
func (e *Engine) finishLink(ctx context.Context, req Request, p *OAuthProvider, profile oauthProfile, data map[string]string, fail func(string) Response) Response {
	session, _, r := e.currentSession(ctx, req)
	if r != nil {
		return *r
	}
	userID := data["linkUserId"]
	if session == nil || rowString(session, "id") != data["linkSessionId"] || rowString(session, "userId") != userID {
		return fail("link_session_changed")
	}
	if code := e.linkConflict(ctx, userID, p.ID, profile.id); code != "" {
		return fail(code)
	}
	token, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	if err := e.storeVerification(ctx, "oauth-link:"+e.keyedHash("oauth-link-id", token), e.keyedHash("oauth-link", token), linkPendingTTL,
		map[string]string{
			"userId": userID, "sessionId": data["linkSessionId"], "provider": p.ID, "providerAccountId": profile.id,
			"email": profile.email, "name": profile.name,
		}); err != nil {
		return e.storeError(err)
	}
	out := redirect(withQuery(data["callbackURL"], "link", p.ID))
	out.Cookies = []string{e.linkCookie(token, int(linkPendingTTL.Seconds()))}
	return out
}

// linkConflict says why this provider account cannot be connected to this
// user, or "" when it can.
func (e *Engine) linkConflict(ctx context.Context, userID, providerID, providerAccountID string) string {
	store := e.host.Store()
	taken, err := store.FindOne(ctx, "account", hostapi.Where{"providerId": providerID, "providerAccountId": providerAccountID})
	if err != nil {
		return "storage_error"
	}
	if taken != nil {
		if rowString(taken, "userId") == userID {
			return "already_linked"
		}
		return "account_in_use"
	}
	mine, err := store.FindOne(ctx, "account", hostapi.Where{"userId": userID, "providerId": providerID})
	if err != nil {
		return "storage_error"
	}
	if mine != nil {
		return "provider_already_linked"
	}
	return ""
}

// pendingLink reads the browser's waiting link for the signed-in user.
func (e *Engine) pendingLink(ctx context.Context, req Request, session hostapi.Row) (string, map[string]string, *Response) {
	token := cookieValue(header(req, "cookie"), linkCookie)
	expired := func() (string, map[string]string, *Response) {
		r := errorResponse(400, "link_expired", "Nothing is waiting to be connected, or it took longer than 10 minutes. Start again.")
		r.Cookies = []string{e.linkCookie("", -1)}
		return "", nil, &r
	}
	if token == "" || len(token) > 128 {
		return expired()
	}
	row, err := e.host.Store().FindOne(ctx, "verification", hostapi.Where{"value": e.keyedHash("oauth-link", token)})
	if err != nil {
		r := e.storeError(err)
		return "", nil, &r
	}
	if row == nil || !strings.HasPrefix(rowString(row, "identifier"), "oauth-link:") || e.host.Now().After(rowTime(row, "expiresAt")) {
		return expired()
	}
	data := rowData(row)
	if data["userId"] != rowString(session, "userId") || data["sessionId"] != rowString(session, "id") {
		return expired()
	}
	return token, data, nil
}

// GET /link/pending: what is waiting, so the app can ask "Connect this?".
func (e *Engine) getPendingLink(ctx context.Context, req Request) Response {
	session, _, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	_, data, r := e.pendingLink(ctx, req, session)
	if r != nil {
		return *r
	}
	return jsonResponse(200, map[string]any{"link": map[string]any{
		"providerId": data["provider"], "email": data["email"], "name": data["name"],
	}})
}

// POST /link/confirm: the person said yes.
func (e *Engine) confirmLink(ctx context.Context, req Request) Response {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	token, _, r := e.pendingLink(ctx, req, session)
	if r != nil {
		return *r
	}
	data, err := e.redeemToken(ctx, "oauth-link", token)
	if err != nil {
		return e.storeError(err)
	}
	clear := e.linkCookie("", -1)
	if data == nil {
		r := errorResponse(400, "link_expired", "This was already confirmed or cancelled.")
		r.Cookies = []string{clear}
		return r
	}
	userID := rowString(user, "id")
	if code := e.linkConflict(ctx, userID, data["provider"], data["providerAccountId"]); code != "" {
		if code == "storage_error" {
			return e.storeError(fmt.Errorf("link conflict check failed"))
		}
		r := errorResponse(409, code, linkConflictMessage(code))
		r.Cookies = []string{clear}
		return r
	}
	now := millis(e.host.Now())
	id, _ := e.newID()
	if _, err := e.host.Store().Create(ctx, "account", hostapi.Row{
		"id": id, "userId": userID, "providerId": data["provider"], "providerAccountId": data["providerAccountId"],
		"createdAt": now, "updatedAt": now,
	}); err != nil {
		// The unique index on (provider, provider account) wins any race.
		return e.storeError(err)
	}
	e.audit(ctx, userID, "account.linked", map[string]any{"provider": data["provider"], "ip": clientIP(req)})
	e.securityNotice(ctx, user, securityNoticeLinked)
	out := jsonResponse(200, map[string]any{"account": map[string]any{"providerId": data["provider"], "createdAt": now}})
	out.Cookies = []string{clear}
	return out
}

func linkConflictMessage(code string) string {
	switch code {
	case "account_in_use":
		return "That account is already connected to someone else here."
	case "already_linked":
		return "That account is already connected to yours."
	default:
		return "You already have an account from this provider connected. Remove it first."
	}
}

// POST /link/cancel: the person said no.
func (e *Engine) cancelLink(ctx context.Context, req Request) Response {
	if token := cookieValue(header(req, "cookie"), linkCookie); token != "" && len(token) <= 128 {
		if _, err := e.redeemToken(ctx, "oauth-link", token); err != nil {
			return e.storeError(err)
		}
	}
	out := jsonResponse(200, map[string]any{"status": "cancelled"})
	out.Cookies = []string{e.linkCookie("", -1)}
	return out
}

// GET /accounts: the ways this person signs in.
func (e *Engine) listAccounts(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	rows, err := e.host.Store().FindMany(ctx, "account", hostapi.Query{
		Where: hostapi.Where{"userId": rowString(user, "id")}, OrderBy: "createdAt", Limit: hostapi.MaxPage,
	})
	if err != nil {
		return e.storeError(err)
	}
	out := make([]map[string]any, 0, len(rows))
	for _, a := range rows {
		out = append(out, map[string]any{"providerId": rowString(a, "providerId"), "createdAt": a["createdAt"]})
	}
	return jsonResponse(200, map[string]any{"accounts": out})
}

// POST /unlink {providerId}: disconnects an OAuth provider, as long as the
// person keeps another way to sign in.
func (e *Engine) unlink(ctx context.Context, req Request) Response {
	var body struct {
		ProviderID string `json:"providerId"`
	}
	if !decodeBody(req, &body) || body.ProviderID == "" {
		return errorResponse(400, "bad_request", "Send JSON with providerId.")
	}
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	if body.ProviderID == "credential" {
		return errorResponse(400, "bad_request", "Passwords are not removed here.")
	}
	userID := rowString(user, "id")
	store := e.host.Store()
	account, err := store.FindOne(ctx, "account", hostapi.Where{"userId": userID, "providerId": body.ProviderID})
	if err != nil {
		return e.storeError(err)
	}
	if account == nil {
		return errorResponse(404, "not_found", "No account from this provider is connected.")
	}
	accounts, err := store.Count(ctx, "account", hostapi.Where{"userId": userID})
	if err != nil {
		return e.storeError(err)
	}
	others := accounts - 1
	if e.cfg.Passkey.Enabled {
		n, err := store.Count(ctx, "passkey", hostapi.Where{"userId": userID})
		if err != nil {
			return e.storeError(err)
		}
		others += n
	}
	if e.cfg.EmailOTP.Enabled || e.cfg.MagicLink.Enabled {
		others++ // the email address itself still signs in
	}
	if others == 0 {
		return errorResponse(400, "last_sign_in_method", "This is the only way to sign in to this account. Add another first.")
	}
	if err := store.Delete(ctx, "account", hostapi.Where{"id": account["id"]}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "account.unlinked", map[string]any{"provider": body.ProviderID, "ip": clientIP(req)})
	e.securityNotice(ctx, user, securityNoticeUnlinked)
	return jsonResponse(200, map[string]any{"status": "unlinked"})
}

func (e *Engine) linkRoute(ctx context.Context, req Request, method, route string) (Response, bool) {
	if id, ok := strings.CutPrefix(route, "/link/oauth/"); ok && method == "POST" {
		if p := e.provider(id); p != nil {
			return e.startLink(ctx, req, p), true
		}
		return Response{}, false
	}
	switch {
	case method == "GET" && route == "/link/pending":
		return e.getPendingLink(ctx, req), true
	case method == "POST" && route == "/link/confirm":
		return e.confirmLink(ctx, req), true
	case method == "POST" && route == "/link/cancel":
		return e.cancelLink(ctx, req), true
	case method == "GET" && route == "/accounts":
		return e.listAccounts(ctx, req), true
	case method == "POST" && route == "/unlink":
		return e.unlink(ctx, req), true
	}
	return Response{}, false
}
