package engine

// The settings of the enterprise features. They are read by every build of
// the engine, but only the enterprise build (engine-enterprise.wasm, built
// with the "enterprise" tag) acts on them; the main build refuses to start
// when they are used, so nothing is ever silently ignored.

// SAMLConfig lists the identity providers an app signs people in with.
type SAMLConfig struct {
	Providers []SAMLProvider `json:"providers"`
}

// SAMLProvider is one company's identity provider.
type SAMLProvider struct {
	// ID names the provider in routes: /sign-in/saml/{id}.
	ID   string `json:"id"`
	Name string `json:"name"`
	// EntityID is the identity provider's own name (its Issuer).
	EntityID string `json:"entityId"`
	// SSOURL is where the browser is sent to sign in (HTTP-Redirect).
	SSOURL string `json:"ssoUrl"`
	// Certificates are the identity provider's signing certificates, in
	// PEM or plain base64. List two while the company rotates.
	Certificates []string `json:"certificates"`
	// SPEntityID is this app's name at the identity provider. Defaults to
	// the metadata address.
	SPEntityID string `json:"spEntityId"`
	// EmailAttribute and NameAttribute name the attributes to read. Common
	// ones are tried when they are empty.
	EmailAttribute string `json:"emailAttribute"`
	NameAttribute  string `json:"nameAttribute"`
	// Domains are the email domains this identity provider speaks for. An
	// email outside them is refused; an existing user in them is joined to
	// this provider on first sign-in. Without Domains, an existing email
	// is never joined.
	Domains []string `json:"domains"`
	// Organization is the slug of an organization new people join, with
	// Role (default "member"), the first time they sign in.
	Organization string `json:"organization"`
	Role         string `json:"role"`
	// ClockSkewSeconds is how far clocks may differ. Default 120.
	ClockSkewSeconds int `json:"clockSkewSeconds"`

	keys [][]byte // RSAPublicKey DER, read from Certificates
}

type SCIMConfig struct {
	Enabled bool `json:"enabled"`
	// DefaultRole is the role people provisioned through SCIM start with.
	// Defaults to "member". SCIM never changes an existing role.
	DefaultRole string `json:"defaultRole"`
	// AllowedDomains, when set, limits the email addresses SCIM may
	// create. Without it, any address may be provisioned.
	AllowedDomains []string `json:"allowedDomains"`
}

// OIDCProviderConfig makes KingsAuth the sign-in provider (OpenID Connect)
// for the developer's own apps. It shares only the name and the email, and
// nothing without the person's yes, unless the client is first party.
type OIDCProviderConfig struct {
	Enabled bool `json:"enabled"`
	// LoginPage is a page of the developer's where signed-out people sign
	// in. It gets ?returnTo=<address>; after signing in, send the browser
	// there.
	LoginPage string `json:"loginPage"`
	// ConsentPage is the developer's screen that asks the person to allow
	// an app. It gets ?request=<id>; read what to show from GET
	// /oidc/consent and answer with POST /oidc/consent.
	ConsentPage string       `json:"consentPage"`
	Clients     []OIDCClient `json:"clients"`
	// KeyID names the signing key. Change it to rotate; keep the old one
	// in PreviousKeyIDs for as long as tokens signed with it are valid.
	KeyID          string   `json:"keyId"`
	PreviousKeyIDs []string `json:"previousKeyIds"`
	// CodeSeconds (default 60) and TokenSeconds (default 3600) are how long
	// a code and an access or ID token live.
	CodeSeconds  int `json:"codeSeconds"`
	TokenSeconds int `json:"tokenSeconds"`
}

// OIDCClient is one of the developer's own apps.
type OIDCClient struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Secret makes the client confidential. Leave it empty for an app that
	// cannot keep one (a single-page or mobile app); PKCE protects it.
	Secret       string   `json:"secret"`
	RedirectURIs []string `json:"redirectUris"`
	// Scopes this client may ask for. Default: openid, profile, email.
	Scopes []string `json:"scopes"`
	// FirstParty skips the consent screen, for the developer's own apps.
	FirstParty bool `json:"firstParty"`
}

// LogDrainConfig sends the audit log to the developer's own HTTP endpoint,
// in signed batches, so it can live in their own log store or SIEM.
type LogDrainConfig struct {
	Enabled bool `json:"enabled"`
	// URL receives POSTs of JSON. https, or http for localhost.
	URL string `json:"url"`
	// Secret signs every batch (at least 32 characters).
	Secret string `json:"secret"`
	// BatchSize is the most events in one POST. Default 100, at most 500.
	BatchSize int `json:"batchSize"`
	// MaxDelaySeconds is how long a small batch waits for company before
	// it is sent anyway. Default 30.
	MaxDelaySeconds int `json:"maxDelaySeconds"`
	// KeepDays is how long undelivered events are kept while the endpoint
	// is down. Default 7. After that they are dropped, and counted.
	KeepDays int `json:"keepDays"`
}

// DrainReport says what one Drain run did.
type DrainReport struct {
	Sent    int    `json:"sent"`
	Batches int    `json:"batches"`
	Pending int    `json:"pending"`
	Dropped int    `json:"dropped"`
	Failing bool   `json:"failing"`
	Error   string `json:"error,omitempty"`
}

// SentinelConfig watches sign-ins and sessions for three kinds of attack
// and acts on each as configured: "off", "step_up" (the session has to
// confirm it is the person again before sensitive actions) or "block".
type SentinelConfig struct {
	Enabled bool `json:"enabled"`
	// CredentialStuffing: many different accounts failing from one address.
	CredentialStuffing SentinelStuffing `json:"credentialStuffing"`
	// ImpossibleTravel: signing in from further away than anyone could
	// have travelled since the last sign-in. Needs Geo.
	ImpossibleTravel SentinelTravel `json:"impossibleTravel"`
	// SessionHijack: a session cookie used by another browser, or from
	// somewhere its owner could not have reached.
	SessionHijack SentinelHijack `json:"sessionHijack"`
	// Geo names the request headers your CDN or proxy sets with the
	// caller's position. Only headers you list are believed, so make sure
	// the proxy overwrites them and the outside world cannot set them.
	Geo SentinelGeo `json:"geo"`
	// TrustedIPs are never blocked or challenged for credential stuffing,
	// for example an office with many people behind one address.
	TrustedIPs []string `json:"trustedIps"`
}

type SentinelStuffing struct {
	Action string `json:"action"` // default "block"
	// Accounts: this many different accounts failing from one address
	// inside the window raises it. Default 10.
	Accounts int `json:"accounts"`
	// Failures: or this many failures in all. Default 50.
	Failures      int `json:"failures"`
	WindowMinutes int `json:"windowMinutes"` // default 15
	// BlockMinutes is how long the address stays flagged. Default 30.
	BlockMinutes int `json:"blockMinutes"`
}

type SentinelTravel struct {
	Action        string  `json:"action"`        // default "step_up"
	MaxSpeedKmh   float64 `json:"maxSpeedKmh"`   // default 900
	MinDistanceKm float64 `json:"minDistanceKm"` // default 200
}

type SentinelHijack struct {
	Action string `json:"action"` // default "block"
}

type SentinelGeo struct {
	LatitudeHeader  string `json:"latitudeHeader"`
	LongitudeHeader string `json:"longitudeHeader"`
}

// sentinelRisk is what Sentinel found at sign-in.
type sentinelRisk struct {
	stepUp  bool
	reasons []string
	geo     *[2]float64
}
