//go:build !enterprise

package engine

import (
	"context"
	"net/url"

	"github.com/kingsauth/kingsauth/engine/hostapi"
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
	if e.cfg.Sentinel.Enabled {
		return needsEnterprise("sentinel")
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

// Sentinel is part of the enterprise build; here it does nothing.
func (e *Engine) sentinelGate(_ context.Context, _ Request) *Response { return nil }

func (e *Engine) sentinelFailure(_ context.Context, _ Request, _ string) {}

func (e *Engine) sentinelBefore(_ context.Context, _ Request, _ hostapi.Row) (sentinelRisk, *Response) {
	return sentinelRisk{}, nil
}

func (e *Engine) sentinelAfter(_ context.Context, _ Request, _, _ string, _ sentinelRisk) {}

func (e *Engine) sentinelSession(_ context.Context, _ Request, s hostapi.Row) (hostapi.Row, bool) {
	return s, true
}

func (e *Engine) sentinelCleared(_ context.Context, _ Request, _ hostapi.Row) {}

func (e *Engine) sentinelInfo(_ context.Context, _ hostapi.Row) map[string]any { return nil }
