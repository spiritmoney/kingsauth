package engine

import (
	"context"
	"testing"
	"time"
)

func TestAuthorize(t *testing.T) {
	e, h := testEngine(t)
	cookie := signedUp(t, e, "ada@example.com")
	ctx := context.Background()
	req := func(method, origin, cookie string) Request {
		return Request{Method: method, URL: origin + "/api/auth/wallets", Headers: map[string]string{"origin": origin, "cookie": cookie}}
	}

	p, r := e.Authorize(ctx, req("POST", origin, cookie))
	if r != nil || p.UserID == "" || p.SessionID == "" || !p.StepUpFresh {
		t.Fatalf("signed in: %+v %+v", p, r)
	}
	if _, r := e.Authorize(ctx, req("POST", "https://evil.example", cookie)); r == nil || r.Status != 403 {
		t.Fatal("an untrusted origin must be refused for changes")
	}
	if _, r := e.Authorize(ctx, req("get", "https://evil.example", cookie)); r != nil {
		t.Fatalf("reads skip the origin check: %+v", r)
	}
	if _, r := e.Authorize(ctx, req("GET", origin, "")); r == nil || r.Status != 401 {
		t.Fatal("no session must be refused")
	}
	h.now = h.now.Add(time.Hour)
	if p, _ := e.Authorize(ctx, req("GET", origin, cookie)); p == nil || p.StepUpFresh {
		t.Fatalf("step-up should have gone stale: %+v", p)
	}
	if _, err := h.Update(ctx, "user", map[string]any{"id": p.UserID}, map[string]any{"bannedAt": millis(h.now)}); err != nil {
		t.Fatal(err)
	}
	if _, r := e.Authorize(ctx, req("GET", origin, cookie)); r == nil || r.Status != 401 {
		t.Fatal("a banned user must be refused")
	}
}
