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
