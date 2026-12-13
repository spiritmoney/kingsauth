package engine

import (
	"context"
	"slices"
	"strings"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Who may do what inside an organization.
//
// A permission is "resource:verb", such as "member:update". "resource:*"
// covers every verb of a resource and "*" covers everything. A role is a
// named list of permissions. A person holds a role through a membership,
// either for the whole organization or for one unit; a unit membership
// also counts in every unit below it.

// Built-in actions KingsAuth checks on its own routes.
var builtinActions = []string{
	"org:read", "org:update", "org:delete",
	"unit:create", "unit:update", "unit:delete",
	"member:read", "member:update", "member:remove",
	"invitation:create", "invitation:read", "invitation:revoke",
	"api-key:create", "api-key:read", "api-key:revoke",
	"scim:manage",
}

// defaultRoles are used when auth.ts names none.
var defaultRoles = map[string][]string{
	"owner":  {"*"},
	"admin":  {"org:read", "org:update", "unit:*", "member:*", "invitation:*", "api-key:*", "scim:*"},
	"member": {"org:read", "member:read"},
}

const defaultCreatorRole = "owner"

// validPermission accepts "*", "resource:*" and "resource:verb", with
// lower-case letters, digits, "-", "_" and "." in each part.
func validPermission(p string) bool {
	if p == "*" {
		return true
	}
	res, verb, ok := strings.Cut(p, ":")
	if !ok || !validPart(res) || (verb != "*" && !validPart(verb)) {
		return false
	}
	return true
}

func validPart(s string) bool {
	if s == "" || len(s) > 64 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.') {
			return false
		}
	}
	return true
}

// grants reports whether permission p covers action.
func grants(p, action string) bool {
	if p == "*" || p == action {
		return true
	}
	res, verb, _ := strings.Cut(p, ":")
	ares, _, _ := strings.Cut(action, ":")
	return verb == "*" && res == ares
}

func allows(perms []string, action string) bool {
	for _, p := range perms {
		if grants(p, action) {
			return true
		}
	}
	return false
}

// covers reports whether holding perms gives at least everything in want,
// so nobody can hand out more than they hold.
func covers(perms, want []string) bool {
	for _, w := range want {
		if !allows(perms, w) {
			return false
		}
	}
	return true
}

func (e *Engine) rolePerms(role string) []string { return e.roles[role] }

// orgScope is one organization as seen by one person: its units and that
// person's memberships in it.
type orgScope struct {
	org   hostapi.Row
	units map[string]hostapi.Row
	mine  []hostapi.Row
}

// loadScope reads an organization, its units and userID's memberships.
// org is nil when there is no such organization.
func (e *Engine) loadScope(ctx context.Context, orgID, userID string) (*orgScope, error) {
	if orgID == "" {
		return &orgScope{}, nil
	}
	store := e.host.Store()
	org, err := store.FindOne(ctx, "organization", hostapi.Where{"id": orgID})
	if err != nil || org == nil {
		return &orgScope{}, err
	}
	units, err := store.FindMany(ctx, "org_unit", hostapi.Query{Where: hostapi.Where{"orgId": orgID}, Limit: hostapi.MaxPage})
	if err != nil {
		return nil, err
	}
	s := &orgScope{org: org, units: map[string]hostapi.Row{}}
	for _, u := range units {
		s.units[rowString(u, "id")] = u
	}
	if userID != "" {
		if s.mine, err = store.FindMany(ctx, "org_member", hostapi.Query{Where: hostapi.Where{"orgId": orgID, "userId": userID}, Limit: hostapi.MaxPage}); err != nil {
			return nil, err
		}
	}
	return s, nil
}

// chain is unitID and every unit above it, then "" for the whole
// organization. A loop in stored data stops the walk.
func (s *orgScope) chain(unitID string) []string {
	var out []string
	seen := map[string]bool{}
	for id := unitID; id != "" && !seen[id]; {
		seen[id] = true
		out = append(out, id)
		u := s.units[id]
		if u == nil {
			break
		}
		id = rowString(u, "parentId")
	}
	return append(out, "")
}

// permsAt is everything the person may do at unitID ("" for the whole
// organization).
func (e *Engine) permsAt(s *orgScope, unitID string) []string {
	var out []string
	for _, at := range s.chain(unitID) {
		for _, m := range s.mine {
			if rowString(m, "unitId") == at {
				out = append(out, e.rolePerms(rowString(m, "role"))...)
			}
		}
	}
	return out
}

// permsAnywhere is everything the person may do somewhere in the
// organization, for reads that are not tied to one unit.
func (e *Engine) permsAnywhere(s *orgScope) []string {
	var out []string
	for _, m := range s.mine {
		out = append(out, e.rolePerms(rowString(m, "role"))...)
	}
	return out
}

// depth counts the units from unitID up to the top (a top unit is 1).
func (s *orgScope) depth(unitID string) int { return len(s.chain(unitID)) - 1 }

// below reports whether unitID is ancestor itself or under it.
func (s *orgScope) below(unitID, ancestor string) bool {
	return slices.Contains(s.chain(unitID), ancestor)
}
