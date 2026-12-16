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
const Version = "0.1.0-phase1"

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

	// AppName appears in emails. Defaults to the baseURL's host.
	AppName string `json:"appName"`
	// Mailer is true when the host has the developer's mailer. KingsAuth
	// never sends mail itself.
	Mailer            bool                    `json:"mailer"`
	EmailVerification EmailVerificationConfig `json:"emailVerification"`
	EmailOTP          EmailOTPConfig          `json:"emailOTP"`
	MagicLink         MagicLinkConfig         `json:"magicLink"`

	RateLimit RateLimitConfig `json:"rateLimit"`
	Password  PasswordConfig  `json:"password"`

	OAuthProviders []OAuthProvider `json:"oauthProviders"`

	Passkey PasskeyConfig `json:"passkey"`

	TwoFactor TwoFactorConfig `json:"twoFactor"`
	Admin     AdminConfig     `json:"admin"`
	Retention RetentionConfig `json:"retention"`
	// Privacy: export, deletion with a grace period, consent records.
	Privacy PrivacyConfig `json:"privacy"`
	// StepUpSeconds is how long a sign-in or POST /step-up counts as fresh
	// for sensitive actions. Defaults to 10 minutes.
	StepUpSeconds int `json:"stepUpSeconds"`

	Organizations OrganizationsConfig `json:"organizations"`
	Permissions   PermissionsConfig   `json:"permissions"`
	APIKeys       APIKeysConfig       `json:"apiKeys"`
	SAML          SAMLConfig          `json:"saml"`
	SCIM          SCIMConfig          `json:"scim"`
	OIDCProvider  OIDCProviderConfig  `json:"oidcProvider"`
	LogDrains     LogDrainConfig      `json:"logDrains"`
	Sentinel      SentinelConfig      `json:"sentinel"`
	// KingsChat turns on sign-in with KingsChat.
	KingsChat KingsChatConfig `json:"kingschat"`
}

type EmailVerificationConfig struct {
	// SendOnSignUp emails a verification link after email sign-up.
	SendOnSignUp bool `json:"sendOnSignUp"`
	// Required refuses password sign-in until the email is verified.
	Required bool `json:"required"`
}

type EmailOTPConfig struct {
	Enabled bool `json:"enabled"`
	// ExpiresInSeconds is how long a code works. Default 300 (5 minutes).
	ExpiresInSeconds int `json:"expiresInSeconds"`
	// Attempts is how many tries a code allows before a new one is needed. Default 3.
	Attempts int `json:"attempts"`
	// DisableSignUp stops codes from creating new users.
	DisableSignUp bool `json:"disableSignUp"`
}

type MagicLinkConfig struct {
	Enabled bool `json:"enabled"`
	// ExpiresInSeconds is how long a link works. Default 900 (15 minutes).
	ExpiresInSeconds int  `json:"expiresInSeconds"`
	DisableSignUp    bool `json:"disableSignUp"`
}

// Request and Response mirror the standard web Request and Response.
type Request struct {
	Method  string            `json:"method"`
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
	// IP is the caller's address as the host determined it (empty when
	// unknown). Used for rate limits and recorded on sessions.
	IP string `json:"ip,omitempty"`
}

type Response struct {
	Status  int               `json:"status"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
	// Cookies are extra Set-Cookie values, for responses that set more
	// than one cookie.
	Cookies []string `json:"cookies,omitempty"`
}

// Engine handles requests for one configured app.
type Engine struct {
	cfg        Config
	base       *url.URL
	host       hostapi.Host
	secure     bool
	cookieName string
	dummy      dummy
	// roles maps each role to its permissions; creatorRole is given to
	// whoever creates an organization.
	roles       map[string][]string
	creatorRole string
	kc          *kingsChatState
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
	needsMail := cfg.EmailOTP.Enabled || cfg.MagicLink.Enabled || cfg.EmailVerification.SendOnSignUp || cfg.EmailVerification.Required
	if needsMail && !cfg.Mailer {
		return nil, &ConfigError{"email.mailer", "Email codes, magic links and verification need your mailer. Add email: { mailer: ... } to auth.ts, for example consoleMailer() while developing."}
	}
	if err := checkProviders(cfg.OAuthProviders); err != nil {
		return nil, err
	}
	if cfg.BasePath == "" {
		cfg.BasePath = defaultBasePath
	}
	if cfg.AppName == "" {
		cfg.AppName = base.Host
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
	e := &Engine{cfg: cfg, base: base, host: host, secure: secure, cookieName: name, roles: defaultRoles, creatorRole: defaultCreatorRole}
	if err := e.checkPasskeyConfig(); err != nil {
		return nil, err
	}
	if err := e.checkRetentionConfig(); err != nil {
		return nil, err
	}
	if err := e.checkPrivacyConfig(); err != nil {
		return nil, err
	}
	if err := e.checkAdminConfig(); err != nil {
		return nil, err
	}
	if err := e.checkTwoFactorConfig(); err != nil {
		return nil, err
	}
	if err := e.checkOrganizationsConfig(); err != nil {
		return nil, err
	}
	if err := e.checkPermissionsConfig(); err != nil {
		return nil, err
	}
	if err := e.checkEnterpriseConfig(); err != nil {
		return nil, err
	}
	if err := e.checkKingsChatConfig(); err != nil {
		return nil, err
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

	// The identity provider posts its answer from its own site; the signed
	// assertion and the browser-bound state take the place of the origin check.
	samlACS := method == "POST" && strings.HasPrefix(route, "/saml/") && strings.HasSuffix(route, "/acs")
	// SCIM calls come from the identity provider's servers with a bearer
	// token, never with a browser's cookies, so there is no origin to check.
	// KingsChat posts its callback from its own site (the state cookie and the
	// stored state take the place of the origin check), and native apps call
	// the code route with no Origin at all (it checks one if present).
	samlACS = samlACS || (e.cfg.KingsChat.Enabled && method == "POST" && (route == "/callback/kingschat" || route == "/kingschat/code"))
	samlACS = samlACS || strings.HasPrefix(route, "/scim/v2/") || route == "/scim/v2" || route == "/oidc/token" || route == "/oidc/userinfo"
	if method != "GET" && method != "HEAD" && method != "OPTIONS" && !samlACS {
		if !e.originAllowed(header(req, "origin")) {
			return errorResponse(403, "origin_not_trusted", "This origin is not in trustedOrigins.")
		}
	}

	switch {
	case method == "GET" && route == "/ok":
		return jsonResponse(200, map[string]any{"ok": true, "engine": Version, "hostInterface": hostapi.Version, "enterprise": Enterprise})
	case method == "GET" && route == "/session":
		return e.getSession(ctx, req)
	case method == "POST" && route == "/sign-up/email" && e.cfg.EmailPassword:
		return e.signUpEmail(ctx, req)
	case method == "POST" && route == "/sign-in/email" && e.cfg.EmailPassword:
		return e.signInEmail(ctx, req)
	case method == "POST" && route == "/sign-out":
		return e.signOut(ctx, req)
	case method == "POST" && route == "/can":
		return e.canRoute(ctx, req)
	}
	if e.cfg.Passkey.Enabled {
		if r, ok := e.passkeyRoute(ctx, req, method, route); ok {
			return r
		}
	}
	if r, ok := e.twoFactorRoute(ctx, req, method, route); ok {
		return r
	}
	if r, ok := e.sessionsRoute(ctx, req, method, route); ok {
		return r
	}
	if r, ok := e.linkRoute(ctx, req, method, route); ok {
		return r
	}
	if e.cfg.Admin.Enabled {
		if r, ok := e.adminRoute(ctx, req, method, route, u.Query()); ok {
			return r
		}
	}
	if e.cfg.Organizations.Enabled {
		if r, ok := e.orgRoute(ctx, req, method, route, u.Query()); ok {
			return r
		}
	}
	if e.cfg.Privacy.Enabled {
		if r, ok := e.privacyRoute(ctx, req, method, route); ok {
			return r
		}
	}
	if e.cfg.APIKeys.Enabled {
		if r, ok := e.apiKeyRoute(ctx, req, method, route, u.Query()); ok {
			return r
		}
	}
	if r, ok := e.enterpriseRoute(ctx, req, method, route, u.Query()); ok {
		return r
	}
	if r, ok := e.kingsChatRoute(ctx, req, method, route, u.Query()); ok {
		return r
	}
	if id, ok := strings.CutPrefix(route, "/sign-in/oauth/"); ok && method == "GET" {
		if p := e.provider(id); p != nil {
			return e.startOAuth(ctx, req, p, u.Query())
		}
	}
	if id, ok := strings.CutPrefix(route, "/callback/"); ok && method == "GET" {
		if p := e.provider(id); p != nil {
			return e.finishOAuth(ctx, req, p, u.Query())
		}
	}
	if e.cfg.Mailer {
		q := u.Query()
		switch {
		case method == "POST" && route == "/email/change":
			return e.changeEmail(ctx, req)
		case method == "POST" && route == "/email/change/confirm":
			return e.confirmChangeEmail(ctx, req)
		case method == "POST" && route == "/send-verification-email":
			return e.sendVerificationEmail(ctx, req)
		case method == "GET" && route == "/verify-email":
			return e.verifyEmail(ctx, q)
		case method == "POST" && route == "/request-password-reset" && e.cfg.EmailPassword:
			return e.requestPasswordReset(ctx, req)
		case method == "POST" && route == "/reset-password" && e.cfg.EmailPassword:
			return e.resetPassword(ctx, req)
		case method == "POST" && route == "/email-otp/send" && e.cfg.EmailOTP.Enabled:
			return e.sendEmailOTP(ctx, req)
		case method == "POST" && route == "/sign-in/email-otp" && e.cfg.EmailOTP.Enabled:
			return e.signInEmailOTP(ctx, req)
		case method == "POST" && route == "/email-otp/verify-email" && e.cfg.EmailOTP.Enabled:
			return e.verifyEmailOTP(ctx, req)
		case method == "POST" && route == "/sign-in/magic-link" && e.cfg.MagicLink.Enabled:
			return e.sendMagicLink(ctx, req)
		case method == "GET" && route == "/magic-link/verify" && e.cfg.MagicLink.Enabled:
			return e.verifyMagicLink(ctx, req, q)
		}
	}
	return errorResponse(404, "not_found", "No KingsAuth route matches this path.")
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

func redirect(location string) Response {
	return Response{Status: 302, Headers: map[string]string{"location": location, "cache-control": "no-store"}}
}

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
