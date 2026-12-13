package engine

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// SAML 2.0 sign-in, as a service provider. The person's company runs the
// identity provider (Okta, Entra, ADFS, Google Workspace and so on). Only
// assertions that carry their own valid signature are accepted, and only
// when the signature checks against a certificate written in the auth
// file. The person's browser carries the response, so everything in it is
// treated as hostile until the signature on the assertion has checked.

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

const (
	samlStateTTL    = 10 * time.Minute
	samlStateCookie = "kingsauth.saml_state"
	maxSAMLForm     = 700 * 1024
)

func (e *Engine) checkSAMLConfig() error {
	seen := map[string]bool{}
	for i := range e.cfg.SAML.Providers {
		p := &e.cfg.SAML.Providers[i]
		at := fmt.Sprintf("saml.providers[%d]", i)
		if !validProviderID(p.ID) || seen[p.ID] {
			return &ConfigError{at + ".id", "Give each SAML provider a unique id of lowercase letters, digits and dashes."}
		}
		seen[p.ID] = true
		if p.EntityID == "" {
			return &ConfigError{at + ".entityId", "Set entityId to the identity provider's entity ID (its Issuer)."}
		}
		if u, err := url.Parse(p.SSOURL); err != nil || u.Host == "" || (u.Scheme != "https" && !(u.Scheme == "http" && e.base.Scheme == "http")) {
			return &ConfigError{at + ".ssoUrl", "Set ssoUrl to the identity provider's single sign-on address (https)."}
		}
		if len(p.Certificates) == 0 {
			return &ConfigError{at + ".certificates", "Add the identity provider's signing certificate. Without it, no response can be trusted."}
		}
		p.keys = nil
		for _, c := range p.Certificates {
			ks, err := rsaKeysFromCertificates(c)
			if err != nil {
				return &ConfigError{at + ".certificates", "A certificate could not be read: " + err.Error() + ". Use PEM or base64 of an RSA certificate."}
			}
			p.keys = append(p.keys, ks...)
		}
		if p.SPEntityID == "" {
			p.SPEntityID = e.samlBase() + "/saml/" + p.ID + "/metadata"
		}
		for j, d := range p.Domains {
			p.Domains[j] = strings.ToLower(strings.TrimSpace(d))
		}
		if p.Organization != "" {
			if !e.cfg.Organizations.Enabled {
				return &ConfigError{at + ".organization", "Turn on organizations to add people to one."}
			}
			if p.Role == "" {
				p.Role = "member"
			}
			if _, ok := e.roles[p.Role]; !ok {
				return &ConfigError{at + ".role", "This role is not defined in your auth file."}
			}
		}
		if p.ClockSkewSeconds <= 0 {
			p.ClockSkewSeconds = 120
		}
		if p.ClockSkewSeconds > 600 {
			return &ConfigError{at + ".clockSkewSeconds", "Use at most 600 seconds."}
		}
	}
	return nil
}

func (e *Engine) samlBase() string {
	return strings.TrimSuffix(e.cfg.BaseURL, "/") + e.cfg.BasePath
}

func (e *Engine) samlProvider(id string) *SAMLProvider {
	for i := range e.cfg.SAML.Providers {
		if e.cfg.SAML.Providers[i].ID == id {
			return &e.cfg.SAML.Providers[i]
		}
	}
	return nil
}

func (e *Engine) samlACS(p *SAMLProvider) string { return e.samlBase() + "/saml/" + p.ID + "/acs" }

func (e *Engine) samlRoute(ctx context.Context, req Request, method, route string, q url.Values) (Response, bool) {
	if len(e.cfg.SAML.Providers) == 0 {
		return Response{}, false
	}
	if id, ok := strings.CutPrefix(route, "/sign-in/saml/"); ok && method == "GET" {
		if p := e.samlProvider(id); p != nil {
			return e.startSAML(ctx, req, p, q), true
		}
	}
	if rest, ok := strings.CutPrefix(route, "/saml/"); ok {
		id, what, _ := strings.Cut(rest, "/")
		if p := e.samlProvider(id); p != nil {
			switch {
			case method == "GET" && what == "metadata":
				return e.samlMetadata(p), true
			case method == "POST" && what == "acs":
				return e.finishSAML(ctx, req, p), true
			}
		}
	}
	return Response{}, false
}

func xmlEsc(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;").Replace(s)
}

// GET /saml/{id}/metadata
func (e *Engine) samlMetadata(p *SAMLProvider) Response {
	body := `<?xml version="1.0" encoding="UTF-8"?>` +
		`<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="` + xmlEsc(p.SPEntityID) + `">` +
		`<md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">` +
		`<md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>` +
		`<md:NameIDFormat>urn:oasis:names:tc:SAML:2.0:nameid-format:persistent</md:NameIDFormat>` +
		`<md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="` + xmlEsc(e.samlACS(p)) + `" index="0" isDefault="true"/>` +
		`</md:SPSSODescriptor></md:EntityDescriptor>`
	return Response{Status: 200, Headers: map[string]string{"content-type": "application/samlmetadata+xml; charset=utf-8", "cache-control": "no-store"}, Body: body}
}

func (e *Engine) samlCookie(value string, maxAge int) string {
	same := "Lax"
	if e.secure {
		same = "None" // the identity provider posts back from another site
	}
	parts := []string{samlStateCookie + "=" + value, "Path=" + e.cfg.BasePath + "/saml", "HttpOnly", "SameSite=" + same, fmt.Sprintf("Max-Age=%d", max(maxAge, 0))}
	if e.secure {
		parts = append(parts, "Secure")
	}
	return strings.Join(parts, "; ")
}

// storedDeflate wraps data in deflate "stored" blocks: valid for any
// reader and needs no compressor.
func storedDeflate(data []byte) []byte {
	var out []byte
	for {
		n := min(len(data), 65535)
		final := byte(0)
		if n == len(data) {
			final = 1
		}
		out = append(out, final, byte(n), byte(n>>8), ^byte(n), ^byte(n>>8))
		out = append(out, data[:n]...)
		data = data[n:]
		if final == 1 {
			return out
		}
	}
}

// GET /sign-in/saml/{id}: sends the browser to the identity provider.
func (e *Engine) startSAML(ctx context.Context, req Request, p *SAMLProvider, q url.Values) Response {
	callback, ok1 := e.safeRedirect(q.Get("callbackURL"), "/")
	errorCallback, ok2 := e.safeRedirect(q.Get("errorCallbackURL"), callback)
	if !ok1 || !ok2 {
		return errorResponse(400, "invalid_callback_url", "callbackURL must be a path on this site or a URL on a trusted origin.")
	}
	if r := e.limit(ctx, req, "oauth", ""); r != nil {
		return *r
	}
	state, err := e.newToken()
	if err != nil {
		return e.storeError(err)
	}
	rnd, err := e.host.RandomBytes(16)
	if err != nil {
		return e.storeError(err)
	}
	requestID := "_" + hex.EncodeToString(rnd)
	data := map[string]string{"provider": p.ID, "callbackURL": callback, "errorCallbackURL": errorCallback, "requestId": requestID}
	if err := e.storeVerification(ctx, "saml-state:"+e.keyedHash("saml-state-id", state), e.keyedHash("saml-state", state), samlStateTTL, data); err != nil {
		return e.storeError(err)
	}
	authn := `<samlp:AuthnRequest xmlns:samlp="` + nsSAMLP + `" xmlns:saml="` + nsSAML + `" ID="` + requestID + `" Version="2.0" IssueInstant="` +
		e.host.Now().UTC().Format("2006-01-02T15:04:05Z") + `" Destination="` + xmlEsc(p.SSOURL) +
		`" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" AssertionConsumerServiceURL="` + xmlEsc(e.samlACS(p)) + `">` +
		`<saml:Issuer>` + xmlEsc(p.SPEntityID) + `</saml:Issuer><samlp:NameIDPolicy AllowCreate="true"/></samlp:AuthnRequest>`
	u, _ := url.Parse(p.SSOURL)
	qs := u.Query()
	qs.Set("SAMLRequest", base64.StdEncoding.EncodeToString(storedDeflate([]byte(authn))))
	qs.Set("RelayState", state)
	u.RawQuery = qs.Encode()
	r := redirect(u.String())
	r.Cookies = []string{e.samlCookie(state, int(samlStateTTL.Seconds()))}
	return r
}

type samlFail struct{ code, why string }

func (f *samlFail) Error() string { return f.code + ": " + f.why }

func fail(code, why string, a ...any) *samlFail { return &samlFail{code, fmt.Sprintf(why, a...)} }

// POST /saml/{id}/acs: the identity provider's answer, carried by the
// person's browser.
func (e *Engine) finishSAML(ctx context.Context, req Request, p *SAMLProvider) Response {
	clear := e.samlCookie("", -1)
	reply := func(r Response) Response { r.Cookies = append(r.Cookies, clear); return r }
	if len(req.Body) > maxSAMLForm {
		return reply(errorResponse(400, "bad_request", "The sign-in response is too large."))
	}
	form, err := url.ParseQuery(req.Body)
	if err != nil {
		return reply(errorResponse(400, "bad_request", "Send a form with SAMLResponse and RelayState."))
	}
	state := form.Get("RelayState")
	cookie := cookieValue(header(req, "cookie"), samlStateCookie)
	if state == "" || cookie == "" || !hashEqual(state, cookie) {
		return reply(errorResponse(400, "state_mismatch", "This sign-in did not start in this browser. Start again."))
	}
	if r := e.limit(ctx, req, "oauth", ""); r != nil {
		return reply(*r)
	}
	data, err := e.redeemToken(ctx, "saml-state", state)
	if err != nil {
		return reply(e.storeError(err))
	}
	if data == nil || data["provider"] != p.ID {
		return reply(errorResponse(400, "state_mismatch", "This sign-in has expired or was already used. Start again."))
	}
	back := func(code string) Response { return reply(redirect(withQuery(data["errorCallbackURL"], "error", code))) }

	id, ferr := e.checkSAMLResponse(ctx, p, form.Get("SAMLResponse"), data["requestId"])
	if ferr != nil {
		var f *samlFail
		if errors.As(ferr, &f) {
			e.host.Log("warn", "saml response refused", map[string]any{"provider": p.ID, "reason": f.why})
			e.audit(ctx, "", "saml.rejected", map[string]any{"provider": p.ID, "code": f.code, "ip": clientIP(req)})
			return back(f.code)
		}
		return reply(e.storeError(ferr))
	}

	email, ok := normalizeEmail(id.email)
	if !ok {
		return back("email_missing")
	}
	if len(p.Domains) > 0 {
		at := strings.LastIndexByte(email, '@')
		allowed := false
		for _, d := range p.Domains {
			if email[at+1:] == d {
				allowed = true
			}
		}
		if !allowed {
			e.audit(ctx, "", "saml.rejected", map[string]any{"provider": p.ID, "code": "saml_domain_not_allowed", "ip": clientIP(req)})
			return back("saml_domain_not_allowed")
		}
	}
	providerID := "saml:" + p.ID
	store := e.host.Store()
	account, err := store.FindOne(ctx, "account", hostapi.Where{"providerId": providerID, "providerAccountId": id.subject})
	if err != nil {
		return reply(e.storeError(err))
	}
	var user hostapi.Row
	if account != nil {
		if user, err = store.FindOne(ctx, "user", hostapi.Where{"id": rowString(account, "userId")}); err != nil {
			return reply(e.storeError(err))
		}
	}
	if user == nil {
		existing, err := e.findUserByEmail(ctx, email)
		if err != nil {
			return reply(e.storeError(err))
		}
		switch {
		case existing != nil && len(p.Domains) == 0:
			// Never join on email alone. A company that lists its domains
			// has told us the identity provider speaks for them.
			return back("account_exists")
		case existing != nil:
			user = existing
		default:
			if user, err = e.createUser(ctx, email, id.name, true); err != nil {
				return reply(e.storeError(err))
			}
			e.audit(ctx, rowString(user, "id"), "user.created", map[string]any{"method": providerID})
		}
		now := e.host.Now()
		aid, _ := e.newID()
		if _, err := store.Create(ctx, "account", hostapi.Row{
			"id": aid, "userId": rowString(user, "id"), "providerId": providerID, "providerAccountId": id.subject,
			"createdAt": millis(now), "updatedAt": millis(now),
		}); err != nil {
			return reply(e.storeError(err))
		}
		if existing != nil {
			if v, _ := existing["emailVerified"].(bool); !v {
				_ = e.markVerified(ctx, rowString(existing, "id"))
			}
		}
	}
	if e.banned(user) {
		e.audit(ctx, rowString(user, "id"), "sign_in.banned", map[string]any{"method": providerID, "ip": clientIP(req)})
		return back("user_banned")
	}
	if p.Organization != "" {
		if err := e.samlJoinOrg(ctx, p, rowString(user, "id")); err != nil {
			return reply(e.storeError(err))
		}
	}
	return reply(e.signIn(ctx, req, user, providerID, data["callbackURL"]))
}

func (e *Engine) samlJoinOrg(ctx context.Context, p *SAMLProvider, userID string) error {
	store := e.host.Store()
	org, err := store.FindOne(ctx, "organization", hostapi.Where{"slug": p.Organization})
	if err != nil || org == nil {
		if err == nil {
			e.host.Log("warn", "saml provider names an organization that does not exist", map[string]any{"provider": p.ID, "organization": p.Organization})
		}
		return err
	}
	orgID := rowString(org, "id")
	m, err := store.FindOne(ctx, "org_member", hostapi.Where{"orgId": orgID, "userId": userID, "unitId": ""})
	if err != nil || m != nil {
		return err
	}
	id, err := e.newID()
	if err != nil {
		return err
	}
	now := millis(e.host.Now())
	if _, err = store.Create(ctx, "org_member", hostapi.Row{"id": id, "orgId": orgID, "userId": userID, "unitId": "", "role": p.Role, "createdAt": now, "updatedAt": now}); err != nil {
		return err
	}
	e.audit(ctx, userID, "org.member.joined", map[string]any{"orgId": orgID, "role": p.Role, "via": "saml:" + p.ID})
	return nil
}

type samlIdentity struct{ subject, email, name string }

func parseSAMLTime(s string) (time.Time, bool) {
	t, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(s))
	return t, err == nil
}

// checkSAMLResponse is the whole trust decision. It returns the person's
// identity only when the assertion is signed by a certificate from the
// config and says what it should: from the right issuer, for this app, to
// this address, in answer to this request, within its time, once.
func (e *Engine) checkSAMLResponse(ctx context.Context, p *SAMLProvider, b64Response, requestID string) (samlIdentity, error) {
	var zero samlIdentity
	raw, err := base64.StdEncoding.DecodeString(strings.Map(func(r rune) rune {
		if r == '\n' || r == '\r' || r == ' ' || r == '\t' {
			return -1
		}
		return r
	}, b64Response))
	if err != nil {
		return zero, fail("saml_response_invalid", "not base64")
	}
	doc, err := parseXML(raw)
	if err != nil {
		return zero, fail("saml_response_invalid", "%v", err)
	}
	if !doc.is(nsSAMLP, "Response") {
		return zero, fail("saml_response_invalid", "the root is not a Response")
	}
	// One assertion, a direct child of the response, and no hidden or
	// encrypted ones anywhere else: this is what stops signature wrapping.
	var assertions []*xnode
	encrypted := false
	doc.walk(func(n *xnode) {
		if n.is(nsSAML, "Assertion") {
			assertions = append(assertions, n)
		}
		if n.is(nsSAML, "EncryptedAssertion") || n.is(nsSAML, "EncryptedID") || n.is(nsSAML, "EncryptedAttribute") {
			encrypted = true
		}
	})
	if encrypted {
		return zero, fail("saml_response_invalid", "encrypted content is not supported")
	}
	if len(assertions) != 1 || assertions[0].parent != doc {
		return zero, fail("saml_response_invalid", "expected exactly one assertion directly in the response, found %d", len(assertions))
	}
	as := assertions[0]
	if err := verifySigned(ctx, e.host.Signatures(), doc, as, p.keys); err != nil {
		if errors.Is(err, errSigMissing) {
			return zero, fail("saml_unsigned", "the assertion carries no signature")
		}
		return zero, fail("saml_signature_invalid", "%v", err)
	}

	// From here on, only what is inside the signed assertion is believed,
	// apart from the response's own status, which can only say no.
	skew := time.Duration(p.ClockSkewSeconds) * time.Second
	now := e.host.Now()
	if st := doc.kid(nsSAMLP, "Status"); st != nil {
		if c := st.kid(nsSAMLP, "StatusCode"); c == nil || c.attr("Value") != "urn:oasis:names:tc:SAML:2.0:status:Success" {
			return zero, fail("saml_rejected", "the identity provider did not say success")
		}
	} else {
		return zero, fail("saml_response_invalid", "no status")
	}
	if as.attr("Version") != "2.0" {
		return zero, fail("saml_response_invalid", "assertion version")
	}
	if iss := as.kid(nsSAML, "Issuer"); iss == nil || iss.text() != p.EntityID {
		return zero, fail("saml_issuer_mismatch", "the assertion names another issuer")
	}
	// Subject: a bearer confirmation for this address, this request, now.
	subj := as.kid(nsSAML, "Subject")
	if subj == nil {
		return zero, fail("saml_response_invalid", "no subject")
	}
	confirmed := false
	for _, sc := range subj.kids(nsSAML, "SubjectConfirmation") {
		if sc.attr("Method") != "urn:oasis:names:tc:SAML:2.0:cm:bearer" {
			continue
		}
		d := sc.kid(nsSAML, "SubjectConfirmationData")
		if d == nil || d.attr("Recipient") != e.samlACS(p) || d.attr("InResponseTo") != requestID || requestID == "" {
			continue
		}
		until, ok := parseSAMLTime(d.attr("NotOnOrAfter"))
		if !ok || !now.Before(until.Add(skew)) {
			continue
		}
		if nb := d.attr("NotBefore"); nb != "" {
			if t, ok := parseSAMLTime(nb); !ok || now.Add(skew).Before(t) {
				continue
			}
		}
		confirmed = true
	}
	if !confirmed {
		return zero, fail("saml_rejected", "no valid bearer confirmation for this address and request")
	}
	// Conditions: a time window and this app as the audience.
	cond := as.kid(nsSAML, "Conditions")
	if cond == nil {
		return zero, fail("saml_response_invalid", "no conditions")
	}
	for _, c := range cond.children {
		if !c.is(nsSAML, "AudienceRestriction") {
			return zero, fail("saml_rejected", "a condition we do not know: %s", c.local)
		}
	}
	nb, ok1 := parseSAMLTime(cond.attr("NotBefore"))
	if cond.attr("NotBefore") != "" && (!ok1 || now.Add(skew).Before(nb)) {
		return zero, fail("saml_expired", "not valid yet")
	}
	na, ok2 := parseSAMLTime(cond.attr("NotOnOrAfter"))
	if !ok2 || !now.Before(na.Add(skew)) {
		return zero, fail("saml_expired", "no end time, or already over")
	}
	restrictions := cond.kids(nsSAML, "AudienceRestriction")
	if len(restrictions) == 0 {
		return zero, fail("saml_audience_mismatch", "no audience")
	}
	for _, r := range restrictions {
		match := false
		for _, a := range r.kids(nsSAML, "Audience") {
			if a.text() == p.SPEntityID {
				match = true
			}
		}
		if !match {
			return zero, fail("saml_audience_mismatch", "the assertion is for another audience")
		}
	}
	// Once only. The record outlives the assertion by the skew.
	aid := as.attr("ID")
	if len(aid) > 256 {
		return zero, fail("saml_response_invalid", "assertion id")
	}
	sum := sha256.Sum256([]byte(p.ID + "\x00" + aid))
	rec, err := e.host.Store().Increment(ctx, "verification", "saml-assertion-"+hex.EncodeToString(sum[:16]), "attempts", hostapi.Row{
		"id": "saml-assertion-" + hex.EncodeToString(sum[:16]), "identifier": "saml-assertion:" + hex.EncodeToString(sum[:8]),
		"value": hex.EncodeToString(sum[:]), "data": "{}", "createdAt": millis(now), "expiresAt": millis(na.Add(skew + time.Minute)),
	})
	if err != nil {
		return zero, err
	}
	if n, _ := rec["attempts"].(float64); n > 1 {
		return zero, fail("saml_replayed", "this assertion was already used")
	}

	// Who it is.
	nameID := subj.kid(nsSAML, "NameID")
	if nameID == nil || nameID.text() == "" || len(nameID.text()) > 512 {
		return zero, fail("saml_response_invalid", "no name id")
	}
	format := nameID.attr("Format")
	if format == "urn:oasis:names:tc:SAML:2.0:nameid-format:transient" {
		return zero, fail("saml_response_invalid", "a transient name id cannot identify a person")
	}
	id := samlIdentity{subject: nameID.text()}
	attrs := map[string]string{}
	for _, st := range as.kids(nsSAML, "AttributeStatement") {
		for _, a := range st.kids(nsSAML, "Attribute") {
			if vals := a.kids(nsSAML, "AttributeValue"); len(vals) > 0 {
				for _, key := range []string{a.attr("Name"), a.attr("FriendlyName")} {
					if _, dup := attrs[key]; key != "" && !dup {
						attrs[key] = vals[0].text()
					}
				}
			}
		}
	}
	pick := func(configured string, common ...string) string {
		if configured != "" {
			return attrs[configured]
		}
		for _, k := range common {
			if v := attrs[k]; v != "" {
				return v
			}
		}
		return ""
	}
	id.email = pick(p.EmailAttribute, "email", "mail", "emailAddress", "Email",
		"http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
		"urn:oid:0.9.2342.19200300.100.1.3")
	if id.email == "" && (format == "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress" || strings.Contains(id.subject, "@")) {
		id.email = id.subject
	}
	id.name = pick(p.NameAttribute, "name", "displayName", "cn",
		"http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name",
		"urn:oid:2.16.840.1.113730.3.1.241")
	return id, nil
}
