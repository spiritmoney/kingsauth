//go:build !enterprise

package engine

import (
	"context"
	"net/url"
)

// Enterprise reports whether this build has the enterprise features.
const Enterprise = false

func needsEnterprise(what string) error {
	return &ConfigError{what, "This needs the enterprise build of KingsAuth, which the package loads when this option is set. Update the kingsauth package, or remove the option."}
}

func (e *Engine) checkEnterpriseConfig() error {
	if len(e.cfg.SAML.Providers) > 0 {
		return needsEnterprise("saml")
	}
	if e.cfg.SCIM.Enabled {
		return needsEnterprise("scim")
	}
	if e.cfg.LogDrains.Enabled {
		return needsEnterprise("logDrains")
	}
	if e.cfg.OIDCProvider.Enabled {
		return needsEnterprise("oidcProvider")
	}
	return nil
}

func (e *Engine) enterpriseRoute(_ context.Context, _ Request, _, _ string, _ url.Values) (Response, bool) {
	return Response{}, false
}

// Drain sends audit events to the developer's log endpoint. The main build
// has none, so there is nothing to do.
func (e *Engine) Drain(_ context.Context) (DrainReport, error) { return DrainReport{}, nil }

func (e *Engine) queueDrain(_ context.Context, _, _, _ string, _ map[string]any, _ float64) {}
