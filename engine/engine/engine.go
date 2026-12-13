// Package engine is the KingsAuth core. It turns a web request into a web
// response, asking the host for every piece of input and output it needs.
package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Version is the engine release.
const Version = "0.1.0"

// Config is the part of auth.ts the engine needs.
type Config struct {
	BaseURL        string   `json:"baseURL"`
	Secret         string   `json:"secret"`
	TrustedOrigins []string `json:"trustedOrigins"`
	BasePath       string   `json:"basePath"`
	EmailPassword  bool     `json:"emailPassword"`
	// Session lifetimes, in seconds. Zero means the default.
	SessionIdle     int `json:"sessionIdle"`
	SessionAbsolute int `json:"sessionAbsolute"`
	// KingsChat turns on sign-in with KingsChat when set.
	KingsChat *KingsChatConfig `json:"kingschat,omitempty"`
}

// Request and Response mirror the standard web Request and Response.
type Request struct {
	Method  string            `json:"method"`
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
}

type Response struct {
	Status  int               `json:"status"`
	Headers map[string]string `json:"headers"`
	// Cookies are Set-Cookie values. They are kept apart from Headers because
	// a response can set more than one.
	Cookies []string `json:"cookies,omitempty"`
	Body    string   `json:"body"`
}

// Engine handles requests for one configured app.
type Engine struct {
	cfg        Config
	host       hostapi.Host
	secure     bool
	cookieName string
	dummy      dummy
	kc         *kingsChat
}

const (
	defaultBasePath        = "/api/auth"
	defaultSessionIdle     = 7 * 24 * 60 * 60
	defaultSessionAbsolute = 30 * 24 * 60 * 60
	sessionRefreshAfter    = 24 * 60 * 60
)

// ConfigError explains a configuration problem and how to fix it.
type ConfigError struct {
	Field string
	Fix   string
}

func (e *ConfigError) Error() string {
	return fmt.Sprintf("kingsauth: %s is not set correctly. %s", e.Field, e.Fix)
}

// New validates the configuration and fails closed: KingsAuth never starts
// half-configured.
func New(cfg Config, host hostapi.Host) (*Engine, error) {
	if host == nil {
		return nil, errors.New("kingsauth: no host was provided")
	}
	if cfg.BaseURL == "" {
		return nil, &ConfigError{"baseURL", "Set baseURL in auth.ts to the public URL of your app, for example https://app.example.com."}
	}
	base, err := url.Parse(cfg.BaseURL)
	if err != nil || base.Scheme == "" || base.Host == "" {
		return nil, &ConfigError{"baseURL", "baseURL must be a full URL such as https://app.example.com."}
	}
	if len(cfg.Secret) < 32 {
		return nil, &ConfigError{"secret", "Set secret to at least 32 random characters. Run `npx kingsauth secret` to make one."}
	}
	if len(cfg.TrustedOrigins) == 0 {
		return nil, &ConfigError{"trustedOrigins", "List the web addresses allowed to call KingsAuth, for example [\"https://app.example.com\"]."}
	}
	if cfg.BasePath == "" {
		cfg.BasePath = defaultBasePath
	}
	if cfg.SessionIdle <= 0 {
		cfg.SessionIdle = defaultSessionIdle
	}
	if cfg.SessionAbsolute <= 0 {
		cfg.SessionAbsolute = defaultSessionAbsolute
	}
	secure := base.Scheme == "https"
	name := "kingsauth.session"
	if secure {
		name = "__Host-kingsauth.session"
	}
	e := &Engine{cfg: cfg, host: host, secure: secure, cookieName: name}
	if cfg.KingsChat != nil {
		kc, err := newKingsChat(*cfg.KingsChat, secure, cfg.BasePath)
		if err != nil {
			return nil, err
		}
		e.kc = kc
	}
	return e, nil
}

// Handle answers one request. It never panics on bad input; every failure is
// a JSON error with a stable code.
func (e *Engine) Handle(ctx context.Context, req Request) (resp Response) {
	defer func() {
		if r := recover(); r != nil {
			e.host.Log("error", "engine panic", map[string]any{"panic": fmt.Sprint(r)})
			resp = errorResponse(500, "internal_error", "Something went wrong. Try again.")
		}
	}()

	u, err := url.Parse(req.URL)
	if err != nil {
		return errorResponse(400, "bad_request", "The request URL could not be read.")
	}
	path := strings.TrimSuffix(u.Path, "/")
	if !strings.HasPrefix(path, e.cfg.BasePath) {
		return errorResponse(404, "not_found", "No KingsAuth route matches this path.")
	}
	route := strings.TrimPrefix(path, e.cfg.BasePath)
	method := strings.ToUpper(req.Method)

	if method != "GET" && method != "HEAD" && method != "OPTIONS" && !e.originOK(method, route, header(req, "origin")) {
		return errorResponse(403, "origin_not_trusted", "This origin is not in trustedOrigins.")
	}

	switch {
	case method == "GET" && route == "/ok":
		return jsonResponse(200, map[string]any{"ok": true, "engine": Version, "edition": Edition, "hostInterface": hostapi.Version})
	case method == "GET" && route == "/sign-in/kingschat" && e.kc != nil:
		return e.kingsChatStart(ctx, req, u)
	case method == "POST" && route == kcCallbackRoute && e.kc != nil:
		return e.kingsChatCallback(ctx, req)
	case method == "POST" && route == "/kingschat/code" && e.kc != nil:
		return e.kingsChatCode(ctx, req)
	case method == "GET" && route == "/session":
		return e.getSession(ctx, req)
	case method == "POST" && route == "/sign-up/email" && e.cfg.EmailPassword:
		return e.signUpEmail(ctx, req)
	case method == "POST" && route == "/sign-in/email" && e.cfg.EmailPassword:
		return e.signInEmail(ctx, req)
	case method == "POST" && route == "/sign-out":
		return e.signOut(ctx, req)
	}
	return errorResponse(404, "not_found", "No KingsAuth route matches this path.")
}

// originOK is the cross-site request check for requests that change state.
//
// Two KingsChat routes are treated differently. The callback is a form post
// made by KingsChat's own page, so its Origin is never one of ours; the state
// value checked against a cookie protects it instead. The mobile code route
// is called by native apps, which send no Origin; a request that does carry
// one is a browser and must be trusted.
func (e *Engine) originOK(method, route, origin string) bool {
	if method == "POST" && e.kc != nil {
		switch route {
		case kcCallbackRoute:
			return true
		case "/kingschat/code":
			return origin == "" || e.originAllowed(origin)
		}
	}
	return e.originAllowed(origin)
}

func (e *Engine) originAllowed(origin string) bool {
	if origin == "" {
		return false
	}
	for _, o := range e.cfg.TrustedOrigins {
		if strings.EqualFold(strings.TrimSuffix(o, "/"), strings.TrimSuffix(origin, "/")) {
			return true
		}
	}
	return false
}

func header(req Request, name string) string {
	for k, v := range req.Headers {
		if strings.EqualFold(k, name) {
			return v
		}
	}
	return ""
}

func jsonResponse(status int, body any) Response {
	b, _ := json.Marshal(body)
	return Response{
		Status: status,
		Headers: map[string]string{
			"content-type":  "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
		Body: string(b),
	}
}

// errorResponse is the only way the engine reports a failure. Every code used
// with it must be listed in ErrorCodes; a test enforces that.
func errorResponse(status int, code, message string) Response {
	return jsonResponse(status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}

func millis(t time.Time) float64 { return float64(t.UnixMilli()) }

func rowTime(r hostapi.Row, field string) time.Time {
	if v, ok := r[field].(float64); ok {
		return time.UnixMilli(int64(v))
	}
	return time.Time{}
}

func rowString(r hostapi.Row, field string) string {
	s, _ := r[field].(string)
	return s
}
