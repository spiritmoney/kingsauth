package engine

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Organizations: groups of people with nested units (teams, departments,
// branches), memberships with roles, and email invitations. There are no
// screens; you build them on these routes.

type OrganizationsConfig struct {
	Enabled bool `json:"enabled"`
	// MaxDepth is how deep units may nest. Default 8, at most 32.
	MaxDepth int `json:"maxDepth"`
	// InvitationSeconds is how long an invitation works. Default 7 days.
	InvitationSeconds int `json:"invitationSeconds"`
	// InvitationPage is where your screen to accept an invitation lives;
	// the emailed link is InvitationPage?token=... Default
	// "/accept-invitation".
	InvitationPage string `json:"invitationPage"`
}

const (
	defaultOrgDepth       = 8
	maxOrgDepth           = 32
	defaultInvitationLife = 7 * 24 * 60 * 60
	maxUnitsPerOrg        = hostapi.MaxPage
	defaultMemberPage     = 100
)

func (e *Engine) checkOrganizationsConfig() error {
	o := &e.cfg.Organizations
	if !o.Enabled {
		return nil
	}
	if o.MaxDepth <= 0 {
		o.MaxDepth = defaultOrgDepth
	}
	if o.MaxDepth > maxOrgDepth {
		return &ConfigError{"organizations.maxDepth", fmt.Sprintf("Use at most %d levels of units.", maxOrgDepth)}
	}
	if o.InvitationSeconds <= 0 {
		o.InvitationSeconds = defaultInvitationLife
	}
	if !e.cfg.Mailer {
		return &ConfigError{"email.mailer", "Organizations need a mailer: invitations are sent by email."}
	}
	var ok bool
	if o.InvitationPage, ok = e.safeRedirect(o.InvitationPage, "/accept-invitation"); !ok {
		return &ConfigError{"organizations.invitationPage", "Use a path on your site, such as /accept-invitation."}
	}
	return nil
}

func (e *Engine) orgRoute(ctx context.Context, req Request, method, route string, q url.Values) (Response, bool) {
	switch {
	case method == "POST" && route == "/org/create":
		return e.createOrg(ctx, req), true
	case method == "GET" && route == "/org/list":
		return e.listOrgs(ctx, req), true
	case method == "GET" && route == "/org/get":
		return e.getOrg(ctx, req, q), true
	case method == "POST" && route == "/org/update":
		return e.updateOrg(ctx, req), true
	case method == "POST" && route == "/org/delete":
		return e.deleteOrg(ctx, req), true
	case method == "POST" && route == "/org/unit/create":
		return e.createUnit(ctx, req), true
	case method == "POST" && route == "/org/unit/update":
		return e.updateUnit(ctx, req), true
	case method == "POST" && route == "/org/unit/delete":
		return e.deleteUnit(ctx, req), true
	case method == "GET" && route == "/org/members":
		return e.listMembers(ctx, req, q), true
	case method == "POST" && route == "/org/member/update":
		return e.updateMember(ctx, req), true
	case method == "POST" && route == "/org/member/remove":
		return e.removeMember(ctx, req), true
	case method == "POST" && route == "/org/invite":
		return e.invite(ctx, req), true
	case method == "GET" && route == "/org/invitations":
		return e.listInvitations(ctx, req, q), true
	case method == "POST" && route == "/org/invitation/revoke":
		return e.revokeInvitation(ctx, req), true
	case method == "GET" && route == "/org/invitation":
		return e.getInvitation(ctx, q), true
	case method == "POST" && route == "/org/invitation/accept":
		return e.acceptInvitation(ctx, req), true
	}
	return Response{}, false
}

// ----- Shared checks -----

// orgCall is a signed-in person acting inside one organization.
type orgCall struct {
	session, user hostapi.Row
	userID        string
	*orgScope
}

// openOrg loads the organization for a signed-in caller. Someone with no
// membership gets org_not_found, so ids cannot be probed.
func (e *Engine) openOrg(ctx context.Context, req Request, orgID string, stepUp bool) (*orgCall, *Response) {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return nil, r
	}
	if stepUp && !e.stepUpFresh(session) {
		r := errorResponse(403, "step_up_required", "Confirm it's you first: enter your password, a code or use a passkey.")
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

func orgNotFound() Response {
	return errorResponse(404, "org_not_found", "No organization with this id, or you are not a member.")
}

func orgForbidden() Response {
	return errorResponse(403, "forbidden", "Your role here does not allow this.")
}

// need answers forbidden unless the caller may do action at unitID, by
// role and then by the policy function.
func (e *Engine) need(ctx context.Context, c *orgCall, action, unitID string, resource map[string]any) *Response {
	return e.needPerms(ctx, c, action, unitID, e.permsAt(c.orgScope, unitID), resource)
}

func (e *Engine) needPerms(ctx context.Context, c *orgCall, action, unitID string, perms []string, resource map[string]any) *Response {
	role := Decision{Allowed: allows(perms, action)}
	if role.Allowed {
		role.Reason = "allowed by role in the organization"
	} else {
		role.Reason = "not allowed by role in the organization"
	}
	q := CanQuery{UserID: c.userID, Action: action, OrgID: rowString(c.org, "id"), UnitID: unitID, Resource: resource}
	if e.judge(ctx, c.user, nil, q, role, "route").Allowed {
		return nil
	}
	r := orgForbidden()
	return &r
}

// mayGrant answers when the caller may hand out role at unitID: the role
// must exist and hold nothing the caller does not hold there.
func (e *Engine) mayGrant(c *orgCall, role, unitID string) *Response {
	perms, ok := e.roles[role]
	if !ok {
		r := errorResponse(400, "invalid_role", "This role is not defined in permissions.roles.")
		return &r
	}
	if !covers(e.permsAt(c.orgScope, unitID), perms) {
		r := errorResponse(403, "role_too_high", "You cannot give a role with more rights than your own.")
		return &r
	}
	return nil
}

// mayRevoke answers when the caller may take membership m away or change
// it: they must hold everything its role holds. A role no longer in
// permissions.roles holds nothing.
func (e *Engine) mayRevoke(c *orgCall, m hostapi.Row) *Response {
	if !covers(e.permsAt(c.orgScope, rowString(m, "unitId")), e.rolePerms(rowString(m, "role"))) {
		r := errorResponse(403, "role_too_high", "You cannot change someone whose role has more rights than your own.")
		return &r
	}
	return nil
}

func cleanOrgName(s string) (string, bool) {
	s = strings.TrimSpace(s)
	return s, s != "" && len(s) <= 200
}

func validSlug(s string) bool {
	if len(s) < 2 || len(s) > 64 || s[0] == '-' || s[len(s)-1] == '-' {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
			return false
		}
	}
	return true
}

func orgJSON(o hostapi.Row) map[string]any {
	return map[string]any{"id": o["id"], "name": o["name"], "slug": o["slug"], "createdBy": o["createdBy"], "createdAt": o["createdAt"], "updatedAt": o["updatedAt"]}
}

func unitJSON(u hostapi.Row) map[string]any {
	return map[string]any{"id": u["id"], "orgId": u["orgId"], "parentId": u["parentId"], "name": u["name"], "createdAt": u["createdAt"], "updatedAt": u["updatedAt"]}
}

func memberJSON(m hostapi.Row) map[string]any {
	unit := any(nil)
	if s := rowString(m, "unitId"); s != "" {
		unit = s
	}
	return map[string]any{"id": m["id"], "orgId": m["orgId"], "userId": m["userId"], "unitId": unit, "role": m["role"], "createdAt": m["createdAt"]}
}

func invitationJSON(i hostapi.Row) map[string]any {
	unit := any(nil)
	if s := rowString(i, "unitId"); s != "" {
		unit = s
	}
	return map[string]any{"id": i["id"], "orgId": i["orgId"], "unitId": unit, "email": i["email"], "role": i["role"], "invitedBy": i["invitedBy"], "expiresAt": i["expiresAt"], "createdAt": i["createdAt"]}
}

func (e *Engine) slugFree(ctx context.Context, slug, exceptID string) (bool, error) {
	o, err := e.host.Store().FindOne(ctx, "organization", hostapi.Where{"slug": slug})
	return o == nil || rowString(o, "id") == exceptID, err
}

// ----- Organizations -----

// POST /org/create {name, slug?}: the caller becomes its first member with
// permissions.creatorRole.
func (e *Engine) createOrg(ctx context.Context, req Request) Response {
	session, _, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		Name string  `json:"name"`
		Slug *string `json:"slug"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with name.")
	}
	name, ok := cleanOrgName(body.Name)
	if !ok {
		return errorResponse(400, "invalid_name", "Use a name of 1 to 200 characters.")
	}
	store := e.host.Store()
	var slug any
	if body.Slug != nil {
		if !validSlug(*body.Slug) {
			return errorResponse(400, "invalid_slug", "Use 2 to 64 lower-case letters, digits and dashes, not starting or ending with a dash.")
		}
		free, err := e.slugFree(ctx, *body.Slug, "")
		if err != nil {
			return e.storeError(err)
		}
		if !free {
			return errorResponse(409, "slug_taken", "Another organization uses this slug.")
		}
		slug = *body.Slug
	}
	userID := rowString(session, "userId")
	now := millis(e.host.Now())
	id, err := e.newID()
	if err != nil {
		return e.storeError(err)
	}
	org, err := store.Create(ctx, "organization", hostapi.Row{"id": id, "name": name, "slug": slug, "createdBy": userID, "createdAt": now, "updatedAt": now})
	if err != nil {
		return e.storeError(err)
	}
	mid, err := e.newID()
	if err != nil {
		return e.storeError(err)
	}
	m, err := store.Create(ctx, "org_member", hostapi.Row{"id": mid, "orgId": id, "userId": userID, "unitId": "", "role": e.creatorRole, "createdAt": now, "updatedAt": now})
	if err != nil {
		_ = store.Delete(ctx, "organization", hostapi.Where{"id": id})
		return e.storeError(err)
	}
	e.audit(ctx, userID, "org.create", map[string]any{"orgId": id})
	return jsonResponse(200, map[string]any{"organization": orgJSON(org), "member": memberJSON(m)})
}

// GET /org/list: the organizations the caller belongs to, with the
// caller's memberships in each.
func (e *Engine) listOrgs(ctx context.Context, req Request) Response {
	session, _, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	store := e.host.Store()
	ms, err := store.FindMany(ctx, "org_member", hostapi.Query{Where: hostapi.Where{"userId": rowString(session, "userId")}, OrderBy: "createdAt", Limit: hostapi.MaxPage})
	if err != nil {
		return e.storeError(err)
	}
	byOrg := map[string][]any{}
	var order []string
	for _, m := range ms {
		id := rowString(m, "orgId")
		if _, ok := byOrg[id]; !ok {
			order = append(order, id)
		}
		byOrg[id] = append(byOrg[id], memberJSON(m))
	}
	out := []any{}
	for _, id := range order {
		o, err := store.FindOne(ctx, "organization", hostapi.Where{"id": id})
		if err != nil {
			return e.storeError(err)
		}
		if o != nil {
			j := orgJSON(o)
			j["memberships"] = byOrg[id]
			out = append(out, j)
		}
	}
	return jsonResponse(200, map[string]any{"organizations": out})
}

// GET /org/get?orgId=...: the organization, its units, and what the
// caller may do at the top level.
func (e *Engine) getOrg(ctx context.Context, req Request, q url.Values) Response {
	c, r := e.openOrg(ctx, req, q.Get("orgId"), false)
	if r != nil {
		return *r
	}
	if r := e.needPerms(ctx, c, "org:read", "", e.permsAnywhere(c.orgScope), nil); r != nil {
		return *r
	}
	units := []any{}
	for _, u := range c.units {
		units = append(units, unitJSON(u))
	}
	mine := []any{}
	for _, m := range c.mine {
		mine = append(mine, memberJSON(m))
	}
	return jsonResponse(200, map[string]any{"organization": orgJSON(c.org), "units": units, "memberships": mine, "permissions": dedupe(e.permsAt(c.orgScope, ""))})
}

func dedupe(in []string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, s := range in {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

// POST /org/update {orgId, name?, slug?}
func (e *Engine) updateOrg(ctx context.Context, req Request) Response {
	var body struct {
		OrgID string  `json:"orgId"`
		Name  *string `json:"name"`
		Slug  *string `json:"slug"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, false)
	if r != nil {
		return *r
	}
	if r := e.need(ctx, c, "org:update", "", nil); r != nil {
		return *r
	}
	change := hostapi.Row{"updatedAt": millis(e.host.Now())}
	if body.Name != nil {
		name, ok := cleanOrgName(*body.Name)
		if !ok {
			return errorResponse(400, "invalid_name", "Use a name of 1 to 200 characters.")
		}
		change["name"] = name
	}
	if body.Slug != nil {
		if !validSlug(*body.Slug) {
			return errorResponse(400, "invalid_slug", "Use 2 to 64 lower-case letters, digits and dashes, not starting or ending with a dash.")
		}
		free, err := e.slugFree(ctx, *body.Slug, body.OrgID)
		if err != nil {
			return e.storeError(err)
		}
		if !free {
			return errorResponse(409, "slug_taken", "Another organization uses this slug.")
		}
		change["slug"] = *body.Slug
	}
	org, err := e.host.Store().Update(ctx, "organization", hostapi.Where{"id": body.OrgID}, change)
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "org.update", map[string]any{"orgId": body.OrgID})
	return jsonResponse(200, map[string]any{"organization": orgJSON(org)})
}

// POST /org/delete {orgId}: needs a fresh step-up. Removes the units,
// memberships and invitations with it.
func (e *Engine) deleteOrg(ctx context.Context, req Request) Response {
	var body struct {
		OrgID string `json:"orgId"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, true)
	if r != nil {
		return *r
	}
	if r := e.need(ctx, c, "org:delete", "", nil); r != nil {
		return *r
	}
	if err := e.removeOrgData(ctx, body.OrgID); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "org.delete", map[string]any{"orgId": body.OrgID})
	return jsonResponse(200, map[string]any{"status": "deleted"})
}

// removeOrgData deletes an organization and everything that hangs off it.
func (e *Engine) removeOrgData(ctx context.Context, orgID string) error {
	store := e.host.Store()
	for _, model := range []string{"api_key", "scim_token", "scim_link", "org_invitation", "org_member", "org_unit"} {
		if err := store.Delete(ctx, model, hostapi.Where{"orgId": orgID}); err != nil {
			return err
		}
	}
	return store.Delete(ctx, "organization", hostapi.Where{"id": orgID})
}

// ----- Units -----

// POST /org/unit/create {orgId, parentId?, name}
func (e *Engine) createUnit(ctx context.Context, req Request) Response {
	var body struct {
		OrgID    string `json:"orgId"`
		ParentID string `json:"parentId"`
		Name     string `json:"name"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId and name.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, false)
	if r != nil {
		return *r
	}
	if body.ParentID != "" && c.units[body.ParentID] == nil {
		return errorResponse(404, "unit_not_found", "No unit with this id in this organization.")
	}
	if r := e.need(ctx, c, "unit:create", body.ParentID, nil); r != nil {
		return *r
	}
	name, ok := cleanOrgName(body.Name)
	if !ok {
		return errorResponse(400, "invalid_name", "Use a name of 1 to 200 characters.")
	}
	if c.depth(body.ParentID)+1 > e.cfg.Organizations.MaxDepth {
		return errorResponse(400, "unit_too_deep", fmt.Sprintf("Units nest at most %d levels deep (organizations.maxDepth).", e.cfg.Organizations.MaxDepth))
	}
	if len(c.units) >= maxUnitsPerOrg {
		return errorResponse(400, "unit_limit", fmt.Sprintf("An organization has at most %d units.", maxUnitsPerOrg))
	}
	id, err := e.newID()
	if err != nil {
		return e.storeError(err)
	}
	now := millis(e.host.Now())
	var parent any
	if body.ParentID != "" {
		parent = body.ParentID
	}
	u, err := e.host.Store().Create(ctx, "org_unit", hostapi.Row{"id": id, "orgId": body.OrgID, "parentId": parent, "name": name, "createdAt": now, "updatedAt": now})
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "org.unit.create", map[string]any{"orgId": body.OrgID, "unitId": id})
	return jsonResponse(200, map[string]any{"unit": unitJSON(u)})
}

// POST /org/unit/update {orgId, unitId, name?, parentId?}. parentId ""
// moves the unit to the top. Moving needs unit:update at both places.
func (e *Engine) updateUnit(ctx context.Context, req Request) Response {
	var body struct {
		OrgID    string  `json:"orgId"`
		UnitID   string  `json:"unitId"`
		Name     *string `json:"name"`
		ParentID *string `json:"parentId"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId and unitId.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, false)
	if r != nil {
		return *r
	}
	if c.units[body.UnitID] == nil {
		return errorResponse(404, "unit_not_found", "No unit with this id in this organization.")
	}
	if r := e.need(ctx, c, "unit:update", body.UnitID, nil); r != nil {
		return *r
	}
	change := hostapi.Row{"updatedAt": millis(e.host.Now())}
	if body.Name != nil {
		name, ok := cleanOrgName(*body.Name)
		if !ok {
			return errorResponse(400, "invalid_name", "Use a name of 1 to 200 characters.")
		}
		change["name"] = name
	}
	if body.ParentID != nil {
		p := *body.ParentID
		if p != "" && c.units[p] == nil {
			return errorResponse(404, "unit_not_found", "No unit with this id in this organization.")
		}
		if p != "" && c.below(p, body.UnitID) {
			return errorResponse(400, "invalid_parent", "A unit cannot move under itself or one of its own units.")
		}
		if r := e.need(ctx, c, "unit:update", p, nil); r != nil {
			return *r
		}
		if c.depth(p)+c.height(body.UnitID) > e.cfg.Organizations.MaxDepth {
			return errorResponse(400, "unit_too_deep", fmt.Sprintf("Units nest at most %d levels deep (organizations.maxDepth).", e.cfg.Organizations.MaxDepth))
		}
		if p == "" {
			change["parentId"] = nil
		} else {
			change["parentId"] = p
		}
	}
	u, err := e.host.Store().Update(ctx, "org_unit", hostapi.Where{"id": body.UnitID, "orgId": body.OrgID}, change)
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "org.unit.update", map[string]any{"orgId": body.OrgID, "unitId": body.UnitID})
	return jsonResponse(200, map[string]any{"unit": unitJSON(u)})
}

// height counts the levels from unitID down to its deepest unit (a unit
// with nothing under it is 1).
func (s *orgScope) height(unitID string) int {
	h := 1
	for id := range s.units {
		if id != unitID && s.below(id, unitID) {
			if d := s.depth(id) - s.depth(unitID) + 1; d > h {
				h = d
			}
		}
	}
	return h
}

// POST /org/unit/delete {orgId, unitId}: only an empty unit (no units
// under it). Its memberships and invitations go with it.
func (e *Engine) deleteUnit(ctx context.Context, req Request) Response {
	var body struct {
		OrgID  string `json:"orgId"`
		UnitID string `json:"unitId"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId and unitId.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, false)
	if r != nil {
		return *r
	}
	if c.units[body.UnitID] == nil {
		return errorResponse(404, "unit_not_found", "No unit with this id in this organization.")
	}
	if r := e.need(ctx, c, "unit:delete", body.UnitID, nil); r != nil {
		return *r
	}
	for _, u := range c.units {
		if rowString(u, "parentId") == body.UnitID {
			return errorResponse(409, "unit_not_empty", "Move or delete the units under this one first.")
		}
	}
	store := e.host.Store()
	for _, model := range []string{"org_invitation", "org_member"} {
		if err := store.Delete(ctx, model, hostapi.Where{"orgId": body.OrgID, "unitId": body.UnitID}); err != nil {
			return e.storeError(err)
		}
	}
	if e.cfg.SCIM.Enabled {
		if err := store.Delete(ctx, "scim_link", hostapi.Where{"orgId": body.OrgID, "kind": "group", "resourceId": body.UnitID}); err != nil {
			return e.storeError(err)
		}
	}
	if err := store.Delete(ctx, "org_unit", hostapi.Where{"id": body.UnitID, "orgId": body.OrgID}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "org.unit.delete", map[string]any{"orgId": body.OrgID, "unitId": body.UnitID})
	return jsonResponse(200, map[string]any{"status": "deleted"})
}

// ----- Members -----

// GET /org/members?orgId=...&unitId=...&limit=100&offset=0. Without
// unitId, members of the whole organization and every unit.
func (e *Engine) listMembers(ctx context.Context, req Request, q url.Values) Response {
	c, r := e.openOrg(ctx, req, q.Get("orgId"), false)
	if r != nil {
		return *r
	}
	unitID := q.Get("unitId")
	if unitID != "" && c.units[unitID] == nil {
		return errorResponse(404, "unit_not_found", "No unit with this id in this organization.")
	}
	if r := e.need(ctx, c, "member:read", unitID, nil); r != nil {
		return *r
	}
	limit, offset, ok := pageParams(q, defaultMemberPage)
	if !ok {
		return errorResponse(400, "bad_request", fmt.Sprintf("limit is 1 to %d and offset is 0 or more.", hostapi.MaxPage))
	}
	where := hostapi.Where{"orgId": c.org["id"]}
	if unitID != "" {
		where["unitId"] = unitID
	}
	store := e.host.Store()
	ms, err := store.FindMany(ctx, "org_member", hostapi.Query{Where: where, OrderBy: "createdAt", Limit: limit, Offset: offset})
	if err != nil {
		return e.storeError(err)
	}
	out := []any{}
	for _, m := range ms {
		j := memberJSON(m)
		u, err := store.FindOne(ctx, "user", hostapi.Where{"id": m["userId"]})
		if err != nil {
			return e.storeError(err)
		}
		if u != nil {
			j["user"] = map[string]any{"id": u["id"], "email": u["email"], "name": u["name"], "image": u["image"]}
		}
		out = append(out, j)
	}
	return jsonResponse(200, map[string]any{"members": out})
}

// findMember reads a membership of this organization.
func (e *Engine) findMember(ctx context.Context, orgID, memberID string) (hostapi.Row, *Response) {
	m, err := e.host.Store().FindOne(ctx, "org_member", hostapi.Where{"id": memberID, "orgId": orgID})
	if err != nil {
		r := e.storeError(err)
		return nil, &r
	}
	if m == nil {
		r := errorResponse(404, "member_not_found", "No membership with this id in this organization.")
		return nil, &r
	}
	return m, nil
}

// lastOwner reports whether m is the organization's only whole-organization
// membership with permissions.creatorRole, which must never go.
func (e *Engine) lastOwner(ctx context.Context, m hostapi.Row) (bool, error) {
	if rowString(m, "unitId") != "" || rowString(m, "role") != e.creatorRole {
		return false, nil
	}
	n, err := e.host.Store().Count(ctx, "org_member", hostapi.Where{"orgId": m["orgId"], "unitId": "", "role": e.creatorRole})
	return n <= 1, err
}

// POST /org/member/update {orgId, memberId, role}
func (e *Engine) updateMember(ctx context.Context, req Request) Response {
	var body struct {
		OrgID    string `json:"orgId"`
		MemberID string `json:"memberId"`
		Role     string `json:"role"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId, memberId and role.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, false)
	if r != nil {
		return *r
	}
	m, r := e.findMember(ctx, body.OrgID, body.MemberID)
	if r != nil {
		return *r
	}
	unitID := rowString(m, "unitId")
	if r := e.need(ctx, c, "member:update", unitID, map[string]any{"memberId": body.MemberID, "userId": m["userId"], "role": body.Role}); r != nil {
		return *r
	}
	// Changing someone's role takes their old rights away and gives the
	// new ones: the caller must hold both.
	if r := e.mayRevoke(c, m); r != nil {
		return *r
	}
	if r := e.mayGrant(c, body.Role, unitID); r != nil {
		return *r
	}
	if body.Role != e.creatorRole {
		last, err := e.lastOwner(ctx, m)
		if err != nil {
			return e.storeError(err)
		}
		if last {
			return errorResponse(400, "last_owner", "An organization always keeps at least one owner. Give the role to someone else first.")
		}
	}
	m, err := e.host.Store().Update(ctx, "org_member", hostapi.Where{"id": body.MemberID, "orgId": body.OrgID}, hostapi.Row{"role": body.Role, "updatedAt": millis(e.host.Now())})
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "org.member.update", map[string]any{"orgId": body.OrgID, "memberId": body.MemberID, "userId": m["userId"], "role": body.Role})
	return jsonResponse(200, map[string]any{"member": memberJSON(m)})
}

// POST /org/member/remove {orgId, memberId}. Anyone may remove their own
// membership (leave), unless they are the last owner.
func (e *Engine) removeMember(ctx context.Context, req Request) Response {
	var body struct {
		OrgID    string `json:"orgId"`
		MemberID string `json:"memberId"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId and memberId.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, false)
	if r != nil {
		return *r
	}
	m, r := e.findMember(ctx, body.OrgID, body.MemberID)
	if r != nil {
		return *r
	}
	if rowString(m, "userId") != c.userID {
		if r := e.need(ctx, c, "member:remove", rowString(m, "unitId"), map[string]any{"memberId": body.MemberID, "userId": m["userId"]}); r != nil {
			return *r
		}
		if r := e.mayRevoke(c, m); r != nil {
			return *r
		}
	}
	last, err := e.lastOwner(ctx, m)
	if err != nil {
		return e.storeError(err)
	}
	if last {
		return errorResponse(400, "last_owner", "An organization always keeps at least one owner. Give the role to someone else first.")
	}
	if err := e.host.Store().Delete(ctx, "org_member", hostapi.Where{"id": body.MemberID, "orgId": body.OrgID}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "org.member.remove", map[string]any{"orgId": body.OrgID, "memberId": body.MemberID, "userId": m["userId"]})
	return jsonResponse(200, map[string]any{"status": "removed"})
}

// ----- Invitations -----

// POST /org/invite {orgId, unitId?, email, role}. A second invitation for
// the same address and place replaces the first.
func (e *Engine) invite(ctx context.Context, req Request) Response {
	var body struct {
		OrgID  string `json:"orgId"`
		UnitID string `json:"unitId"`
		Email  string `json:"email"`
		Role   string `json:"role"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId, email and role.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, false)
	if r != nil {
		return *r
	}
	if body.UnitID != "" && c.units[body.UnitID] == nil {
		return errorResponse(404, "unit_not_found", "No unit with this id in this organization.")
	}
	if r := e.need(ctx, c, "invitation:create", body.UnitID, map[string]any{"email": strings.TrimSpace(body.Email), "role": body.Role}); r != nil {
		return *r
	}
	email, ok := normalizeEmail(body.Email)
	if !ok {
		return errorResponse(400, "invalid_email", "Enter a valid email address.")
	}
	if r := e.mayGrant(c, body.Role, body.UnitID); r != nil {
		return *r
	}
	if r := e.limit(ctx, req, "send-email", email); r != nil {
		return *r
	}
	store := e.host.Store()
	if err := store.Delete(ctx, "org_invitation", hostapi.Where{"orgId": body.OrgID, "unitId": body.UnitID, "email": email}); err != nil {
		return e.storeError(err)
	}
	token, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	id, err := e.newID()
	if err != nil {
		return e.storeError(err)
	}
	now := e.host.Now()
	inv, err := store.Create(ctx, "org_invitation", hostapi.Row{
		"id": id, "orgId": body.OrgID, "unitId": body.UnitID, "email": email, "role": body.Role,
		"tokenHash": e.keyedHash("org-invitation", token), "invitedBy": c.userID,
		"expiresAt": millis(now.Add(time.Duration(e.cfg.Organizations.InvitationSeconds) * time.Second)), "createdAt": millis(now),
	})
	if err != nil {
		return e.storeError(err)
	}
	link := withQuery(e.absolute(e.cfg.Organizations.InvitationPage), "token", token)
	unitName := ""
	if body.UnitID != "" {
		unitName = rowString(c.units[body.UnitID], "name")
	}
	e.sendMail(ctx, e.mailInvitation(email, link, rowString(c.org, "name"), unitName, body.Role, rowString(c.user, "name")))
	e.audit(ctx, c.userID, "org.invitation.create", map[string]any{"orgId": body.OrgID, "invitationId": id, "role": body.Role})
	return jsonResponse(200, map[string]any{"invitation": invitationJSON(inv)})
}

// GET /org/invitations?orgId=...: invitations not yet accepted or expired,
// at the places the caller may read them.
func (e *Engine) listInvitations(ctx context.Context, req Request, q url.Values) Response {
	c, r := e.openOrg(ctx, req, q.Get("orgId"), false)
	if r != nil {
		return *r
	}
	all, err := e.host.Store().FindMany(ctx, "org_invitation", hostapi.Query{Where: hostapi.Where{"orgId": c.org["id"]}, OrderBy: "createdAt", Desc: true, Limit: hostapi.MaxPage})
	if err != nil {
		return e.storeError(err)
	}
	now := e.host.Now()
	out := []any{}
	may := map[string]bool{}
	for _, inv := range all {
		if now.After(rowTime(inv, "expiresAt")) {
			continue
		}
		unit := rowString(inv, "unitId")
		ok, seen := may[unit]
		if !seen {
			ok = e.need(ctx, c, "invitation:read", unit, nil) == nil
			may[unit] = ok
		}
		if ok {
			out = append(out, invitationJSON(inv))
		}
	}
	return jsonResponse(200, map[string]any{"invitations": out})
}

// POST /org/invitation/revoke {orgId, invitationId}
func (e *Engine) revokeInvitation(ctx context.Context, req Request) Response {
	var body struct {
		OrgID        string `json:"orgId"`
		InvitationID string `json:"invitationId"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with orgId and invitationId.")
	}
	c, r := e.openOrg(ctx, req, body.OrgID, false)
	if r != nil {
		return *r
	}
	store := e.host.Store()
	inv, err := store.FindOne(ctx, "org_invitation", hostapi.Where{"id": body.InvitationID, "orgId": body.OrgID})
	if err != nil {
		return e.storeError(err)
	}
	if inv == nil {
		return errorResponse(404, "invitation_not_found", "No invitation with this id. It may have been accepted, revoked or replaced.")
	}
	if r := e.need(ctx, c, "invitation:revoke", rowString(inv, "unitId"), map[string]any{"invitationId": body.InvitationID}); r != nil {
		return *r
	}
	if err := store.Delete(ctx, "org_invitation", hostapi.Where{"id": body.InvitationID}); err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, c.userID, "org.invitation.revoke", map[string]any{"orgId": body.OrgID, "invitationId": body.InvitationID})
	return jsonResponse(200, map[string]any{"status": "revoked"})
}

// findInvitation reads a live invitation by its token.
func (e *Engine) findInvitation(ctx context.Context, token string) (hostapi.Row, *Response) {
	if token == "" || len(token) > 200 {
		r := errorResponse(400, "invalid_token", "This invitation link was used, has expired, or is not right.")
		return nil, &r
	}
	inv, err := e.host.Store().FindOne(ctx, "org_invitation", hostapi.Where{"tokenHash": e.keyedHash("org-invitation", token)})
	if err != nil {
		r := e.storeError(err)
		return nil, &r
	}
	if inv == nil || e.host.Now().After(rowTime(inv, "expiresAt")) {
		r := errorResponse(400, "invalid_token", "This invitation link was used, has expired, or is not right.")
		return nil, &r
	}
	return inv, nil
}

// GET /org/invitation?token=...: what the invitation is for, so your
// screen can show it before the person accepts. Needs no session.
func (e *Engine) getInvitation(ctx context.Context, q url.Values) Response {
	inv, r := e.findInvitation(ctx, q.Get("token"))
	if r != nil {
		return *r
	}
	store := e.host.Store()
	org, err := store.FindOne(ctx, "organization", hostapi.Where{"id": inv["orgId"]})
	if err != nil {
		return e.storeError(err)
	}
	if org == nil {
		return errorResponse(400, "invalid_token", "This invitation link was used, has expired, or is not right.")
	}
	j := invitationJSON(inv)
	delete(j, "invitedBy")
	j["organization"] = map[string]any{"id": org["id"], "name": org["name"], "slug": org["slug"]}
	if u := rowString(inv, "unitId"); u != "" {
		if unit, err := store.FindOne(ctx, "org_unit", hostapi.Where{"id": u}); err == nil && unit != nil {
			j["unit"] = map[string]any{"id": unit["id"], "name": unit["name"]}
		}
	}
	return jsonResponse(200, map[string]any{"invitation": j})
}

// POST /org/invitation/accept {token}: the signed-in person's verified
// email must be the invited one. Works once.
func (e *Engine) acceptInvitation(ctx context.Context, req Request) Response {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		Token string `json:"token"`
	}
	if !decodeBody(req, &body) {
		return errorResponse(400, "bad_request", "Send JSON with token.")
	}
	inv, r := e.findInvitation(ctx, body.Token)
	if r != nil {
		return *r
	}
	if rowString(user, "email") != rowString(inv, "email") {
		return errorResponse(403, "invitation_email_mismatch", "This invitation is for another email address. Sign in with the invited address.")
	}
	if v, _ := user["emailVerified"].(bool); !v {
		return errorResponse(403, "email_not_verified", "Confirm your email address first, then accept the invitation.")
	}
	store := e.host.Store()
	// Single use: only one request gets the row.
	inv, err := store.Consume(ctx, "org_invitation", hostapi.Where{"id": inv["id"], "tokenHash": inv["tokenHash"]})
	if err != nil {
		return e.storeError(err)
	}
	if inv == nil {
		return errorResponse(400, "invalid_token", "This invitation link was used, has expired, or is not right.")
	}
	userID := rowString(session, "userId")
	orgID, unitID := rowString(inv, "orgId"), rowString(inv, "unitId")
	if org, err := store.FindOne(ctx, "organization", hostapi.Where{"id": orgID}); err != nil || org == nil {
		if err != nil {
			return e.storeError(err)
		}
		return errorResponse(400, "invalid_token", "This invitation link was used, has expired, or is not right.")
	}
	if unitID != "" {
		if unit, err := store.FindOne(ctx, "org_unit", hostapi.Where{"id": unitID, "orgId": orgID}); err != nil || unit == nil {
			if err != nil {
				return e.storeError(err)
			}
			return errorResponse(400, "invalid_token", "This invitation link was used, has expired, or is not right.")
		}
	}
	existing, err := store.FindOne(ctx, "org_member", hostapi.Where{"orgId": orgID, "userId": userID, "unitId": unitID})
	if err != nil {
		return e.storeError(err)
	}
	if existing != nil {
		return errorResponse(409, "already_member", "You are already a member here. Ask an admin to change your role.")
	}
	id, err := e.newID()
	if err != nil {
		return e.storeError(err)
	}
	now := millis(e.host.Now())
	m, err := store.Create(ctx, "org_member", hostapi.Row{"id": id, "orgId": orgID, "userId": userID, "unitId": unitID, "role": inv["role"], "createdAt": now, "updatedAt": now})
	if err != nil {
		return e.storeError(err)
	}
	e.audit(ctx, userID, "org.invitation.accept", map[string]any{"orgId": orgID, "invitationId": inv["id"], "invitedBy": inv["invitedBy"], "role": inv["role"]})
	return jsonResponse(200, map[string]any{"member": memberJSON(m)})
}

func (e *Engine) mailInvitation(to, link, orgName, unitName, role, inviter string) hostapi.Message {
	where := orgName
	if unitName != "" {
		where = unitName + " in " + orgName
	}
	who := "You have"
	if inviter != "" {
		who = inviter + " has"
	}
	return hostapi.Message{
		To: to, Kind: "org-invitation",
		Data:    map[string]string{"url": link, "organization": orgName, "unit": unitName, "role": role, "inviter": inviter},
		Subject: fmt.Sprintf("You're invited to join %s on %s", orgName, e.cfg.AppName),
		Text:    fmt.Sprintf("%s been invited to join %s on %s as %s.\n\nOpen this link to accept:\n\n%s\n\nIt works once, for %s. If you were not expecting it, you can ignore this email.", who, where, e.cfg.AppName, role, link, lifeText(e.cfg.Organizations.InvitationSeconds)),
	}
}

func lifeText(seconds int) string {
	switch {
	case seconds%(24*60*60) == 0 && seconds >= 2*24*60*60:
		return fmt.Sprintf("%d days", seconds/(24*60*60))
	case seconds%(60*60) == 0 && seconds >= 2*60*60:
		return fmt.Sprintf("%d hours", seconds/(60*60))
	default:
		return fmt.Sprintf("%d minutes", (seconds+59)/60)
	}
}
