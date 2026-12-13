//go:build enterprise

package engine

import (
	"context"
	"net/url"
)

// Enterprise reports whether this build has the enterprise features.
const Enterprise = true

func (e *Engine) checkEnterpriseConfig() error {
	if err := e.checkSAMLConfig(); err != nil {
		return err
	}
	return e.checkSCIMConfig()
}

func (e *Engine) enterpriseRoute(ctx context.Context, req Request, method, route string, q url.Values) (Response, bool) {
	if r, ok := e.scimRoute(ctx, req, method, route, q); ok {
		return r, true
	}
	return e.samlRoute(ctx, req, method, route, q)
}
