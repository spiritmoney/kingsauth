//go:build enterprise

package engine

import (
	"context"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Sentinel: three attacks, three signals, one action each.
//
//   - Credential stuffing: one address failing against many accounts. The
//     address is flagged for a while; sign-ins from it are blocked, or
//     succeed only as sessions that must confirm themselves again.
//   - Impossible travel: a sign-in too far from the person's last one for
//     the time that passed.
//   - Session hijack: a session cookie that turns up in another browser, or
//     somewhere the session's owner could not have got to.
//
// "step_up" means the session's step-up is not fresh, so sensitive actions
// (organizations, API keys, connecting accounts, wallet limits) need the
// person to confirm again with POST /step-up, and GET /session says so under
// session.risk. "block" refuses the sign-in or ends the session.

const (
	sentinelStateTTL = 90 * 24 * time.Hour
	sentinelMaxHits  = 400
)

func validSentinelAction(a string) bool { return a == "off" || a == "step_up" || a == "block" }

func (e *Engine) checkSentinelConfig() error {
	c := &e.cfg.Sentinel
	if !c.Enabled {
		return nil
	}
	def := func(p *string, v string) {
		if *p == "" {
			*p = v
		}
	}
	def(&c.CredentialStuffing.Action, "block")
	def(&c.ImpossibleTravel.Action, "step_up")
	def(&c.SessionHijack.Action, "block")
	for name, a := range map[string]string{"credentialStuffing": c.CredentialStuffing.Action, "impossibleTravel": c.ImpossibleTravel.Action, "sessionHijack": c.SessionHijack.Action} {
		if !validSentinelAction(a) {
			return &ConfigError{"sentinel." + name + ".action", `Use "off", "step_up" or "block".`}
		}
	}
	s := &c.CredentialStuffing
	if s.Accounts <= 0 {
		s.Accounts = 10
	}
	if s.Failures <= 0 {
		s.Failures = 50
	}
	if s.WindowMinutes <= 0 {
		s.WindowMinutes = 15
	}
	if s.BlockMinutes <= 0 {
		s.BlockMinutes = 30
	}
	if s.Accounts < 2 || s.Accounts > 200 || s.Failures > 5000 || s.WindowMinutes > 24*60 || s.BlockMinutes > 7*24*60 {
		return &ConfigError{"sentinel.credentialStuffing", "Use at least 2 and at most 200 accounts, at most 5000 failures, a window of at most a day and a block of at most a week."}
	}
	t := &c.ImpossibleTravel
	if t.MaxSpeedKmh <= 0 {
		t.MaxSpeedKmh = 900
	}
	if t.MinDistanceKm <= 0 {
		t.MinDistanceKm = 200
	}
	geo := c.Geo.LatitudeHeader != "" && c.Geo.LongitudeHeader != ""
	if (c.Geo.LatitudeHeader == "") != (c.Geo.LongitudeHeader == "") {
		return &ConfigError{"sentinel.geo", "Name both latitudeHeader and longitudeHeader, or neither."}
	}
	if !geo && (t.Action != "off" && c.ImpossibleTravel.Action != "") {
		// Without a position there is nothing to compare; say so rather
		// than quietly doing nothing.
		if t.Action == "block" {
			return &ConfigError{"sentinel.geo", "Impossible travel needs the headers your CDN sets with the caller's position. Name them in sentinel.geo, or set impossibleTravel.action to \"off\"."}
		}
	}
	c.Geo.LatitudeHeader, c.Geo.LongitudeHeader = strings.ToLower(c.Geo.LatitudeHeader), strings.ToLower(c.Geo.LongitudeHeader)
	return nil
}

func (e *Engine) sentinelOn() bool { return e.cfg.Sentinel.Enabled }

func (e *Engine) trustedIP(req Request) bool {
	ip := clientIP(req)
	for _, t := range e.cfg.Sentinel.TrustedIPs {
		if t == ip {
			return true
		}
	}
	return false
}

func (e *Engine) callerGeo(req Request) *[2]float64 {
	g := e.cfg.Sentinel.Geo
	if g.LatitudeHeader == "" {
		return nil
	}
	lat, err1 := strconv.ParseFloat(strings.TrimSpace(header(req, g.LatitudeHeader)), 64)
	lon, err2 := strconv.ParseFloat(strings.TrimSpace(header(req, g.LongitudeHeader)), 64)
	if err1 != nil || err2 != nil || lat < -90 || lat > 90 || lon < -180 || lon > 180 || math.IsNaN(lat+lon) {
		return nil
	}
	return &[2]float64{lat, lon}
}

// distanceKm is the great-circle distance.
func distanceKm(a, b [2]float64) float64 {
	rad := math.Pi / 180
	dLat, dLon := (b[0]-a[0])*rad, (b[1]-a[1])*rad
	h := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(a[0]*rad)*math.Cos(b[0]*rad)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 6371 * 2 * math.Asin(math.Min(1, math.Sqrt(h)))
}

// tooFar reports whether getting from a to b in elapsed is impossible.
func (e *Engine) tooFar(a, b [2]float64, elapsed time.Duration) bool {
	t := e.cfg.Sentinel.ImpossibleTravel
	d := distanceKm(a, b)
	if d < t.MinDistanceKm {
		return false
	}
	hours := max(elapsed.Hours(), 1.0/60)
	return d/hours > t.MaxSpeedKmh
}

func sentinelBlocked(retryAfter time.Duration) Response {
	r := errorResponse(403, "sentinel_blocked", "Too many failed sign-ins came from this address. Try again later.")
	r.Headers["retry-after"] = strconv.Itoa(int(retryAfter.Seconds()))
	return r
}

func (e *Engine) ipKey(req Request) string {
	return e.keyedHash("sentinel-ip", clientIP(req))
}

// flaggedIP reports the action in force against this caller's address.
func (e *Engine) flaggedIP(ctx context.Context, req Request) (string, time.Time, error) {
	if clientIP(req) == "" || e.trustedIP(req) {
		return "", time.Time{}, nil
	}
	row, err := e.host.Store().FindOne(ctx, "sentinel_block", hostapi.Where{"id": e.ipKey(req)})
	if err != nil || row == nil {
		return "", time.Time{}, err
	}
	until := rowTime(row, "expiresAt")
	if !e.host.Now().Before(until) {
		return "", time.Time{}, nil
	}
	return rowString(row, "action"), until, nil
}

// sentinelGate runs before a password is looked at.
func (e *Engine) sentinelGate(ctx context.Context, req Request) *Response {
	if !e.sentinelOn() || e.cfg.Sentinel.CredentialStuffing.Action != "block" {
		return nil
	}
	action, until, err := e.flaggedIP(ctx, req)
	if err != nil || action != "block" {
		return nil // a failing store must not lock everyone out
	}
	r := sentinelBlocked(until.Sub(e.host.Now()))
	return &r
}

// sentinelFailure records a failed password sign-in and flags the address
// when it has failed against too many accounts.
func (e *Engine) sentinelFailure(ctx context.Context, req Request, account string) {
	c := e.cfg.Sentinel.CredentialStuffing
	if !e.sentinelOn() || c.Action == "off" || clientIP(req) == "" || e.trustedIP(req) {
		return
	}
	store := e.host.Store()
	now := e.host.Now()
	window := time.Duration(c.WindowMinutes) * time.Minute
	key := e.ipKey(req)
	id, _ := e.newID()
	if _, err := store.Create(ctx, "sentinel_hit", hostapi.Row{
		"id": id, "key": key, "subject": e.keyedHash("sentinel-account", account), "at": millis(now), "expiresAt": millis(now.Add(window)),
	}); err != nil {
		e.host.Log("warn", "sentinel could not record a failure", map[string]any{"error": err.Error()})
		return
	}
	rows, err := store.FindMany(ctx, "sentinel_hit", hostapi.Query{Where: hostapi.Where{"key": key}, OrderBy: "at", Desc: true, Limit: sentinelMaxHits})
	if err != nil {
		return
	}
	accounts, failures := map[string]bool{}, 0
	for _, r := range rows {
		if now.Sub(rowTime(r, "at")) <= window {
			accounts[rowString(r, "subject")] = true
			failures++
		}
	}
	if len(accounts) < c.Accounts && failures < c.Failures {
		return
	}
	until := now.Add(time.Duration(c.BlockMinutes) * time.Minute)
	if prev, _ := store.FindOne(ctx, "sentinel_block", hostapi.Where{"id": key}); prev != nil {
		_, _ = store.Update(ctx, "sentinel_block", hostapi.Where{"id": key}, hostapi.Row{"action": c.Action, "expiresAt": millis(until)})
		if now.Before(rowTime(prev, "expiresAt")) {
			return // already flagged; one alert per episode
		}
	} else if _, err := store.Create(ctx, "sentinel_block", hostapi.Row{"id": key, "action": c.Action, "createdAt": millis(now), "expiresAt": millis(until)}); err != nil {
		return
	}
	e.audit(ctx, "", "sentinel.credential_stuffing", map[string]any{"ip": clientIP(req), "accounts": len(accounts), "failures": failures, "action": c.Action})
}

// sentinelBefore runs when a session is about to start.
func (e *Engine) sentinelBefore(ctx context.Context, req Request, user hostapi.Row) (sentinelRisk, *Response) {
	var risk sentinelRisk
	if !e.sentinelOn() {
		return risk, nil
	}
	c := e.cfg.Sentinel
	uid := rowString(user, "id")
	// An address flagged for stuffing.
	if c.CredentialStuffing.Action != "off" {
		if action, _, err := e.flaggedIP(ctx, req); err == nil && action == "step_up" {
			risk.stepUp = true
			risk.reasons = append(risk.reasons, "credential_stuffing_address")
		}
	}
	// Travel since the last sign-in.
	risk.geo = e.callerGeo(req)
	if c.ImpossibleTravel.Action != "off" && risk.geo != nil {
		prev, err := e.host.Store().FindOne(ctx, "sentinel_state", hostapi.Where{"id": "u:" + uid})
		if from, ok := geoOf(prev); err == nil && ok {
			if e.tooFar(from, *risk.geo, e.host.Now().Sub(rowTime(prev, "at"))) {
				e.audit(ctx, uid, "sentinel.impossible_travel", map[string]any{"ip": clientIP(req), "kilometers": int(distanceKm(from, *risk.geo)), "action": c.ImpossibleTravel.Action})
				if c.ImpossibleTravel.Action == "block" {
					r := errorResponse(403, "sentinel_blocked", "This sign-in looks unusual, so it was stopped. Try again from your usual place, or use another way to confirm it is you.")
					return risk, &r
				}
				risk.stepUp = true
				risk.reasons = append(risk.reasons, "impossible_travel")
			}
		}
	}
	return risk, nil
}

// sentinelAfter remembers where the session and the person were.
func (e *Engine) sentinelAfter(ctx context.Context, req Request, sessionID, userID string, risk sentinelRisk) {
	if !e.sentinelOn() {
		return
	}
	now := millis(e.host.Now())
	row := func(id string) hostapi.Row {
		r := hostapi.Row{"id": id, "ua": normalizeUA(header(req, "user-agent")), "flagged": risk.stepUp, "reasons": strings.Join(risk.reasons, ","),
			"at": now, "expiresAt": millis(e.host.Now().Add(sentinelStateTTL))}
		r["geo"] = geoText(risk.geo)
		return r
	}
	store := e.host.Store()
	_, _ = store.Create(ctx, "sentinel_state", row("s:"+sessionID))
	if risk.geo != nil {
		u := row("u:" + userID)
		u["flagged"], u["reasons"] = false, ""
		if _, err := store.Update(ctx, "sentinel_state", hostapi.Where{"id": "u:" + userID}, u); err != nil {
			_, _ = store.Create(ctx, "sentinel_state", u)
		}
	}
}

func geoText(g *[2]float64) any {
	if g == nil {
		return nil
	}
	return strconv.FormatFloat(g[0], 'f', 3, 64) + "," + strconv.FormatFloat(g[1], 'f', 3, 64)
}

func geoOf(r hostapi.Row) ([2]float64, bool) {
	a, b, ok := strings.Cut(rowString(r, "geo"), ",")
	lat, err1 := strconv.ParseFloat(a, 64)
	lon, err2 := strconv.ParseFloat(b, 64)
	return [2]float64{lat, lon}, ok && err1 == nil && err2 == nil
}

// normalizeUA drops version numbers, so a browser updating itself does not
// look like a different browser.
func normalizeUA(ua string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(ua) {
		if r < '0' || r > '9' {
			b.WriteRune(r)
		}
	}
	s := b.String()
	if len(s) > 300 {
		s = s[:300]
	}
	return s
}

// sentinelSession runs for every request that carries a session cookie.
func (e *Engine) sentinelSession(ctx context.Context, req Request, session hostapi.Row) (hostapi.Row, bool) {
	c := e.cfg.Sentinel.SessionHijack
	if !e.sentinelOn() || c.Action == "off" {
		return session, true
	}
	store := e.host.Store()
	sid := rowString(session, "id")
	st, err := store.FindOne(ctx, "sentinel_state", hostapi.Where{"id": "s:" + sid})
	if err != nil || st == nil {
		return session, true // sessions from before Sentinel was on are left alone
	}
	if st["flagged"] == true {
		session = copyRow(session)
		session["stepUpAt"] = float64(0)
	}
	var reasons []string
	if ua := normalizeUA(header(req, "user-agent")); ua != rowString(st, "ua") && rowString(st, "ua") != "" {
		reasons = append(reasons, "browser_changed")
	}
	if geo := e.callerGeo(req); geo != nil && e.cfg.Sentinel.ImpossibleTravel.Action != "off" {
		if from, ok := geoOf(st); ok && e.tooFar(from, *geo, e.host.Now().Sub(rowTime(st, "at"))) {
			reasons = append(reasons, "location_jump")
		}
	}
	if len(reasons) == 0 || (st["flagged"] == true && c.Action == "step_up") {
		return session, true
	}
	e.audit(ctx, rowString(session, "userId"), "sentinel.session_hijack", map[string]any{"ip": clientIP(req), "reasons": reasons, "action": c.Action})
	if c.Action == "block" {
		_ = store.Delete(ctx, "session", hostapi.Where{"id": sid})
		_ = store.Delete(ctx, "sentinel_state", hostapi.Where{"id": "s:" + sid})
		return nil, false
	}
	_, _ = store.Update(ctx, "session", hostapi.Where{"id": sid}, hostapi.Row{"stepUpAt": float64(0)})
	_, _ = store.Update(ctx, "sentinel_state", hostapi.Where{"id": "s:" + sid}, hostapi.Row{"flagged": true, "reasons": strings.Join(reasons, ",")})
	session = copyRow(session)
	session["stepUpAt"] = float64(0)
	return session, true
}

func copyRow(r hostapi.Row) hostapi.Row {
	out := make(hostapi.Row, len(r))
	for k, v := range r {
		out[k] = v
	}
	return out
}

// sentinelCleared: the person confirmed it is them, so what the session
// looks like now becomes normal for it.
func (e *Engine) sentinelCleared(ctx context.Context, req Request, session hostapi.Row) {
	if !e.sentinelOn() {
		return
	}
	upd := hostapi.Row{"flagged": false, "reasons": "", "ua": normalizeUA(header(req, "user-agent")), "at": millis(e.host.Now())}
	if g := e.callerGeo(req); g != nil {
		upd["geo"] = geoText(g)
	}
	_, _ = e.host.Store().Update(ctx, "sentinel_state", hostapi.Where{"id": "s:" + rowString(session, "id")}, upd)
}

// sentinelInfo is what GET /session shows under session.risk.
func (e *Engine) sentinelInfo(ctx context.Context, session hostapi.Row) map[string]any {
	if !e.sentinelOn() {
		return nil
	}
	st, err := e.host.Store().FindOne(ctx, "sentinel_state", hostapi.Where{"id": "s:" + rowString(session, "id")})
	out := map[string]any{"flagged": false, "reasons": []string{}}
	if err != nil || st == nil || st["flagged"] != true {
		return out
	}
	out["flagged"] = true
	out["reasons"] = strings.Split(rowString(st, "reasons"), ",")
	return out
}
