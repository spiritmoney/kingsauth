package engine

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// PrivacyConfig is the toolkit for people's rights over their user data
// (GDPR, NDPR and laws like them): a copy of everything held, deletion with
// a grace period, and a record of what each person agreed to.
type PrivacyConfig struct {
	Enabled bool `json:"enabled"`
	// DeleteGraceDays: how long a deletion waits, so a mistake or a stolen
	// session can be undone. Default 14, at most 90.
	DeleteGraceDays *int `json:"deleteGraceDays"`
	// ConsentPurposes are the things people can agree to, such as
	// "marketing" or "analytics". Names of 1 to 40 letters, digits, dashes.
	ConsentPurposes []string `json:"consentPurposes"`
}

const (
	defaultDeleteGraceDays = 14
	maxExportRows          = 1000
	maxConsentVersion      = 64
)

func (e *Engine) checkPrivacyConfig() error {
	p := &e.cfg.Privacy
	if !p.Enabled {
		return nil
	}
	g := intOr(p.DeleteGraceDays, defaultDeleteGraceDays)
	if g < 0 || g > 90 {
		return &ConfigError{"privacy.deleteGraceDays", "Use 0 to 90 days."}
	}
	p.DeleteGraceDays = &g
	seen := map[string]bool{}
	for _, c := range p.ConsentPurposes {
		if !validPurpose(c) || seen[c] {
			return &ConfigError{"privacy.consentPurposes", "Use short, different names of letters, digits and dashes, such as \"marketing\"."}
		}
		seen[c] = true
	}
	return nil
}

func validPurpose(s string) bool {
	if s == "" || len(s) > 40 {
		return false
	}
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_') {
			return false
		}
	}
	return true
}

func (e *Engine) privacyRoute(ctx context.Context, req Request, method, route string) (Response, bool) {
	switch {
	case method == "GET" && route == "/privacy/export":
		return e.privacyExport(ctx, req), true
	case method == "GET" && route == "/privacy/delete":
		return e.privacyDeleteStatus(ctx, req), true
	case method == "POST" && route == "/privacy/delete":
		return e.privacyDelete(ctx, req), true
	case method == "POST" && route == "/privacy/delete/cancel":
		return e.privacyDeleteCancel(ctx, req), true
	case method == "GET" && route == "/privacy/consents":
		return e.privacyConsents(ctx, req), true
	case method == "POST" && route == "/privacy/consents":
		return e.privacyConsent(ctx, req), true
	}
	return Response{}, false
}

func iso(t time.Time) string { return t.UTC().Format(time.RFC3339) }

// exportFields copies named fields, so a secret added to a table later is never
// exported by accident.
func exportFields(r hostapi.Row, fields ...string) map[string]any {
	out := map[string]any{}
	for _, f := range fields {
		if v, ok := r[f]; ok && v != nil {
			out[f] = jsonValue2(f, v)
		}
	}
	return out
}

func jsonValue2(field string, v any) any {
	if field == "metadata" {
		return jsonValue(v)
	}
	return v
}

func (e *Engine) all(ctx context.Context, model string, where hostapi.Where, order string) ([]hostapi.Row, bool, error) {
	rows, err := e.host.Store().FindMany(ctx, model, hostapi.Query{Where: where, OrderBy: order, Desc: true, Limit: maxExportRows + 1})
	if err != nil {
		return nil, false, err
	}
	if len(rows) > maxExportRows {
		return rows[:maxExportRows], true, nil
	}
	return rows, false, nil
}

// GET /privacy/export: everything held about the signed-in person, as one
// JSON document. Needs a fresh step-up. Secrets (password hashes, keys,
// tokens, sealed shares) are never included; they would give nothing to
// the person and a lot to a thief.
func (e *Engine) privacyExport(ctx context.Context, req Request) Response {
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	uid := rowString(user, "id")
	by := hostapi.Where{"userId": uid}
	doc := map[string]any{
		"format": 1, "exportedAt": iso(e.host.Now()), "app": e.cfg.AppName,
		"user": exportFields(user, "id", "email", "name", "emailVerified", "image", "createdAt", "updatedAt", "role", "lastActiveAt"),
	}
	truncated := []string{}
	section := func(name, model, order string, fields ...string) error {
		rows, cut, err := e.all(ctx, model, by, order)
		if err != nil {
			return err
		}
		list := make([]map[string]any, 0, len(rows))
		for _, row := range rows {
			list = append(list, exportFields(row, fields...))
		}
		doc[name] = list
		if cut {
			truncated = append(truncated, name)
		}
		return nil
	}
	steps := []func() error{
		func() error { return section("signInMethods", "account", "createdAt", "id", "providerId", "createdAt") },
		func() error {
			return section("sessions", "session", "createdAt", "id", "userAgent", "ipAddress", "createdAt", "lastActiveAt", "expiresAt")
		},
		func() error {
			return section("passkeys", "passkey", "createdAt", "id", "name", "backedUp", "transports", "createdAt", "lastUsedAt")
		},
		func() error {
			return section("consents", "consent", "createdAt", "purpose", "granted", "version", "createdAt")
		},
		func() error {
			return section("wallets", "wallet", "createdAt", "id", "chain", "address", "accountAddress", "createdAt")
		},
		func() error {
			return section("walletTransactions", "wallet_tx", "createdAt", "id", "chain", "to", "value", "status", "hash", "kind", "asset", "method", "createdAt")
		},
		func() error {
			return section("auditEvents", "audit_event", "createdAt", "id", "type", "ipAddress", "metadata", "createdAt")
		},
		func() error {
			return section("apps", "oidc_consent", "createdAt", "clientId", "scope", "createdAt", "updatedAt")
		},
		func() error {
			return section("apiKeys", "api_key", "createdAt", "id", "name", "prefix", "orgId", "createdAt", "lastUsedAt", "revokedAt")
		},
		func() error {
			return section("memberships", "org_member", "createdAt", "orgId", "unitId", "role", "createdAt")
		},
	}
	for _, s := range steps {
		if err := s(); err != nil {
			return e.storeError(err)
		}
	}
	tf, err := e.twoFactorRow(ctx, uid)
	if err != nil {
		return e.storeError(err)
	}
	doc["twoStepVerification"] = map[string]any{"authenticatorApp": tf != nil && tf["totpEnabled"] == true}
	if d, err := e.host.Store().FindOne(ctx, "deletion_request", hostapi.Where{"id": uid}); err == nil && d != nil {
		doc["deletion"] = map[string]any{"requestedAt": iso(rowTime(d, "createdAt")), "deleteAt": iso(rowTime(d, "deleteAt"))}
	}
	doc["truncated"] = truncated
	e.audit(ctx, uid, "privacy.exported", map[string]any{"ip": clientIP(req)})
	resp := jsonResponse(200, doc)
	resp.Headers["content-disposition"] = `attachment; filename="user-data.json"`
	resp.Headers["cache-control"] = "no-store"
	return resp
}

func (e *Engine) deletionStatus(ctx context.Context, uid string) (map[string]any, error) {
	d, err := e.host.Store().FindOne(ctx, "deletion_request", hostapi.Where{"id": uid})
	if err != nil {
		return nil, err
	}
	if d == nil {
		return map[string]any{"scheduled": false}, nil
	}
	return map[string]any{"scheduled": true, "requestedAt": millis(rowTime(d, "createdAt")), "deleteAt": millis(rowTime(d, "deleteAt"))}, nil
}

// GET /privacy/delete
func (e *Engine) privacyDeleteStatus(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	out, err := e.deletionStatus(ctx, rowString(user, "id"))
	if err != nil {
		return e.storeError(err)
	}
	return jsonResponse(200, out)
}

// POST /privacy/delete: asks for the account and all its user data to be
// deleted after the grace period. Needs a fresh step-up. An organization
// the person alone owns, while others are still in it, must be handed on
// first.
func (e *Engine) privacyDelete(ctx context.Context, req Request) Response {
	_, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	uid := rowString(user, "id")
	if blocked, err := e.soleOwnerOf(ctx, uid); err != nil {
		return e.storeError(err)
	} else if blocked != "" {
		return errorResponse(409, "owns_organization", "You are the only owner of an organization that has other people in it. Give the owner role to someone else, or delete the organization, first.")
	}
	store := e.host.Store()
	if cur, err := store.FindOne(ctx, "deletion_request", hostapi.Where{"id": uid}); err != nil {
		return e.storeError(err)
	} else if cur == nil {
		now := e.host.Now()
		at := now.Add(time.Duration(*e.cfg.Privacy.DeleteGraceDays) * day)
		if _, err := store.Create(ctx, "deletion_request", hostapi.Row{"id": uid, "createdAt": millis(now), "deleteAt": millis(at)}); err != nil {
			return e.storeError(err)
		}
		e.audit(ctx, uid, "privacy.delete_requested", map[string]any{"deleteAt": millis(at), "ip": clientIP(req)})
		if e.cfg.Mailer {
			e.sendMail(ctx, hostapi.Message{
				To: rowString(user, "email"), Kind: "privacy-delete", Data: map[string]string{"deleteAt": fmt.Sprint(at.UnixMilli())},
				Subject: "Your " + e.cfg.AppName + " account will be deleted",
				Text: fmt.Sprintf("Your %s account and its user data will be deleted on %s.\n\nTo keep it, sign in and cancel the deletion before then. If you did not ask for this, cancel it and reset your password.\n",
					e.cfg.AppName, at.UTC().Format("2 January 2006")),
			})
		}
	}
	out, err := e.deletionStatus(ctx, uid)
	if err != nil {
		return e.storeError(err)
	}
	return jsonResponse(200, out)
}

// POST /privacy/delete/cancel
func (e *Engine) privacyDeleteCancel(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	uid := rowString(user, "id")
	if err := e.host.Store().Delete(ctx, "deletion_request", hostapi.Where{"id": uid}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, uid, "privacy.delete_cancelled", map[string]any{"ip": clientIP(req)})
	return jsonResponse(200, map[string]any{"scheduled": false})
}

// soleOwnerOf returns an organization the person alone owns and shares with
// others, or "".
func (e *Engine) soleOwnerOf(ctx context.Context, uid string) (string, error) {
	if !e.cfg.Organizations.Enabled {
		return "", nil
	}
	store := e.host.Store()
	mine, err := store.FindMany(ctx, "org_member", hostapi.Query{Where: hostapi.Where{"userId": uid, "unitId": "", "role": e.creatorRole}, Limit: hostapi.MaxPage})
	if err != nil {
		return "", err
	}
	for _, m := range mine {
		owners, err := store.Count(ctx, "org_member", hostapi.Where{"orgId": m["orgId"], "unitId": "", "role": e.creatorRole})
		if err != nil {
			return "", err
		}
		if owners > 1 {
			continue
		}
		everyone, err := store.FindMany(ctx, "org_member", hostapi.Query{Where: hostapi.Where{"orgId": m["orgId"]}, Limit: hostapi.MaxPage})
		if err != nil {
			return "", err
		}
		for _, o := range everyone {
			if rowString(o, "userId") != uid {
				return rowString(m, "orgId"), nil
			}
		}
	}
	return "", nil
}

// runDeletions deletes the accounts whose grace period is over.
func (e *Engine) runDeletions(ctx context.Context) (int, error) {
	store := e.host.Store()
	due, err := store.FindMany(ctx, "deletion_request", hostapi.Query{Before: &hostapi.Before{Field: "deleteAt", Millis: e.host.Now().UnixMilli() + 1}, OrderBy: "deleteAt", Limit: 200})
	if err != nil {
		return 0, err
	}
	n := 0
	for _, d := range due {
		uid := rowString(d, "id")
		if blocked, err := e.soleOwnerOf(ctx, uid); err != nil {
			return n, err
		} else if blocked != "" {
			e.audit(ctx, uid, "privacy.delete_postponed", map[string]any{"reason": "owns_organization"})
			continue
		}
		if err := e.eraseUser(ctx, uid); err != nil {
			return n, err
		}
		_ = store.Delete(ctx, "deletion_request", hostapi.Where{"id": uid})
		// What stays is a note that the deletion happened, with nothing to
		// say who it was.
		e.audit(ctx, "", "privacy.deleted", map[string]any{"user": e.keyedHash("privacy-deleted", uid)})
		n++
	}
	return n, nil
}

// eraseUser removes a person and everything about them, audit events
// included (they hold addresses and devices).
func (e *Engine) eraseUser(ctx context.Context, uid string) error {
	store := e.host.Store()
	if e.cfg.Organizations.Enabled {
		ms, err := store.FindMany(ctx, "org_member", hostapi.Query{Where: hostapi.Where{"userId": uid}, Limit: hostapi.MaxPage})
		if err != nil {
			return err
		}
		if err := store.Delete(ctx, "org_member", hostapi.Where{"userId": uid}); err != nil {
			return err
		}
		for _, m := range ms { // an organization left with no one is removed with them
			left, err := store.Count(ctx, "org_member", hostapi.Where{"orgId": m["orgId"]})
			if err != nil {
				return err
			}
			if left == 0 {
				if err := e.removeOrgData(ctx, rowString(m, "orgId")); err != nil {
					return err
				}
			}
		}
	}
	sessions, err := store.FindMany(ctx, "session", hostapi.Query{Where: hostapi.Where{"userId": uid}, Limit: hostapi.MaxPage})
	if err != nil {
		return err
	}
	for _, s := range sessions {
		_ = store.Delete(ctx, "sentinel_state", hostapi.Where{"id": "s:" + rowString(s, "id")})
	}
	_ = store.Delete(ctx, "sentinel_state", hostapi.Where{"id": "u:" + uid})
	if err := e.deleteUser(ctx, uid); err != nil {
		return err
	}
	return store.Delete(ctx, "audit_event", hostapi.Where{"userId": uid})
}

// ----- Consent records -----

// GET /privacy/consents[?history=1]: the latest answer for each purpose.
func (e *Engine) privacyConsents(ctx context.Context, req Request) Response {
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	rows, cut, err := e.all(ctx, "consent", hostapi.Where{"userId": rowString(user, "id")}, "createdAt")
	if err != nil {
		return e.storeError(err)
	}
	latest := map[string]map[string]any{}
	history := []map[string]any{}
	for _, row := range rows { // newest first
		entry := map[string]any{"purpose": rowString(row, "purpose"), "granted": row["granted"] == true, "version": rowString(row, "version"), "at": row["createdAt"]}
		history = append(history, entry)
		if _, ok := latest[rowString(row, "purpose")]; !ok {
			latest[rowString(row, "purpose")] = entry
		}
	}
	current := []map[string]any{}
	for _, p := range e.cfg.Privacy.ConsentPurposes {
		if l, ok := latest[p]; ok {
			current = append(current, l)
		} else {
			current = append(current, map[string]any{"purpose": p, "granted": false, "version": "", "at": nil})
		}
	}
	out := map[string]any{"consents": current}
	if strings.Contains(req.URL, "history=1") {
		out["history"], out["truncated"] = history, cut
	}
	return jsonResponse(200, out)
}

// POST /privacy/consents {purpose, granted, version?}: every answer is
// kept, with when it was given and which wording it was for. Withdrawing
// is the same call with granted false.
func (e *Engine) privacyConsent(ctx context.Context, req Request) Response {
	var body struct {
		Purpose string `json:"purpose"`
		Granted *bool  `json:"granted"`
		Version string `json:"version"`
	}
	if !decodeBody(req, &body) || body.Granted == nil {
		return errorResponse(400, "bad_request", "Send JSON with purpose and granted.")
	}
	_, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	known := false
	for _, p := range e.cfg.Privacy.ConsentPurposes {
		known = known || p == body.Purpose
	}
	if !known {
		return errorResponse(400, "unknown_purpose", "This purpose is not in privacy.consentPurposes.")
	}
	if len(body.Version) > maxConsentVersion {
		return errorResponse(400, "bad_request", fmt.Sprintf("version is at most %d characters.", maxConsentVersion))
	}
	id, _ := e.newID()
	uid := rowString(user, "id")
	if _, err := e.host.Store().Create(ctx, "consent", hostapi.Row{
		"id": id, "userId": uid, "purpose": body.Purpose, "granted": *body.Granted, "version": body.Version, "createdAt": millis(e.host.Now()),
	}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, uid, "privacy.consent", map[string]any{"purpose": body.Purpose, "granted": *body.Granted, "version": body.Version})
	return jsonResponse(200, map[string]any{"purpose": body.Purpose, "granted": *body.Granted, "version": body.Version})
}
