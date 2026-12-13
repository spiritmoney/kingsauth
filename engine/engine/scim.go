//go:build enterprise

package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// SCIM 2.0 lets a company's identity provider (Okta, Entra and others)
// keep an organization's people in step with its directory: users become
// members of the organization, groups become units. Each organization has
// its own bearer tokens. A token can only ever see and change its own
// organization, and can never give anyone more than SCIM.DefaultRole.

const (
	scimTokenPrefix = "ksc_"
	maxSCIMTokens   = 20
	scimMaxCount    = 200
	scimUserSchema  = "urn:ietf:params:scim:schemas:core:2.0:User"
	scimGroupSchema = "urn:ietf:params:scim:schemas:core:2.0:Group"
	scimListSchema  = "urn:ietf:params:scim:api:messages:2.0:ListResponse"
	scimErrSchema   = "urn:ietf:params:scim:api:messages:2.0:Error"
	scimPatchSchema = "urn:ietf:params:scim:api:messages:2.0:PatchOp"
)

func (e *Engine) checkSCIMConfig() error {
	c := &e.cfg.SCIM
	if !c.Enabled {
		return nil
	}
	if !e.cfg.Organizations.Enabled {
		return &ConfigError{"scim.enabled", "SCIM provisions people into organizations. Turn on organizations first."}
	}
	if c.DefaultRole == "" {
		c.DefaultRole = "member"
	}
	if _, ok := e.roles[c.DefaultRole]; !ok {
		return &ConfigError{"scim.defaultRole", "This role is not defined in your auth file."}
	}
	for i, d := range c.AllowedDomains {
		c.AllowedDomains[i] = strings.ToLower(strings.TrimSpace(d))
	}
	return nil
}

func scimJSON(status int, v any) Response {
	b, _ := json.Marshal(v)
	return Response{Status: status, Headers: map[string]string{"content-type": "application/scim+json; charset=utf-8", "cache-control": "no-store"}, Body: string(b)}
}

func scimError(status int, scimType, detail string) Response {
	body := map[string]any{"schemas": []string{scimErrSchema}, "status": strconv.Itoa(status), "detail": detail}
	if scimType != "" {
		body["scimType"] = scimType
	}
	return scimJSON(status, body)
}

func (e *Engine) scimRoute(ctx context.Context, req Request, method, route string, q url.Values) (Response, bool) {
	if !e.cfg.SCIM.Enabled {
		return Response{}, false
	}
	switch {
	case method == "POST" && route == "/org/scim/token/create":
		return e.createSCIMToken(ctx, req), true
	case method == "GET" && route == "/org/scim/token/list":
		return e.listSCIMTokens(ctx, req, q), true
	case method == "POST" && route == "/org/scim/token/revoke":
		return e.revokeSCIMToken(ctx, req), true
	}
	if rest, ok := strings.CutPrefix(route, "/scim/v2"); ok && (rest == "" || strings.HasPrefix(rest, "/")) {
		return e.scimAPI(ctx, req, method, strings.Trim(rest, "/"), q), true
	}
	return Response{}, false
}

// ----- Tokens -----

func scimTokenJSON(t hostapi.Row) map[string]any {
	return map[string]any{"id": t["id"], "orgId": t["orgId"], "name": t["name"], "prefix": t["prefix"], "createdBy": t["createdBy"],
		"lastUsedAt": t["lastUsedAt"], "revokedAt": t["revokedAt"], "createdAt": t["createdAt"]}
}

// POST /org/scim/token/create {orgId, name}. Needs scim:manage and a fresh
// step-up. The token is in the answer, once.
func (e *Engine) createSCIMToken(ctx context.Context, req Request) Response {
	var body struct {
		OrgID string `json:"orgId"`
		Name  string `json:"name"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId and name.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, true)
	if r != nil {
		return *r
	}
	if r := e.need(ctx, c, "scim:manage", "", nil); r != nil {
		return *r
	}
	name, ok := cleanOrgName(body.Name)
	if !ok {
		return errorResponse(400, "invalid_name", "Use a name of 1 to 200 characters.")
	}
	store := e.host.Store()
	n, err := store.Count(ctx, "scim_token", hostapi.Where{"orgId": body.OrgID, "revokedAt": nil})
	if err != nil {
		return e.storeError(err)
	}
	if n >= maxSCIMTokens {
		return errorResponse(400, "scim_token_limit", fmt.Sprintf("There are already %d SCIM tokens. Revoke one you no longer use.", maxSCIMTokens))
	}
	prefix, err := e.randomText(apiKeyPrefixLength)
	if err != nil {
		return e.storeError(err)
	}
	secret, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	token := scimTokenPrefix + prefix + "_" + secret
	id, err := e.newID()
	if err != nil {
		return e.storeError(err)
	}
	row, err := store.Create(ctx, "scim_token", hostapi.Row{
		"id": id, "orgId": body.OrgID, "name": name, "prefix": scimTokenPrefix + prefix,
		"tokenHash": e.keyedHash("scim-token", token), "createdBy": c.userID, "createdAt": millis(e.host.Now()),
	})
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "scim.token.create", map[string]any{"orgId": body.OrgID, "tokenId": id})
	out := scimTokenJSON(row)
	out["token"] = token
	return jsonResponse(200, map[string]any{"token": out})
}

// GET /org/scim/token/list?orgId=...
func (e *Engine) listSCIMTokens(ctx context.Context, req Request, q url.Values) Response {
	c, r := e.openOrg(ctx, req, q.Get("orgId"), false)
	if r != nil {
		return *r
	}
	if r := e.need(ctx, c, "scim:manage", "", nil); r != nil {
		return *r
	}
	rows, err := e.host.Store().FindMany(ctx, "scim_token", hostapi.Query{Where: hostapi.Where{"orgId": q.Get("orgId")}, OrderBy: "createdAt", Limit: maxSCIMTokens * 5})
	if err != nil {
		return e.storeError(err)
	}
	out := make([]map[string]any, 0, len(rows))
	for _, t := range rows {
		out = append(out, scimTokenJSON(t))
	}
	return jsonResponse(200, map[string]any{"tokens": out})
}

// POST /org/scim/token/revoke {orgId, tokenId}
func (e *Engine) revokeSCIMToken(ctx context.Context, req Request) Response {
	var body struct {
		OrgID   string `json:"orgId"`
		TokenID string `json:"tokenId"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId and tokenId.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, true)
	if r != nil {
		return *r
	}
	if r := e.need(ctx, c, "scim:manage", "", nil); r != nil {
		return *r
	}
	t, err := e.host.Store().FindOne(ctx, "scim_token", hostapi.Where{"id": body.TokenID, "orgId": body.OrgID})
	if err != nil {
		return e.storeError(err)
	}
	if t == nil {
		return errorResponse(404, "not_found", "No SCIM token with this id in this organization.")
	}
	if t["revokedAt"] == nil {
		if _, err := e.host.Store().Update(ctx, "scim_token", hostapi.Where{"id": body.TokenID}, hostapi.Row{"revokedAt": millis(e.host.Now())}); err != nil {
			return e.storeError(err)
		}
		e.audit(ctx, c.userID, "scim.token.revoke", map[string]any{"orgId": body.OrgID, "tokenId": body.TokenID})
	}
	return jsonResponse(200, map[string]any{"status": "revoked"})
}

// ----- The SCIM API -----

type scimCall struct {
	e     *Engine
	ctx   context.Context
	orgID string
}

func (e *Engine) scimAPI(ctx context.Context, req Request, method, path string, q url.Values) Response {
	auth := header(req, "authorization")
	token, ok := strings.CutPrefix(auth, "Bearer ")
	var row hostapi.Row
	if ok && strings.HasPrefix(token, scimTokenPrefix) && len(token) < 200 {
		var err error
		if row, err = e.host.Store().FindOne(ctx, "scim_token", hostapi.Where{"tokenHash": e.keyedHash("scim-token", token)}); err != nil {
			e.host.Log("error", "host call failed", map[string]any{"error": err.Error()})
			return scimError(500, "", "KingsAuth could not reach the database.")
		}
	}
	if row == nil || row["revokedAt"] != nil {
		if r := e.limit(ctx, req, "scim-auth", ""); r != nil {
			return scimError(429, "", "Too many tries.")
		}
		return scimError(401, "", "A valid SCIM token is needed: Authorization: Bearer ksc_...")
	}
	now := e.host.Now()
	if last := rowTime(row, "lastUsedAt"); last.IsZero() || now.Sub(last) > keyUseWriteEvery {
		_, _ = e.host.Store().Update(ctx, "scim_token", hostapi.Where{"id": row["id"]}, hostapi.Row{"lastUsedAt": millis(now)})
	}
	c := &scimCall{e: e, ctx: ctx, orgID: rowString(row, "orgId")}
	if org, err := e.host.Store().FindOne(ctx, "organization", hostapi.Where{"id": c.orgID}); err != nil || org == nil {
		return scimError(401, "", "The organization of this token is gone.")
	}
	parts := strings.Split(path, "/")
	var resp Response
	var err error
	switch {
	case method == "GET" && path == "ServiceProviderConfig":
		resp = scimJSON(200, map[string]any{
			"schemas":               []string{"urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"},
			"patch":                 map[string]any{"supported": true},
			"bulk":                  map[string]any{"supported": false, "maxOperations": 0, "maxPayloadSize": 0},
			"filter":                map[string]any{"supported": true, "maxResults": scimMaxCount},
			"changePassword":        map[string]any{"supported": false},
			"sort":                  map[string]any{"supported": false},
			"etag":                  map[string]any{"supported": false},
			"authenticationSchemes": []map[string]any{{"type": "oauthbearertoken", "name": "Bearer token", "description": "A SCIM token from KingsAuth, one per organization", "primary": true}},
		})
	case method == "GET" && path == "ResourceTypes":
		resp = scimJSON(200, map[string]any{"schemas": []string{scimListSchema}, "totalResults": 2, "startIndex": 1, "itemsPerPage": 2, "Resources": []map[string]any{
			{"id": "User", "name": "User", "endpoint": "/Users", "schema": scimUserSchema},
			{"id": "Group", "name": "Group", "endpoint": "/Groups", "schema": scimGroupSchema},
		}})
	case method == "GET" && path == "Schemas":
		resp = scimJSON(200, map[string]any{"schemas": []string{scimListSchema}, "totalResults": 2, "startIndex": 1, "itemsPerPage": 2, "Resources": []map[string]any{
			{"id": scimUserSchema, "name": "User"}, {"id": scimGroupSchema, "name": "Group"},
		}})
	case len(parts) >= 1 && parts[0] == "Users" && len(parts) <= 2:
		resp, err = c.users(method, parts[1:], req, q)
	case len(parts) >= 1 && parts[0] == "Groups" && len(parts) <= 2:
		resp, err = c.groups(method, parts[1:], req, q)
	default:
		resp = scimError(404, "", "No SCIM resource at this path.")
	}
	if err != nil {
		e.host.Log("error", "host call failed", map[string]any{"error": err.Error()})
		return scimError(500, "", "KingsAuth could not reach the database.")
	}
	return resp
}

func (c *scimCall) location(kind, id string) string {
	return c.e.samlBase() + "/scim/v2/" + kind + "/" + id
}

func isoMillis(v any) string {
	f, _ := v.(float64)
	return time.UnixMilli(int64(f)).UTC().Format("2006-01-02T15:04:05Z")
}

// scimFilter understands `field eq "value"`, which is what identity
// providers send to find one resource. Anything else is refused.
func scimFilter(f string) (field, value string, ok bool) {
	f = strings.TrimSpace(f)
	if f == "" {
		return "", "", true
	}
	parts := strings.SplitN(f, " ", 3)
	if len(parts) != 3 || !strings.EqualFold(parts[1], "eq") {
		return "", "", false
	}
	v := strings.TrimSpace(parts[2])
	if len(v) < 2 || v[0] != '"' || v[len(v)-1] != '"' {
		return "", "", false
	}
	var s string
	if json.Unmarshal([]byte(v), &s) != nil {
		return "", "", false
	}
	return parts[0], s, true
}

func scimPage(q url.Values) (start, count int) {
	start, _ = strconv.Atoi(q.Get("startIndex"))
	if start < 1 {
		start = 1
	}
	count = 100
	if v := q.Get("count"); v != "" {
		count, _ = strconv.Atoi(v)
	}
	return start, max(0, min(count, scimMaxCount))
}

func scimList(resources []map[string]any, total, start int) Response {
	if resources == nil {
		resources = []map[string]any{}
	}
	return scimJSON(200, map[string]any{"schemas": []string{scimListSchema}, "totalResults": total, "startIndex": start, "itemsPerPage": len(resources), "Resources": resources})
}

// ----- Users -----

type scimUserIn struct {
	Schemas    []string `json:"schemas"`
	ExternalID *string  `json:"externalId"`
	UserName   *string  `json:"userName"`
	Display    *string  `json:"displayName"`
	Name       *struct {
		Formatted *string `json:"formatted"`
		Given     *string `json:"givenName"`
		Family    *string `json:"familyName"`
	} `json:"name"`
	Emails []struct {
		Value   string `json:"value"`
		Primary bool   `json:"primary"`
	} `json:"emails"`
	Active *scimBool `json:"active"`
}

// scimBool reads true/false and the strings "True"/"False" some providers send.
type scimBool bool

func (b *scimBool) UnmarshalJSON(d []byte) error {
	s := strings.ToLower(strings.Trim(string(d), `"`))
	switch s {
	case "true":
		*b = true
	case "false":
		*b = false
	default:
		return fmt.Errorf("not a boolean")
	}
	return nil
}

func (in *scimUserIn) email() string {
	if in.UserName != nil {
		return *in.UserName
	}
	for _, m := range in.Emails {
		if m.Primary {
			return m.Value
		}
	}
	if len(in.Emails) > 0 {
		return in.Emails[0].Value
	}
	return ""
}

func (in *scimUserIn) displayName() (string, bool) {
	switch {
	case in.Name != nil && in.Name.Formatted != nil:
		return *in.Name.Formatted, true
	case in.Name != nil && (in.Name.Given != nil || in.Name.Family != nil):
		var g, f string
		if in.Name.Given != nil {
			g = *in.Name.Given
		}
		if in.Name.Family != nil {
			f = *in.Name.Family
		}
		return strings.TrimSpace(g + " " + f), true
	case in.Display != nil:
		return *in.Display, true
	}
	return "", false
}

func (c *scimCall) link(kind, resourceID string) (hostapi.Row, error) {
	return c.e.host.Store().FindOne(c.ctx, "scim_link", hostapi.Where{"orgId": c.orgID, "kind": kind, "resourceId": resourceID})
}

func (c *scimCall) setLink(kind, resourceID string, externalID *string, active *bool) error {
	store := c.e.host.Store()
	l, err := c.link(kind, resourceID)
	if err != nil {
		return err
	}
	now := millis(c.e.host.Now())
	if l == nil {
		id, err := c.e.newID()
		if err != nil {
			return err
		}
		row := hostapi.Row{"id": id, "orgId": c.orgID, "kind": kind, "resourceId": resourceID, "externalId": "", "active": true, "createdAt": now, "updatedAt": now}
		if externalID != nil {
			row["externalId"] = *externalID
		}
		if active != nil {
			row["active"] = *active
		}
		_, err = store.Create(c.ctx, "scim_link", row)
		return err
	}
	upd := hostapi.Row{"updatedAt": now}
	if externalID != nil {
		upd["externalId"] = *externalID
	}
	if active != nil {
		upd["active"] = *active
	}
	_, err = store.Update(c.ctx, "scim_link", hostapi.Where{"id": l["id"]}, upd)
	return err
}

// userVisible: the person is a member of the organization, or was
// deactivated through SCIM (so the provider can turn them back on).
func (c *scimCall) userState(userID string) (user hostapi.Row, member hostapi.Row, link hostapi.Row, err error) {
	store := c.e.host.Store()
	if user, err = store.FindOne(c.ctx, "user", hostapi.Where{"id": userID}); err != nil || user == nil {
		return nil, nil, nil, err
	}
	if member, err = store.FindOne(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "userId": userID, "unitId": ""}); err != nil {
		return nil, nil, nil, err
	}
	if link, err = c.link("user", userID); err != nil {
		return nil, nil, nil, err
	}
	if member == nil && (link == nil || link["active"] != false) {
		// Visible only as a member of a unit; nobody here otherwise.
		other, err := store.FindOne(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "userId": userID})
		if err != nil || other == nil {
			return nil, nil, nil, err
		}
	}
	return user, member, link, nil
}

func (c *scimCall) userJSON(user, member, link hostapi.Row) map[string]any {
	active := member != nil
	out := map[string]any{
		"schemas": []string{scimUserSchema}, "id": user["id"], "userName": user["email"], "active": active,
		"meta":   map[string]any{"resourceType": "User", "created": isoMillis(user["createdAt"]), "lastModified": isoMillis(user["updatedAt"]), "location": c.location("Users", rowString(user, "id"))},
	}
	if rowString(user, "email") != "" {
		out["emails"] = []map[string]any{{"value": user["email"], "primary": true}}
	} else {
		// A person with no email (signed in with KingsChat). userName is
		// required by SCIM, so their id stands in for it.
		out["userName"] = user["id"]
	}
	if n := rowString(user, "name"); n != "" {
		out["displayName"] = n
		out["name"] = map[string]any{"formatted": n}
	}
	if link != nil && rowString(link, "externalId") != "" {
		out["externalId"] = link["externalId"]
	}
	return out
}

func (c *scimCall) domainOK(email string) bool {
	if len(c.e.cfg.SCIM.AllowedDomains) == 0 {
		return true
	}
	at := strings.LastIndexByte(email, '@')
	for _, d := range c.e.cfg.SCIM.AllowedDomains {
		if email[at+1:] == d {
			return true
		}
	}
	return false
}

func (c *scimCall) users(method string, rest []string, req Request, q url.Values) (Response, error) {
	store := c.e.host.Store()
	if len(rest) == 0 {
		switch method {
		case "GET":
			return c.listUsers(q)
		case "POST":
			var in scimUserIn
			if !decodeBody(req, &in) {
				return scimError(400, "invalidSyntax", "The body is not a valid SCIM user."), nil
			}
			email, ok := normalizeEmail(in.email())
			if !ok {
				return scimError(400, "invalidValue", "userName must be an email address."), nil
			}
			if !c.domainOK(email) {
				return scimError(400, "invalidValue", "This email address is not in the domains SCIM may provision."), nil
			}
			user, err := c.e.findUserByEmail(c.ctx, email)
			if err != nil {
				return Response{}, err
			}
			if user != nil {
				m, err := store.FindOne(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "userId": user["id"], "unitId": ""})
				if err != nil {
					return Response{}, err
				}
				l, err := c.link("user", rowString(user, "id"))
				if err != nil {
					return Response{}, err
				}
				if m != nil || l != nil {
					return scimError(409, "uniqueness", "This user already exists here."), nil
				}
				if v, _ := user["emailVerified"].(bool); !v {
					return scimError(409, "uniqueness", "An account with this email exists and is not confirmed, so it cannot be added."), nil
				}
			} else {
				name, _ := in.displayName()
				if user, err = c.e.createUser(c.ctx, email, name, false); err != nil {
					return Response{}, err
				}
			}
			uid := rowString(user, "id")
			active := in.Active == nil || bool(*in.Active)
			if err := c.setLink("user", uid, in.ExternalID, &active); err != nil {
				return Response{}, err
			}
			if active {
				if err := c.addMember(uid, ""); err != nil {
					return Response{}, err
				}
			}
			c.e.audit(c.ctx, uid, "scim.user.provisioned", map[string]any{"orgId": c.orgID})
			u, m, l, err := c.userState(uid)
			if err != nil {
				return Response{}, err
			}
			r := scimJSON(201, c.userJSON(u, m, l))
			r.Headers["location"] = c.location("Users", uid)
			return r, nil
		}
		return scimError(405, "", "Use GET or POST here."), nil
	}
	id := rest[0]
	user, member, link, err := c.userState(id)
	if err != nil {
		return Response{}, err
	}
	if user == nil {
		return scimError(404, "", "No user with this id."), nil
	}
	switch method {
	case "GET":
		return scimJSON(200, c.userJSON(user, member, link)), nil
	case "PUT", "PATCH":
		var in scimUserIn
		if method == "PUT" {
			if !decodeBody(req, &in) {
				return scimError(400, "invalidSyntax", "The body is not a valid SCIM user."), nil
			}
			if in.Active == nil {
				t := scimBool(true)
				in.Active = &t
			}
		} else {
			var perr string
			if in, perr = parsePatch(req.Body, patchUserTarget); perr != "" {
				return scimError(400, "invalidSyntax", perr), nil
			}
		}
		if in.UserName != nil || len(in.Emails) > 0 {
			if email, ok := normalizeEmail(in.email()); !ok || email != rowString(user, "email") {
				if method == "PUT" || in.UserName != nil {
					return scimError(400, "mutability", "The email address of a user cannot be changed through SCIM."), nil
				}
			}
		}
		if name, ok := in.displayName(); ok {
			if _, err := store.Update(c.ctx, "user", hostapi.Where{"id": id}, hostapi.Row{"name": strings.TrimSpace(name), "updatedAt": millis(c.e.host.Now())}); err != nil {
				return Response{}, err
			}
		}
		if in.ExternalID != nil || in.Active != nil {
			var a *bool
			if in.Active != nil {
				v := bool(*in.Active)
				a = &v
			}
			if err := c.setLink("user", id, in.ExternalID, a); err != nil {
				return Response{}, err
			}
		}
		if in.Active != nil {
			if bool(*in.Active) && member == nil {
				if err := c.addMember(id, ""); err != nil {
					return Response{}, err
				}
				c.e.audit(c.ctx, id, "scim.user.provisioned", map[string]any{"orgId": c.orgID})
			}
			if !bool(*in.Active) && member != nil {
				if blocked, err := c.deprovision(id); err != nil || blocked {
					if err != nil {
						return Response{}, err
					}
					return scimError(409, "mutability", "This is the organization's last owner and cannot be removed."), nil
				}
			}
		}
		u, m, l, err := c.userState(id)
		if err != nil {
			return Response{}, err
		}
		if u == nil { // deactivated and no link left
			u, m, l = user, nil, nil
		}
		return scimJSON(200, c.userJSON(u, m, l)), nil
	case "DELETE":
		if blocked, err := c.deprovision(id); err != nil {
			return Response{}, err
		} else if blocked {
			return scimError(409, "mutability", "This is the organization's last owner and cannot be removed."), nil
		}
		if err := store.Delete(c.ctx, "scim_link", hostapi.Where{"orgId": c.orgID, "kind": "user", "resourceId": id}); err != nil {
			return Response{}, err
		}
		return Response{Status: 204, Headers: map[string]string{"cache-control": "no-store"}}, nil
	}
	return scimError(405, "", "Use GET, PUT, PATCH or DELETE here."), nil
}

func (c *scimCall) listUsers(q url.Values) (Response, error) {
	field, value, ok := scimFilter(q.Get("filter"))
	if !ok {
		return scimError(400, "invalidFilter", `Only filters like userName eq "a@b.c" are supported.`), nil
	}
	start, count := scimPage(q)
	store := c.e.host.Store()
	// Everyone who is a member of the whole organization, then the
	// people SCIM turned off. Lookups by name or id are direct.
	var ids []string
	switch field {
	case "userName":
		email, ok := normalizeEmail(value)
		if ok {
			if u, err := c.e.findUserByEmail(c.ctx, email); err != nil {
				return Response{}, err
			} else if u != nil {
				ids = []string{rowString(u, "id")}
			}
		}
	case "id":
		ids = []string{value}
	case "externalId":
		rows, err := store.FindMany(c.ctx, "scim_link", hostapi.Query{Where: hostapi.Where{"orgId": c.orgID, "kind": "user", "externalId": value}, Limit: 10})
		if err != nil {
			return Response{}, err
		}
		for _, r := range rows {
			ids = append(ids, rowString(r, "resourceId"))
		}
	case "":
		total, err := store.Count(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "unitId": ""})
		if err != nil {
			return Response{}, err
		}
		rows, err := store.FindMany(c.ctx, "org_member", hostapi.Query{Where: hostapi.Where{"orgId": c.orgID, "unitId": ""}, OrderBy: "createdAt", Limit: max(count, 1), Offset: start - 1})
		if err != nil {
			return Response{}, err
		}
		var out []map[string]any
		if count > 0 {
			for _, m := range rows {
				u, mem, l, err := c.userState(rowString(m, "userId"))
				if err != nil {
					return Response{}, err
				}
				if u != nil {
					out = append(out, c.userJSON(u, mem, l))
				}
			}
		}
		return scimList(out, total, start), nil
	default:
		return scimError(400, "invalidFilter", "Filter on userName, externalId or id."), nil
	}
	var out []map[string]any
	for _, id := range ids {
		u, m, l, err := c.userState(id)
		if err != nil {
			return Response{}, err
		}
		if u != nil {
			out = append(out, c.userJSON(u, m, l))
		}
	}
	return scimList(out, len(out), 1), nil
}

func (c *scimCall) addMember(userID, unitID string) error {
	store := c.e.host.Store()
	m, err := store.FindOne(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "userId": userID, "unitId": unitID})
	if err != nil || m != nil {
		return err
	}
	id, err := c.e.newID()
	if err != nil {
		return err
	}
	now := millis(c.e.host.Now())
	_, err = store.Create(c.ctx, "org_member", hostapi.Row{"id": id, "orgId": c.orgID, "userId": userID, "unitId": unitID, "role": c.e.cfg.SCIM.DefaultRole, "createdAt": now, "updatedAt": now})
	return err
}

// deprovision takes a person out of the organization and every unit. When
// that leaves them in no organization at all, their sessions end too.
// blocked is true (and nothing is done) for the organization's last owner.
func (c *scimCall) deprovision(userID string) (blocked bool, err error) {
	store := c.e.host.Store()
	m, err := store.FindOne(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "userId": userID, "unitId": ""})
	if err != nil {
		return false, err
	}
	if m != nil {
		if last, err := c.e.lastOwner(c.ctx, m); err != nil || last {
			return last, err
		}
	}
	if err := store.Delete(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "userId": userID}); err != nil {
		return false, err
	}
	remaining, err := store.Count(c.ctx, "org_member", hostapi.Where{"userId": userID})
	if err != nil {
		return false, err
	}
	if remaining == 0 {
		if err := store.Delete(c.ctx, "session", hostapi.Where{"userId": userID}); err != nil {
			return false, err
		}
	}
	if _, err := store.Update(c.ctx, "scim_link", hostapi.Where{"orgId": c.orgID, "kind": "user", "resourceId": userID}, hostapi.Row{"active": false, "updatedAt": millis(c.e.host.Now())}); err != nil && err != hostapi.ErrNotFound {
		return false, err
	}
	c.e.audit(c.ctx, userID, "scim.user.deprovisioned", map[string]any{"orgId": c.orgID})
	return false, nil
}

// ----- Groups -----

type scimMember struct {
	Value string `json:"value"`
}

type scimGroupIn struct {
	ExternalID *string      `json:"externalId"`
	Display    *string      `json:"displayName"`
	Members    []scimMember `json:"members"`
	// SetMembers is true when Members replaces the whole list.
	SetMembers bool     `json:"-"`
	Add, Drop  []string `json:"-"`
}

func (c *scimCall) groupJSON(unit hostapi.Row, withMembers bool) (map[string]any, error) {
	id := rowString(unit, "id")
	out := map[string]any{
		"schemas": []string{scimGroupSchema}, "id": id, "displayName": unit["name"],
		"meta": map[string]any{"resourceType": "Group", "created": isoMillis(unit["createdAt"]), "lastModified": isoMillis(unit["updatedAt"]), "location": c.location("Groups", id)},
	}
	if l, err := c.link("group", id); err != nil {
		return nil, err
	} else if l != nil && rowString(l, "externalId") != "" {
		out["externalId"] = l["externalId"]
	}
	members := []map[string]any{}
	rows, err := c.e.host.Store().FindMany(c.ctx, "org_member", hostapi.Query{Where: hostapi.Where{"orgId": c.orgID, "unitId": id}, OrderBy: "createdAt", Limit: hostapi.MaxPage})
	if err != nil {
		return nil, err
	}
	for _, m := range rows {
		members = append(members, map[string]any{"value": m["userId"], "$ref": c.location("Users", rowString(m, "userId"))})
	}
	out["members"] = members
	return out, nil
}

func (c *scimCall) findUnit(id string) (hostapi.Row, error) {
	return c.e.host.Store().FindOne(c.ctx, "org_unit", hostapi.Where{"id": id, "orgId": c.orgID})
}

func (c *scimCall) groups(method string, rest []string, req Request, q url.Values) (Response, error) {
	store := c.e.host.Store()
	if len(rest) == 0 {
		switch method {
		case "GET":
			field, value, ok := scimFilter(q.Get("filter"))
			if !ok || (field != "" && field != "displayName" && field != "externalId" && field != "id") {
				return scimError(400, "invalidFilter", `Only filters like displayName eq "Team" are supported.`), nil
			}
			start, count := scimPage(q)
			units, err := store.FindMany(c.ctx, "org_unit", hostapi.Query{Where: hostapi.Where{"orgId": c.orgID}, OrderBy: "createdAt", Limit: hostapi.MaxPage})
			if err != nil {
				return Response{}, err
			}
			var matched []hostapi.Row
			for _, u := range units {
				keep := true
				switch field {
				case "displayName":
					keep = rowString(u, "name") == value
				case "id":
					keep = rowString(u, "id") == value
				case "externalId":
					l, err := c.link("group", rowString(u, "id"))
					if err != nil {
						return Response{}, err
					}
					keep = l != nil && rowString(l, "externalId") == value
				}
				if keep {
					matched = append(matched, u)
				}
			}
			var out []map[string]any
			for i := start - 1; i < len(matched) && len(out) < count; i++ {
				g, err := c.groupJSON(matched[i], true)
				if err != nil {
					return Response{}, err
				}
				out = append(out, g)
			}
			return scimList(out, len(matched), start), nil
		case "POST":
			var in scimGroupIn
			if !decodeBody(req, &in) || in.Display == nil {
				return scimError(400, "invalidSyntax", "The body is not a valid SCIM group."), nil
			}
			name, ok := cleanOrgName(*in.Display)
			if !ok {
				return scimError(400, "invalidValue", "displayName must be 1 to 200 characters."), nil
			}
			n, err := store.Count(c.ctx, "org_unit", hostapi.Where{"orgId": c.orgID})
			if err != nil {
				return Response{}, err
			}
			if n >= maxUnitsPerOrg {
				return scimError(400, "invalidValue", "The organization has as many units as it can have."), nil
			}
			if dup, err := store.FindOne(c.ctx, "org_unit", hostapi.Where{"orgId": c.orgID, "parentId": nil, "name": name}); err != nil {
				return Response{}, err
			} else if dup != nil {
				return scimError(409, "uniqueness", "A group with this name already exists."), nil
			}
			id, err := c.e.newID()
			if err != nil {
				return Response{}, err
			}
			now := millis(c.e.host.Now())
			unit, err := store.Create(c.ctx, "org_unit", hostapi.Row{"id": id, "orgId": c.orgID, "parentId": nil, "name": name, "createdAt": now, "updatedAt": now})
			if err != nil {
				return Response{}, err
			}
			if err := c.setLink("group", id, in.ExternalID, nil); err != nil {
				return Response{}, err
			}
			var ids []string
			for _, m := range in.Members {
				ids = append(ids, m.Value)
			}
			if msg, err := c.changeMembers(id, ids, nil, false); err != nil || msg != "" {
				if err != nil {
					return Response{}, err
				}
				return scimError(400, "invalidValue", msg), nil
			}
			c.e.audit(c.ctx, "", "scim.group.changed", map[string]any{"orgId": c.orgID, "unitId": id, "change": "created"})
			g, err := c.groupJSON(unit, true)
			if err != nil {
				return Response{}, err
			}
			r := scimJSON(201, g)
			r.Headers["location"] = c.location("Groups", id)
			return r, nil
		}
		return scimError(405, "", "Use GET or POST here."), nil
	}
	id := rest[0]
	unit, err := c.findUnit(id)
	if err != nil {
		return Response{}, err
	}
	if unit == nil {
		return scimError(404, "", "No group with this id."), nil
	}
	switch method {
	case "GET":
		g, err := c.groupJSON(unit, true)
		return scimJSON(200, g), err
	case "PUT", "PATCH":
		var in scimGroupIn
		if method == "PUT" {
			if !decodeBody(req, &in) {
				return scimError(400, "invalidSyntax", "The body is not a valid SCIM group."), nil
			}
			in.SetMembers = true
			for _, m := range in.Members {
				in.Add = append(in.Add, m.Value)
			}
		} else {
			var perr string
			if in, perr = parseGroupPatch(req.Body); perr != "" {
				return scimError(400, "invalidSyntax", perr), nil
			}
		}
		if in.Display != nil {
			name, ok := cleanOrgName(*in.Display)
			if !ok {
				return scimError(400, "invalidValue", "displayName must be 1 to 200 characters."), nil
			}
			if _, err := store.Update(c.ctx, "org_unit", hostapi.Where{"id": id}, hostapi.Row{"name": name, "updatedAt": millis(c.e.host.Now())}); err != nil {
				return Response{}, err
			}
		}
		if in.ExternalID != nil {
			if err := c.setLink("group", id, in.ExternalID, nil); err != nil {
				return Response{}, err
			}
		}
		if msg, err := c.changeMembers(id, in.Add, in.Drop, in.SetMembers); err != nil || msg != "" {
			if err != nil {
				return Response{}, err
			}
			return scimError(400, "invalidValue", msg), nil
		}
		c.e.audit(c.ctx, "", "scim.group.changed", map[string]any{"orgId": c.orgID, "unitId": id, "change": "updated"})
		unit, _ = c.findUnit(id)
		g, err := c.groupJSON(unit, true)
		return scimJSON(200, g), err
	case "DELETE":
		kids, err := store.Count(c.ctx, "org_unit", hostapi.Where{"orgId": c.orgID, "parentId": id})
		if err != nil {
			return Response{}, err
		}
		if kids > 0 {
			return scimError(409, "mutability", "Move or delete the units under this group first."), nil
		}
		for _, model := range []string{"org_invitation", "org_member", "scim_link"} {
			where := hostapi.Where{"orgId": c.orgID, "unitId": id}
			if model == "scim_link" {
				where = hostapi.Where{"orgId": c.orgID, "kind": "group", "resourceId": id}
			}
			if err := store.Delete(c.ctx, model, where); err != nil {
				return Response{}, err
			}
		}
		if err := store.Delete(c.ctx, "org_unit", hostapi.Where{"id": id, "orgId": c.orgID}); err != nil {
			return Response{}, err
		}
		c.e.audit(c.ctx, "", "scim.group.changed", map[string]any{"orgId": c.orgID, "unitId": id, "change": "deleted"})
		return Response{Status: 204, Headers: map[string]string{"cache-control": "no-store"}}, nil
	}
	return scimError(405, "", "Use GET, PUT, PATCH or DELETE here."), nil
}

// changeMembers adds and removes people in a unit. With replace, add is
// the whole list. A message is returned for a person who is not in the
// organization: SCIM puts people in groups, never into the organization.
func (c *scimCall) changeMembers(unitID string, add, drop []string, replace bool) (string, error) {
	store := c.e.host.Store()
	for _, uid := range add {
		m, err := store.FindOne(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "userId": uid, "unitId": ""})
		if err != nil {
			return "", err
		}
		if m == nil {
			return "User " + uid + " is not a member of this organization. Provision the user first.", nil
		}
	}
	if replace {
		rows, err := store.FindMany(c.ctx, "org_member", hostapi.Query{Where: hostapi.Where{"orgId": c.orgID, "unitId": unitID}, Limit: hostapi.MaxPage})
		if err != nil {
			return "", err
		}
		keep := map[string]bool{}
		for _, a := range add {
			keep[a] = true
		}
		for _, r := range rows {
			if !keep[rowString(r, "userId")] {
				drop = append(drop, rowString(r, "userId"))
			}
		}
	}
	for _, uid := range add {
		if err := c.addMember(uid, unitID); err != nil {
			return "", err
		}
	}
	for _, uid := range drop {
		if err := store.Delete(c.ctx, "org_member", hostapi.Where{"orgId": c.orgID, "userId": uid, "unitId": unitID}); err != nil {
			return "", err
		}
	}
	return "", nil
}

// ----- PATCH -----

type patchOp struct {
	Op    string          `json:"op"`
	Path  string          `json:"path"`
	Value json.RawMessage `json:"value"`
}

func readPatch(body string) ([]patchOp, string) {
	var p struct {
		Schemas []string  `json:"schemas"`
		Ops     []patchOp `json:"Operations"`
	}
	if json.Unmarshal([]byte(body), &p) != nil || len(p.Ops) == 0 || len(p.Ops) > 100 {
		return nil, "Send a SCIM PatchOp with 1 to 100 Operations."
	}
	for i := range p.Ops {
		p.Ops[i].Op = strings.ToLower(p.Ops[i].Op)
		if p.Ops[i].Op != "add" && p.Ops[i].Op != "replace" && p.Ops[i].Op != "remove" {
			return nil, "Operation " + strconv.Itoa(i+1) + " has an unknown op."
		}
	}
	return p.Ops, ""
}

func patchUserTarget(in *scimUserIn, path string, raw json.RawMessage, remove bool) string {
	set := func(dst **string, key string) string {
		var s string
		if json.Unmarshal(raw, &s) != nil && !remove {
			return key + " must be text."
		}
		*dst = &s
		return ""
	}
	if in.Name == nil {
		in.Name = &struct {
			Formatted *string `json:"formatted"`
			Given     *string `json:"givenName"`
			Family    *string `json:"familyName"`
		}{}
	}
	switch strings.ToLower(path) {
	case "active":
		var b scimBool
		if json.Unmarshal(raw, &b) != nil {
			return "active must be true or false."
		}
		in.Active = &b
	case "username":
		return set(&in.UserName, "userName")
	case "externalid":
		return set(&in.ExternalID, "externalId")
	case "displayname":
		return set(&in.Display, "displayName")
	case "name.formatted":
		return set(&in.Name.Formatted, "name.formatted")
	case "name.givenname":
		return set(&in.Name.Given, "name.givenName")
	case "name.familyname":
		return set(&in.Name.Family, "name.familyName")
	default:
		// Other attributes (phone numbers, titles) are not kept; ignoring
		// them lets providers that send them still sync.
	}
	return ""
}

func parsePatch(body string, apply func(*scimUserIn, string, json.RawMessage, bool) string) (scimUserIn, string) {
	var in scimUserIn
	ops, msg := readPatch(body)
	if msg != "" {
		return in, msg
	}
	for _, op := range ops {
		if op.Path == "" {
			var m map[string]json.RawMessage
			if json.Unmarshal(op.Value, &m) != nil {
				return in, "An operation without a path needs an object value."
			}
			for k, v := range m {
				if msg := apply(&in, k, v, op.Op == "remove"); msg != "" {
					return in, msg
				}
			}
			continue
		}
		if msg := apply(&in, op.Path, op.Value, op.Op == "remove"); msg != "" {
			return in, msg
		}
	}
	return in, ""
}

func parseGroupPatch(body string) (scimGroupIn, string) {
	var in scimGroupIn
	ops, msg := readPatch(body)
	if msg != "" {
		return in, msg
	}
	members := func(raw json.RawMessage) []string {
		var ms []scimMember
		if json.Unmarshal(raw, &ms) != nil {
			var one scimMember
			if json.Unmarshal(raw, &one) != nil {
				return nil
			}
			ms = []scimMember{one}
		}
		var out []string
		for _, m := range ms {
			out = append(out, m.Value)
		}
		return out
	}
	for _, op := range ops {
		path := strings.ToLower(op.Path)
		switch {
		case path == "displayname" || (path == "" && op.Op != "remove" && strings.Contains(string(op.Value), "displayName")):
			var s string
			if path == "" {
				var m struct {
					D *string      `json:"displayName"`
					M []scimMember `json:"members"`
				}
				if json.Unmarshal(op.Value, &m) != nil {
					return in, "The value is not valid."
				}
				if m.D != nil {
					in.Display = m.D
				}
				for _, x := range m.M {
					in.Add = append(in.Add, x.Value)
				}
			} else if json.Unmarshal(op.Value, &s) != nil {
				return in, "displayName must be text."
			} else {
				in.Display = &s
			}
		case path == "externalid":
			var s string
			if json.Unmarshal(op.Value, &s) != nil {
				return in, "externalId must be text."
			}
			in.ExternalID = &s
		case path == "members" || path == "":
			switch op.Op {
			case "add":
				in.Add = append(in.Add, members(op.Value)...)
			case "replace":
				in.SetMembers = true
				in.Add = members(op.Value)
			case "remove":
				if len(op.Value) > 0 {
					in.Drop = append(in.Drop, members(op.Value)...)
				} else {
					in.SetMembers = true
					in.Add = nil
				}
			}
		case strings.HasPrefix(path, "members[") && op.Op == "remove":
			// members[value eq "id"]
			if i := strings.Index(op.Path, `"`); i >= 0 {
				if j := strings.LastIndex(op.Path, `"`); j > i {
					in.Drop = append(in.Drop, op.Path[i+1:j])
				}
			}
		}
	}
	return in, ""
}
