package engine

import (
	"context"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Listing and ending your own sessions. Each session remembers the device
// (user agent) and address it was started from, so people can spot one
// that is not theirs and end it.

// userSessions returns the user's live sessions, most recently used first.
// Expired and idle ones are left out (and cleaned away by the sweep).
func (e *Engine) userSessions(ctx context.Context, userID string) ([]hostapi.Row, error) {
	now := e.host.Now()
	var live []hostapi.Row
	for page := 0; ; page++ {
		rows, err := e.host.Store().FindMany(ctx, "session", hostapi.Query{
			Where: hostapi.Where{"userId": userID}, OrderBy: "lastActiveAt", Desc: true,
			Limit: hostapi.MaxPage, Offset: page * hostapi.MaxPage,
		})
		if err != nil {
			return nil, err
		}
		for _, s := range rows {
			idle := rowTime(s, "lastActiveAt").Add(time.Duration(e.cfg.SessionIdle) * time.Second)
			if now.Before(rowTime(s, "expiresAt")) && now.Before(idle) {
				live = append(live, s)
			}
		}
		if len(rows) < hostapi.MaxPage {
			return live, nil
		}
	}
}

func (e *Engine) sessionJSON(s hostapi.Row, current string) map[string]any {
	ua := rowString(s, "userAgent")
	return map[string]any{
		"id": rowString(s, "id"), "current": rowString(s, "id") == current,
		"createdAt": s["createdAt"], "lastActiveAt": s["lastActiveAt"], "expiresAt": s["expiresAt"],
		"ipAddress": rowString(s, "ipAddress"), "userAgent": ua, "device": describeDevice(ua),
	}
}

// GET /sessions
func (e *Engine) listSessions(ctx context.Context, req Request) Response {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	rows, err := e.userSessions(ctx, rowString(user, "id"))
	if err != nil {
		return e.storeError(err)
	}
	out := make([]map[string]any, 0, len(rows))
	for _, s := range rows {
		out = append(out, e.sessionJSON(s, rowString(session, "id")))
	}
	return jsonResponse(200, map[string]any{"sessions": out})
}

// POST /sessions/revoke {id}: ends one of your sessions. Ending the one
// you are using is the same as signing out. Ending another needs a fresh
// step-up, so a stolen cookie cannot lock the owner out.
func (e *Engine) revokeSession(ctx context.Context, req Request) Response {
	var body struct {
		ID string `json:"id"`
	}
	if !decodeBody(req, &body) || body.ID == "" {
		return errorResponse(400, "bad_request", "Send JSON with id.")
	}
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	if body.ID == rowString(session, "id") {
		return e.signOut(ctx, req)
	}
	if !e.stepUpFresh(session) {
		return errorResponse(403, "step_up_required", "Confirm it's you first: enter your password, a code or use a passkey.")
	}
	store := e.host.Store()
	target, err := store.FindOne(ctx, "session", hostapi.Where{"id": body.ID})
	if err != nil {
		return e.storeError(err)
	}
	if target == nil || rowString(target, "userId") != rowString(user, "id") {
		return errorResponse(404, "not_found", "No session with this id.")
	}
	if err := store.Delete(ctx, "session", hostapi.Where{"id": body.ID}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, rowString(user, "id"), "session.revoked", map[string]any{"reason": "user", "session": body.ID, "ip": clientIP(req)})
	return jsonResponse(200, map[string]any{"status": "revoked"})
}

// POST /sessions/revoke-others: signs out everywhere but here.
func (e *Engine) revokeOtherSessions(ctx context.Context, req Request) Response {
	session, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	n, err := e.revokeAll(ctx, rowString(user, "id"), rowString(session, "id"))
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, rowString(user, "id"), "session.revoked", map[string]any{"reason": "user_others", "count": n, "ip": clientIP(req)})
	return jsonResponse(200, map[string]any{"status": "revoked", "count": n})
}

// revokeAll deletes every session of the user except keep ("" keeps none),
// expired ones included, and reports how many it removed.
func (e *Engine) revokeAll(ctx context.Context, userID, keep string) (int, error) {
	store := e.host.Store()
	if keep == "" {
		n, err := store.Count(ctx, "session", hostapi.Where{"userId": userID})
		if err != nil {
			return 0, err
		}
		return n, store.Delete(ctx, "session", hostapi.Where{"userId": userID})
	}
	n := 0
	for {
		rows, err := store.FindMany(ctx, "session", hostapi.Query{Where: hostapi.Where{"userId": userID}, OrderBy: "createdAt", Limit: hostapi.MaxPage})
		if err != nil {
			return n, err
		}
		removed := 0
		for _, s := range rows {
			if id := rowString(s, "id"); id != keep {
				if err := store.Delete(ctx, "session", hostapi.Where{"id": id}); err != nil {
					return n, err
				}
				removed++
			}
		}
		n += removed
		if len(rows) < hostapi.MaxPage || removed == 0 {
			return n, nil
		}
	}
}

func (e *Engine) sessionsRoute(ctx context.Context, req Request, method, route string) (Response, bool) {
	switch {
	case method == "GET" && route == "/sessions":
		return e.listSessions(ctx, req), true
	case method == "POST" && route == "/sessions/revoke":
		return e.revokeSession(ctx, req), true
	case method == "POST" && route == "/sessions/revoke-others":
		return e.revokeOtherSessions(ctx, req), true
	}
	return Response{}, false
}

// describeDevice turns a user agent into a short label such as
// "Chrome on macOS", for people to recognise their devices. It is a hint,
// not proof: any client can send any user agent.
func describeDevice(ua string) map[string]any {
	browser, os, mobile := "", "", strings.Contains(ua, "Mobile") || strings.Contains(ua, "Android")
	for _, b := range []struct{ token, name string }{
		{"Edg/", "Edge"}, {"OPR/", "Opera"}, {"SamsungBrowser/", "Samsung Internet"}, {"Firefox/", "Firefox"},
		{"FxiOS/", "Firefox"}, {"CriOS/", "Chrome"}, {"Chrome/", "Chrome"}, {"Safari/", "Safari"},
		{"curl/", "curl"}, {"node", "Node.js"}, {"okhttp/", "Android app"}, {"CFNetwork/", "Apple app"},
	} {
		if strings.Contains(ua, b.token) {
			browser = b.name
			break
		}
	}
	for _, o := range []struct{ token, name string }{
		{"iPhone", "iOS"}, {"iPad", "iPadOS"}, {"Android", "Android"}, {"CrOS", "ChromeOS"},
		{"Mac OS X", "macOS"}, {"Macintosh", "macOS"}, {"Windows", "Windows"}, {"Linux", "Linux"},
	} {
		if strings.Contains(ua, o.token) {
			os = o.name
			break
		}
	}
	label := "Unknown device"
	switch {
	case browser != "" && os != "":
		label = browser + " on " + os
	case browser != "":
		label = browser
	case os != "":
		label = os
	}
	return map[string]any{"browser": browser, "os": os, "mobile": mobile, "label": label}
}
