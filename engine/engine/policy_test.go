package engine

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

func auditOf(h *fakeHost, kind string) []map[string]any {
	var out []map[string]any
	for _, a := range h.data["audit_event"] {
		if a["type"] == kind {
			var m map[string]any
			_ = json.Unmarshal([]byte(a["metadata"].(string)), &m)
			out = append(out, m)
		}
	}
	return out
}

func TestPolicyHook(t *testing.T) {
	e, h := orgEngine(t, nil)
	ctx := context.Background()
	owner := signedUp(t, e, "owner@example.com")
	orgID := newOrg(t, e, owner, "Choir")
	ownerID := userID(t, h, "owner@example.com")

	var asked []hostapi.PolicyQuery
	h.policy = func(q hostapi.PolicyQuery) (hostapi.PolicyVerdict, error) {
		asked = append(asked, q)
		switch {
		case q.Action == "org:update":
			return hostapi.PolicyVerdict{Decision: "deny", Reason: "names are frozen during the conference"}, nil
		case q.Action == "report:read" && q.Resource["public"] == true:
			return hostapi.PolicyVerdict{Decision: "allow", Reason: "public reports"}, nil
		case q.Action == "report:export":
			return hostapi.PolicyVerdict{}, errors.New("policy service down")
		case q.Action == "report:print":
			return hostapi.PolicyVerdict{Decision: "maybe"}, nil
		}
		return hostapi.PolicyVerdict{}, nil
	}

	// A deny wins over the owner's "*", on KingsAuth's own routes too.
	wantCode(t, post(e, "/api/auth/org/update", jsonOf(map[string]any{"orgId": orgID, "name": "New"}), owner), 403, "forbidden")
	denied := auditOf(h, "policy.deny")
	if len(denied) != 1 || denied[0]["reason"] != "names are frozen during the conference" || denied[0]["allowedByRole"] != true || denied[0]["via"] != "route" {
		t.Fatalf("deny audit: %v", denied)
	}
	last := asked[len(asked)-1]
	if last.User["id"] != ownerID || last.OrgID != orgID || !last.AllowedByRole {
		t.Fatalf("query: %+v", last)
	}

	// An allow wins over no role, and says why.
	d, err := e.Can(ctx, CanQuery{UserID: ownerID, Action: "report:read", Resource: map[string]any{"public": true}})
	if err != nil || !d.Allowed || d.Reason != "allowed by policy: public reports" {
		t.Fatalf("allow: %+v %v", d, err)
	}
	if a := auditOf(h, "policy.allow"); len(a) != 1 || a[0]["via"] != "server" {
		t.Fatalf("allow audit: %v", a)
	}

	// No opinion: roles decide, and nothing extra is logged.
	if d, _ := e.Can(ctx, CanQuery{UserID: ownerID, Action: "report:read"}); d.Allowed {
		t.Fatal("no role, no policy: denied")
	}
	if d, _ := e.Can(ctx, CanQuery{UserID: ownerID, Action: "song:read", OrgID: orgID}); !d.Allowed {
		t.Fatal("the owner's role still counts")
	}

	// A failing or unreadable policy denies.
	for _, action := range []string{"report:export", "report:print"} {
		h.data["user"][0]["role"] = "owner"
		if d, _ := e.Can(ctx, CanQuery{UserID: ownerID, Action: action}); d.Allowed {
			t.Fatalf("%s: a broken policy must fail closed", action)
		}
	}
	if n := len(auditOf(h, "policy.error")); n != 2 {
		t.Fatalf("%d policy errors logged", n)
	}

	// A policy cannot let a banned user back in.
	h.data["user"][0]["bannedAt"] = millis(h.now)
	if d, _ := e.Can(ctx, CanQuery{UserID: ownerID, Action: "report:read", Resource: map[string]any{"public": true}}); d.Allowed {
		t.Fatal("banned")
	}
}
