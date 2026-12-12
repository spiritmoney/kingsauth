package engine

import (
	"context"
	"fmt"
	"strings"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Roles and permissions from auth.ts, checked here for KingsAuth's own
// routes and through auth.can on your server.

type PermissionsConfig struct {
	// Roles maps each role name to its permissions ("post:read",
	// "post:*", "*"). Empty means owner, admin and member as built in.
	Roles map[string][]string `json:"roles"`
	// CreatorRole is given to whoever creates an organization. Default
	// "owner". It must hold every built-in organization permission.
	CreatorRole string `json:"creatorRole"`
}

const (
	maxRoles          = 100
	maxPermsPerRole   = 200
	maxResourceFields = 50
)

func (e *Engine) checkPermissionsConfig() error {
	p := &e.cfg.Permissions
	if len(p.Roles) > 0 {
		if len(p.Roles) > maxRoles {
			return &ConfigError{"permissions.roles", fmt.Sprintf("Define at most %d roles.", maxRoles)}
		}
		roles := map[string][]string{}
		for name, perms := range p.Roles {
			if !validPart(name) {
				return &ConfigError{"permissions.roles", fmt.Sprintf("%q is not a role name. Use lower-case letters, digits, \"-\", \"_\" and \".\".", name)}
			}
			if len(perms) > maxPermsPerRole {
				return &ConfigError{"permissions.roles." + name, fmt.Sprintf("Give a role at most %d permissions.", maxPermsPerRole)}
			}
			for _, perm := range perms {
				if !validPermission(perm) {
					return &ConfigError{"permissions.roles." + name, fmt.Sprintf("%q is not a permission. Use \"resource:action\", \"resource:*\" or \"*\", in lower case.", perm)}
				}
			}
			roles[name] = append([]string(nil), perms...)
		}
		e.roles = roles
	}
	if p.CreatorRole != "" {
		e.creatorRole = p.CreatorRole
	}
	if e.cfg.Organizations.Enabled {
		perms, ok := e.roles[e.creatorRole]
		if !ok {
			return &ConfigError{"permissions.creatorRole", fmt.Sprintf("Add a %q role to permissions.roles, or set creatorRole to one of your roles.", e.creatorRole)}
		}
		if !covers(perms, builtinActions) {
			return &ConfigError{"permissions.creatorRole", fmt.Sprintf("The %q role must hold every organization permission (\"*\" is simplest): whoever creates an organization has to be able to look after it.", e.creatorRole)}
		}
	}
	return nil
}

// CanQuery asks whether someone may do something. With no OrgID, the
// user's app-wide role (user.role, set with auth.setRole) is checked;
// with one, their memberships in that organization.
type CanQuery struct {
	UserID string `json:"userId"`
	// APIKey, instead of UserID, asks about an API key.
	APIKey string `json:"apiKey,omitempty"`
	Action string `json:"action"`
	OrgID  string `json:"orgId,omitempty"`
	UnitID string `json:"unitId,omitempty"`
	// Resource describes what is acted on, for your policy function.
	Resource map[string]any `json:"resource,omitempty"`
}

// Decision is the answer, with why.
type Decision struct {
	Allowed bool   `json:"allowed"`
	Reason  string `json:"reason"`
}

// Can answers a CanQuery.
func (e *Engine) Can(ctx context.Context, q CanQuery) (Decision, error) {
	if !validPermission(q.Action) || strings.Contains(q.Action, "*") {
		return Decision{}, fmt.Errorf("kingsauth: %q is not an action; use \"resource:verb\"", q.Action)
	}
	if len(q.Resource) > maxResourceFields {
		return Decision{}, fmt.Errorf("kingsauth: describe the resource in at most %d fields", maxResourceFields)
	}
	if q.APIKey != "" {
		if !e.cfg.APIKeys.Enabled {
			return Decision{}, fmt.Errorf("kingsauth: API keys are not turned on; add apiKeys: { enabled: true } to the auth file")
		}
		return e.canWithKey(ctx, q.APIKey, q)
	}
	user, err := e.host.Store().FindOne(ctx, "user", hostapi.Where{"id": q.UserID})
	if err != nil {
		return Decision{}, err
	}
	if user == nil || q.UserID == "" {
		return Decision{Reason: "no such user"}, nil
	}
	if e.banned(user) {
		return Decision{Reason: "the user is banned"}, nil
	}
	return e.decide(ctx, user, nil, q, "server")
}

// decide checks roles, then the policy function, for a user known to
// exist.
func (e *Engine) decide(ctx context.Context, user, key hostapi.Row, q CanQuery, via string) (Decision, error) {
	role, err := e.byRole(ctx, user, q)
	if err != nil {
		return Decision{}, err
	}
	return e.judge(ctx, user, key, q, role, via), nil
}

// byRole is the answer from roles alone.
func (e *Engine) byRole(ctx context.Context, user hostapi.Row, q CanQuery) (Decision, error) {
	var perms []string
	where := "app-wide role"
	if q.OrgID == "" {
		perms = e.rolePerms(rowString(user, "role"))
	} else {
		s, err := e.loadScope(ctx, q.OrgID, rowString(user, "id"))
		if err != nil {
			return Decision{}, err
		}
		if s.org == nil || len(s.mine) == 0 {
			return Decision{Reason: "not a member of the organization"}, nil
		}
		if q.UnitID != "" && s.units[q.UnitID] == nil {
			return Decision{Reason: "no such unit in the organization"}, nil
		}
		perms = e.permsAt(s, q.UnitID)
		where = "role in the organization"
	}
	if allows(perms, q.Action) {
		return Decision{Allowed: true, Reason: "allowed by " + where}, nil
	}
	return Decision{Reason: "not allowed by " + where}, nil
}

// POST /can {action, orgId?, unitId?}: may the signed-in person do this?
// For showing or hiding parts of your screens; your server still checks.
func (e *Engine) canRoute(ctx context.Context, req Request) Response {
	session, user, r := e.requireSession(ctx, req)
	if r != nil {
		return *r
	}
	var body struct {
		Action   string         `json:"action"`
		OrgID    string         `json:"orgId"`
		UnitID   string         `json:"unitId"`
		Resource map[string]any `json:"resource"`
	}
	if !decodeBody(req, &body) || !validPermission(body.Action) || strings.Contains(body.Action, "*") || len(body.Resource) > maxResourceFields {
		return errorResponse(400, "bad_request", "Send JSON with action, such as \"post:delete\", and optionally orgId and unitId.")
	}
	d, err := e.decide(ctx, user, nil, CanQuery{UserID: rowString(session, "userId"), Action: body.Action, OrgID: body.OrgID, UnitID: body.UnitID, Resource: body.Resource}, "route")
	if err != nil {
		return e.storeError(err)
	}
	return jsonResponse(200, map[string]any{"allowed": d.Allowed})
}

// judge asks the developer's policy function, when there is one, after
// roles have answered. "allow" and "deny" win over roles and are written
// to the audit log with the policy's reason. A policy that fails or
// answers something else denies: it fails closed.
//
// user is nil for an organization's API key; key is nil unless an API key
// is in use.
func (e *Engine) judge(ctx context.Context, user, key hostapi.Row, q CanQuery, role Decision, via string) Decision {
	p := e.host.Policies()
	if p == nil {
		return role
	}
	pq := hostapi.PolicyQuery{
		Action: q.Action, OrgID: q.OrgID, UnitID: q.UnitID, Resource: q.Resource,
		AllowedByRole: role.Allowed, RoleReason: role.Reason, Via: via,
	}
	userID := rowString(user, "id")
	if user != nil {
		pq.User = map[string]any{"id": user["id"], "email": user["email"], "name": user["name"], "role": user["role"]}
	}
	meta := map[string]any{"action": q.Action, "orgId": q.OrgID, "unitId": q.UnitID, "allowedByRole": role.Allowed, "via": via}
	if key != nil {
		pq.APIKey = map[string]any{"id": key["id"], "name": key["name"], "orgId": nilIfEmpty(rowString(key, "orgId"))}
		meta["apiKeyId"] = key["id"]
		if userID == "" {
			userID = rowString(key, "createdBy")
		}
	}
	v, err := p.Decide(ctx, pq)
	if err != nil {
		e.host.Log("error", "the policy function failed, so the action is denied", map[string]any{"action": q.Action, "error": err.Error()})
		meta["reason"] = "the policy function failed"
		e.audit(ctx, userID, "policy.error", meta)
		return Decision{Reason: "the policy function failed"}
	}
	reason := strings.TrimSpace(v.Reason)
	if len(reason) > maxReasonLength {
		reason = reason[:maxReasonLength]
	}
	var d Decision
	switch v.Decision {
	case "":
		return role
	case "allow":
		d = Decision{Allowed: true, Reason: "allowed by policy"}
	case "deny":
		d = Decision{Reason: "denied by policy"}
	default:
		e.host.Log("error", "the policy function answered something other than allow, deny or nothing, so the action is denied", map[string]any{"action": q.Action})
		meta["reason"] = "the policy function's answer could not be read"
		e.audit(ctx, userID, "policy.error", meta)
		return Decision{Reason: "the policy function's answer could not be read"}
	}
	if reason != "" {
		d.Reason += ": " + reason
	}
	meta["reason"] = reason
	e.audit(ctx, userID, "policy."+v.Decision, meta)
	return d
}
