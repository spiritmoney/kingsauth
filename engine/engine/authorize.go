package engine

import (
	"context"
	"net/url"
	"strings"
)

// Principal is the signed-in caller of a route another KingsAuth module
// serves, such as wallets in wallet.wasm.
type Principal struct {
	UserID      string `json:"userId"`
	SessionID   string `json:"sessionId"`
	StepUpFresh bool   `json:"stepUpFresh"`
}

// Authorize applies the checks every route gets here (a trusted origin for
// changes, a live session, no ban) and says who is calling. When the
// request may not go on, it returns the response to send instead.
func (e *Engine) Authorize(ctx context.Context, req Request) (*Principal, *Response) {
	switch strings.ToUpper(req.Method) {
	case "GET", "HEAD", "OPTIONS":
	default:
		if !e.originAllowed(header(req, "origin")) {
			r := errorResponse(403, "origin_not_trusted", "This origin is not in trustedOrigins.")
			return nil, &r
		}
	}
	session, _, r := e.requireSession(ctx, req)
	if r != nil {
		return nil, r
	}
	if strings.ToUpper(req.Method) == "POST" && startsWalletStep(req.URL) {
		if r := e.limit(ctx, req, "wallet", rowString(session, "userId")); r != nil {
			return nil, r
		}
	}
	return &Principal{
		UserID:      rowString(session, "userId"),
		SessionID:   rowString(session, "id"),
		StepUpFresh: e.stepUpFresh(session),
	}, nil
}

// startsWalletStep is true for the wallet routes that start protocol work.
func startsWalletStep(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	p := strings.TrimSuffix(u.Path, "/")
	for _, s := range []string{"/wallet/create", "/wallet/send", "/wallet/recover"} {
		if strings.HasSuffix(p, s) {
			return true
		}
	}
	return false
}
