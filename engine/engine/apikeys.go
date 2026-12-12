package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// API keys let scripts and other servers call your API. A key belongs to a
// person or to an organization and carries a list of permissions. Only a
// keyed hash is stored; the key is shown once, and lists show its prefix.
//
// A person's key can do what its permissions say and what the person may
// still do, so it loses rights when they do, and stops when they are
// banned or deleted. An organization's key can do what its permissions
// say inside that organization; whoever makes it must hold them.

type APIKeysConfig struct {
	Enabled bool `json:"enabled"`
}

const (
	apiKeyPrefix       = "ka_"
	maxKeysPerOwner    = 50
	maxKeyLifetime     = 2 * 365 * 24 * 60 * 60
	keyUseWriteEvery   = time.Minute
	maxKeyPermissions  = 100
	maxKeyNameLength   = 100
	apiKeyPrefixLength = 8
)

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func apiKeyJSON(k hostapi.Row) map[string]any {
	var perms []string
	_ = json.Unmarshal([]byte(rowString(k, "permissions")), &perms)
	return map[string]any{
		"id": k["id"], "name": k["name"], "prefix": k["prefix"], "permissions": perms,
		"userId": k["userId"], "orgId": nilIfEmpty(rowString(k, "orgId")), "createdBy": k["createdBy"],
		"expiresAt": k["expiresAt"], "lastUsedAt": k["lastUsedAt"], "revokedAt": k["revokedAt"], "createdAt": k["createdAt"],
	}
}

func (e *Engine) apiKeyRoute(ctx context.Context, req Request, method, route string, q url.Values) (Response, bool) {
	switch {
	case method == "POST" && route == "/api-key/create":
		return e.createAPIKey(ctx, req), true
	case method == "GET" && route == "/api-key/list":
		return e.listAPIKeys(ctx, req, q), true
	case method == "POST" && route == "/api-key/revoke":
		return e.revokeAPIKey(ctx, req), true
	}
	return Response{}, false
}

// POST /api-key/create {name, permissions, expiresInSeconds?, orgId?}.
// Needs a fresh step-up. The answer holds the key, once.
func (e *Engine) createAPIKey(ctx context.Context, req Request) Response {
	var body struct {
		Name             string   `json:"name"`
		Permissions      []string `json:"permissions"`
		ExpiresInSeconds int      `json:"expiresInSeconds"`
		OrgID            string   `json:"orgId"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with name and permissions.")
	}
	session, user, r := e.requireStepUp(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowString(session, "userId")
	name := strings.TrimSpace(body.Name)
	if name == "" || len(name) > maxKeyNameLength {
		return errorResponse(400, "invalid_name", fmt.Sprintf("Use a key name of 1 to %d characters.", maxKeyNameLength))
	}
	if len(body.Permissions) == 0 || len(body.Permissions) > maxKeyPermissions {
		return errorResponse(400, "invalid_permissions", fmt.Sprintf("Give the key 1 to %d permissions.", maxKeyPermissions))
	}
	for _, p := range body.Permissions {
		if !validPermission(p) {
			return errorResponse(400, "invalid_permissions", fmt.Sprintf("%q is not a permission. Use \"resource:action\", \"resource:*\" or \"*\".", p))
		}
	}
	if body.ExpiresInSeconds < 0 || body.ExpiresInSeconds > maxKeyLifetime {
		return errorResponse(400, "bad_request", "expiresInSeconds is 0 (never) up to two years.")
	}
	where := hostapi.Where{"userId": userID, "orgId": ""}
	if body.OrgID != "" {
		c, r := e.openKeyOrg(ctx, session, user, body.OrgID)
		if r != nil {
			return *r
		}
		s := c.orgScope
		if r := e.need(ctx, c, "api-key:create", "", map[string]any{"permissions": body.Permissions}); r != nil {
			return *r
		}
		// Nobody makes a key stronger than themselves.
		if !covers(e.permsAt(s, ""), body.Permissions) {
			return errorResponse(403, "role_too_high", "You cannot give a key permissions you do not hold here.")
		}
		where = hostapi.Where{"orgId": body.OrgID}
	}
	store := e.host.Store()
	n, err := store.Count(ctx, "api_key", where)
	if err != nil {
		return e.storeError(err)
	}
	if n >= maxKeysPerOwner {
		return errorResponse(400, "api_key_limit", fmt.Sprintf("There are already %d keys. Revoke one you no longer use.", maxKeysPerOwner))
	}

	prefix, err := e.randomText(apiKeyPrefixLength)
	if err != nil {
		return e.storeError(err)
	}
	secret, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	key := apiKeyPrefix + prefix + "_" + secret
	id, err := e.newID()
	if err != nil {
		return e.storeError(err)
	}
	perms, _ := json.Marshal(dedupe(body.Permissions))
	now := e.host.Now()
	var expires any
	if body.ExpiresInSeconds > 0 {
		expires = millis(now.Add(time.Duration(body.ExpiresInSeconds) * time.Second))
	}
	row, err := store.Create(ctx, "api_key", hostapi.Row{
		"id": id, "userId": userID, "orgId": body.OrgID, "name": name, "prefix": apiKeyPrefix + prefix,
		"keyHash": e.keyedHash("api-key", key), "permissions": string(perms), "createdBy": userID,
		"expiresAt": expires, "lastUsedAt": nil, "revokedAt": nil, "createdAt": millis(now),
	})
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "api-key.create", map[string]any{"apiKeyId": id, "orgId": body.OrgID, "permissions": body.Permissions})
	return jsonResponse(200, map[string]any{"apiKey": apiKeyJSON(row), "key": key})
}

// randomText is n lower-case letters and digits.
func (e *Engine) randomText(n int) (string, error) {
	const alphabet = "abcdefghijkmnopqrstuvwxyz23456789"
	b, err := e.host.RandomBytes(n * 2)
	if err != nil {
		return "", err
	}
	out := make([]byte, 0, n)
	for i := 0; len(out) < n; i++ {
		if i == len(b) {
			if b, err = e.host.RandomBytes(n * 2); err != nil {
				return "", err
			}
			i = 0
		}
		if int(b[i]) < 256-256%len(alphabet) {
			out = append(out, alphabet[int(b[i])%len(alphabet)])
		}
	}
	return string(out), nil
}

// GET /api-key/list?orgId=...: the caller's own keys, or an
// organization's (needs api-key:read). Revoked keys are listed too.
func (e *Engine) listAPIKeys(ctx context.Context, req Request, q url.Values) Response {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	userID := rowString(session, "userId")
	where := hostapi.Where{"userId": userID, "orgId": ""}
	if orgID := q.Get("orgId"); orgID != "" {
		c, r := e.openKeyOrg(ctx, session, user, orgID)
		if r != nil {
			return *r
		}
		if r := e.need(ctx, c, "api-key:read", "", nil); r != nil {
			return *r
		}
		where = hostapi.Where{"orgId": orgID}
	}
	rows, err := e.host.Store().FindMany(ctx, "api_key", hostapi.Query{Where: where, OrderBy: "createdAt", Desc: true, Limit: maxKeysPerOwner * 4})
	if err != nil {
		return e.storeError(err)
	}
	out := []any{}
	for _, k := range rows {
		out = append(out, apiKeyJSON(k))
	}
	return jsonResponse(200, map[string]any{"apiKeys": out})
}

func (e *Engine) openKeyOrg(ctx context.Context, session, user hostapi.Row, orgID string) (*orgCall, *Response) {
	if !e.cfg.Organizations.Enabled {
		r := orgNotFound()
		return nil, &r
	}
	userID := rowString(session, "userId")
	s, err := e.loadScope(ctx, orgID, userID)
	if err != nil {
		r := e.storeError(err)
		return nil, &r
	}
	if s.org == nil || len(s.mine) == 0 {
		r := orgNotFound()
		return nil, &r
	}
	return &orgCall{session: session, user: user, userID: userID, orgScope: s}, nil
}

// POST /api-key/revoke {id}: your own key, or an organization's with
// api-key:revoke. It stops at once.
func (e *Engine) revokeAPIKey(ctx context.Context, req Request) Response {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		ID string `json:"id"`
	}
	if !decodeBody(req, &body) || body.ID == "" {
		return errorResponse(400, "bad_request", "Send JSON with id.")
	}
	store := e.host.Store()
	k, err := store.FindOne(ctx, "api_key", hostapi.Where{"id": body.ID})
	if err != nil {
		return e.storeError(err)
	}
	userID := rowString(session, "userId")
	notFound := errorResponse(404, "api_key_not_found", "No key with this id.")
	if k == nil {
		return notFound
	}
	if orgID := rowString(k, "orgId"); orgID != "" {
		c, r := e.openKeyOrg(ctx, session, user, orgID)
		if r != nil {
			return notFound
		}
		if r := e.need(ctx, c, "api-key:revoke", "", map[string]any{"apiKeyId": body.ID}); r != nil {
			return *r
		}
	} else if rowString(k, "userId") != userID {
		return notFound
	}
	if k["revokedAt"] == nil {
		if _, err := store.Update(ctx, "api_key", hostapi.Where{"id": body.ID}, hostapi.Row{"revokedAt": millis(e.host.Now())}); err != nil {
			return e.storeError(err)
		}
		e.audit(ctx, userID, "api-key.revoke", map[string]any{"apiKeyId": body.ID, "orgId": rowString(k, "orgId")})
	}
	return jsonResponse(200, map[string]any{"status": "revoked"})
}

// APIKeyInfo is what a live key is.
type APIKeyInfo struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	UserID      string   `json:"userId,omitempty"`
	OrgID       string   `json:"orgId,omitempty"`
	Permissions []string `json:"permissions"`
	ExpiresAt   any      `json:"expiresAt"`
}

// liveKey finds a key that is not revoked or expired, or nil, and notes
// when it was last used (at most once a minute).
func (e *Engine) liveKey(ctx context.Context, key string) (hostapi.Row, error) {
	if !strings.HasPrefix(key, apiKeyPrefix) || len(key) > 200 {
		return nil, nil
	}
	store := e.host.Store()
	k, err := store.FindOne(ctx, "api_key", hostapi.Where{"keyHash": e.keyedHash("api-key", key)})
	if err != nil || k == nil {
		return nil, err
	}
	now := e.host.Now()
	if k["revokedAt"] != nil || (k["expiresAt"] != nil && !now.Before(rowTime(k, "expiresAt"))) {
		return nil, nil
	}
	if k["lastUsedAt"] == nil || now.Sub(rowTime(k, "lastUsedAt")) >= keyUseWriteEvery {
		if _, err := store.Update(ctx, "api_key", hostapi.Where{"id": k["id"]}, hostapi.Row{"lastUsedAt": millis(now)}); err != nil {
			e.host.Log("warn", "could not note when an API key was used", map[string]any{"error": err.Error()})
		}
	}
	return k, nil
}

// VerifyAPIKey reports what a key is, or nil when it is not a live key.
// A person's key also needs its person to exist and not be banned.
func (e *Engine) VerifyAPIKey(ctx context.Context, key string) (*APIKeyInfo, error) {
	if !e.cfg.APIKeys.Enabled {
		return nil, fmt.Errorf("kingsauth: API keys are not turned on; add apiKeys: { enabled: true } to the auth file")
	}
	k, err := e.liveKey(ctx, key)
	if err != nil || k == nil {
		return nil, err
	}
	info := &APIKeyInfo{ID: rowString(k, "id"), Name: rowString(k, "name"), OrgID: rowString(k, "orgId"), ExpiresAt: k["expiresAt"]}
	_ = json.Unmarshal([]byte(rowString(k, "permissions")), &info.Permissions)
	if info.OrgID == "" {
		info.UserID = rowString(k, "userId")
		u, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": info.UserID})
		if err != nil {
			return nil, err
		}
		if u == nil || e.banned(u) {
			return nil, nil
		}
	}
	return info, nil
}

// canWithKey answers a CanQuery made with an API key.
func (e *Engine) canWithKey(ctx context.Context, key string, q CanQuery) (Decision, error) {
	k, err := e.liveKey(ctx, key)
	if err != nil {
		return Decision{}, err
	}
	if k == nil {
		return Decision{Reason: "the API key is not valid, has expired or was revoked"}, nil
	}
	// The key's permissions are a hard limit: not even the policy
	// function reaches past them.
	var scopes []string
	_ = json.Unmarshal([]byte(rowString(k, "permissions")), &scopes)
	if !allows(scopes, q.Action) {
		return Decision{Reason: "not in the key's permissions"}, nil
	}

	if orgID := rowString(k, "orgId"); orgID != "" {
		if q.OrgID == "" {
			q.OrgID = orgID
		}
		if q.OrgID != orgID {
			return Decision{Reason: "the key belongs to another organization"}, nil
		}
		s, err := e.loadScope(ctx, orgID, "")
		if err != nil {
			return Decision{}, err
		}
		if s.org == nil {
			return Decision{Reason: "the organization no longer exists"}, nil
		}
		if q.UnitID != "" && s.units[q.UnitID] == nil {
			return Decision{Reason: "no such unit in the organization"}, nil
		}
		return e.judge(ctx, nil, k, q, Decision{Allowed: true, Reason: "allowed by the key's permissions"}, "api-key"), nil
	}

	user, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": k["userId"]})
	if err != nil {
		return Decision{}, err
	}
	if user == nil {
		return Decision{Reason: "no such user"}, nil
	}
	if e.banned(user) {
		return Decision{Reason: "the user is banned"}, nil
	}
	// Within its permissions, a person's key can do what the person can.
	return e.decide(ctx, user, k, q, "api-key")
}
