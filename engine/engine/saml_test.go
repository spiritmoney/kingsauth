//go:build enterprise

package engine

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/pem"
	"math/big"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"
)

// An identity provider in a test tube. The expected canonical forms are
// written out by hand here, apart from the engine's own canonicalizer, so
// the two cannot agree by sharing a mistake.

type idp struct {
	key  *rsa.PrivateKey
	cert string
}

func newIdP(t *testing.T) *idp {
	t.Helper()
	k, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	tpl := &x509.Certificate{SerialNumber: big.NewInt(7), Subject: pkix.Name{CommonName: "idp"}, NotBefore: time.Unix(0, 0), NotAfter: time.Unix(1000, 0)}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &k.PublicKey, k)
	if err != nil {
		t.Fatal(err)
	}
	return &idp{key: k, cert: string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))}
}

const (
	idpEntity = "https://idp.acme.test/entity"
	acsURL    = origin + "/api/auth/saml/acme/acs"
	spEntity  = origin + "/api/auth/saml/acme/metadata"
)

type claims struct {
	id, requestID, issuer, audience, recipient, nameID string
	notBefore, notOnOrAfter, confirmUntil              string
	email, name                                        string
	status                                             string
	sigAlg                                             string
}

func (c claims) defaults(h *fakeHost, requestID string) claims {
	ts := func(d time.Duration) string { return h.now.Add(d).UTC().Format("2006-01-02T15:04:05Z") }
	set := func(p *string, v string) {
		if *p == "" {
			*p = v
		}
	}
	set(&c.id, "_assertion1")
	c.requestID = requestID
	set(&c.issuer, idpEntity)
	set(&c.audience, spEntity)
	set(&c.recipient, acsURL)
	set(&c.nameID, "alice@acme.test")
	set(&c.notBefore, ts(-time.Minute))
	set(&c.notOnOrAfter, ts(5*time.Minute))
	set(&c.confirmUntil, ts(5*time.Minute))
	set(&c.email, "alice@acme.test")
	set(&c.name, "Alice Adeyemi")
	set(&c.status, "urn:oasis:names:tc:SAML:2.0:status:Success")
	set(&c.sigAlg, algRSASHA256)
	return c
}

func (c claims) rest() string {
	return `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">` + c.nameID + `</saml:NameID>` +
		`<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="` + c.requestID +
		`" NotOnOrAfter="` + c.confirmUntil + `" Recipient="` + c.recipient + `"></saml:SubjectConfirmationData></saml:SubjectConfirmation></saml:Subject>` +
		`<saml:Conditions NotBefore="` + c.notBefore + `" NotOnOrAfter="` + c.notOnOrAfter + `"><saml:AudienceRestriction><saml:Audience>` + c.audience +
		`</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
		`<saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>` + c.email + `</saml:AttributeValue></saml:Attribute>` +
		`<saml:Attribute Name="displayName"><saml:AttributeValue>` + c.name + `</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>`
}

const (
	dsNS  = "http://www.w3.org/2000/09/xmldsig#"
	samlN = "urn:oasis:names:tc:SAML:2.0:assertion"
)

func (c claims) issuerXML() string { return `<saml:Issuer>` + c.issuer + `</saml:Issuer>` }

// signature signs the canonical assertion by hand.
func (i *idp) signature(c claims, key *rsa.PrivateKey) string {
	canon := `<saml:Assertion xmlns:saml="` + samlN + `" ID="` + c.id + `" IssueInstant="2027-01-04T09:00:00Z" Version="2.0">` + c.issuerXML() + c.rest() + `</saml:Assertion>`
	dig := sha256.Sum256([]byte(canon))
	inner := `<ds:CanonicalizationMethod Algorithm="` + algExcC14N + `"></ds:CanonicalizationMethod>` +
		`<ds:SignatureMethod Algorithm="` + c.sigAlg + `"></ds:SignatureMethod>` +
		`<ds:Reference URI="#` + c.id + `"><ds:Transforms><ds:Transform Algorithm="` + algEnveloped + `"></ds:Transform>` +
		`<ds:Transform Algorithm="` + algExcC14N + `"></ds:Transform></ds:Transforms>` +
		`<ds:DigestMethod Algorithm="` + algSHA256 + `"></ds:DigestMethod><ds:DigestValue>` + base64.StdEncoding.EncodeToString(dig[:]) + `</ds:DigestValue></ds:Reference>`
	canonInfo := `<ds:SignedInfo xmlns:ds="` + dsNS + `">` + inner + `</ds:SignedInfo>`
	h := sha256.Sum256([]byte(canonInfo))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, h[:])
	if err != nil {
		panic(err)
	}
	return `<ds:Signature xmlns:ds="` + dsNS + `"><ds:SignedInfo>` + inner + `</ds:SignedInfo><ds:SignatureValue>` + base64.StdEncoding.EncodeToString(sig) + `</ds:SignatureValue></ds:Signature>`
}

func (c claims) assertion(sig string) string {
	return `<saml:Assertion ID="` + c.id + `" IssueInstant="2027-01-04T09:00:00Z" Version="2.0">` + c.issuerXML() + sig + c.rest() + `</saml:Assertion>`
}

func (c claims) response(inner string) string {
	return `<?xml version="1.0"?><samlp:Response xmlns:samlp="` + nsSAMLP + `" xmlns:saml="` + samlN + `" xmlns:xs="http://www.w3.org/2001/XMLSchema" ID="_resp1" Version="2.0" ` +
		`InResponseTo="` + c.requestID + `" Destination="` + acsURL + `"><samlp:Status><samlp:StatusCode Value="` + c.status + `"></samlp:StatusCode></samlp:Status>` + inner + `</samlp:Response>`
}

func (i *idp) signed(c claims) string { return c.response(c.assertion(i.signature(c, i.key))) }

func samlEngine(t *testing.T, i *idp, mod func(*SAMLProvider)) (*Engine, *fakeHost) {
	t.Helper()
	h := newFakeHost()
	p := SAMLProvider{ID: "acme", Name: "Acme", EntityID: idpEntity, SSOURL: "https://idp.acme.test/sso", Certificates: []string{i.cert}}
	if mod != nil {
		mod(&p)
	}
	e, err := New(Config{
		BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, Mailer: true,
		Organizations: OrganizationsConfig{Enabled: true},
		SAML:          SAMLConfig{Providers: []SAMLProvider{p}},
	}, h)
	if err != nil {
		t.Fatal(err)
	}
	return e, h
}

var idRe = regexp.MustCompile(`ID="(_[0-9a-f]+)"`)

// begin starts a sign-in and returns what the browser would hold.
func begin(t *testing.T, e *Engine) (requestID, state, cookie string) {
	t.Helper()
	r := get(e, "/api/auth/sign-in/saml/acme?callbackURL=/home", "")
	if r.Status != 302 {
		t.Fatalf("start: %d %s", r.Status, r.Body)
	}
	u, _ := url.Parse(r.Headers["location"])
	if u.Host != "idp.acme.test" {
		t.Fatalf("sent to %s", u.Host)
	}
	raw, err := base64.StdEncoding.DecodeString(u.Query().Get("SAMLRequest"))
	if err != nil || len(raw) < 6 || raw[0] != 1 { // one final stored block
		t.Fatalf("not a stored deflate block: %v", err)
	}
	doc, err := parseXML(raw[5:])
	if err != nil {
		t.Fatalf("the request is not XML: %v", err)
	}
	if doc.attr("AssertionConsumerServiceURL") != acsURL || doc.attr("Destination") != "https://idp.acme.test/sso" {
		t.Fatalf("wrong addresses in the request")
	}
	state = u.Query().Get("RelayState")
	if len(r.Cookies) != 1 || !strings.Contains(r.Cookies[0], "SameSite=None") || !strings.Contains(r.Cookies[0], "Secure") {
		t.Fatalf("cookie: %v", r.Cookies)
	}
	return idRe.FindStringSubmatch(string(raw))[1], state, strings.SplitN(r.Cookies[0], ";", 2)[0]
}

func acs(e *Engine, xml, state, cookie string) Response {
	form := url.Values{"SAMLResponse": {base64.StdEncoding.EncodeToString([]byte(xml))}, "RelayState": {state}}
	return e.Handle(context.Background(), Request{Method: "POST", URL: origin + "/api/auth/saml/acme/acs", Body: form.Encode(),
		Headers: map[string]string{"origin": "https://idp.acme.test", "cookie": cookie, "content-type": "application/x-www-form-urlencoded"}})
}

func errorOf(t *testing.T, r Response) string {
	t.Helper()
	if r.Status != 302 {
		t.Fatalf("expected a redirect, got %d %s", r.Status, r.Body)
	}
	u, _ := url.Parse(r.Headers["location"])
	return u.Query().Get("error")
}

func TestSAMLSignInCreatesUserAndJoinsOrganization(t *testing.T) {
	i := newIdP(t)
	e, h := samlEngine(t, i, func(p *SAMLProvider) { p.Organization = "acme"; p.Role = "member"; p.Domains = []string{"acme.test"} })
	ctx := context.Background()
	_, _ = h.Create(ctx, "organization", map[string]any{"id": "org1", "slug": "acme", "name": "Acme", "createdAt": float64(1), "updatedAt": float64(1)})
	rid, state, cookie := begin(t, e)
	r := acs(e, i.signed(claims{}.defaults(h, rid)), state, cookie)
	if r.Status != 302 || r.Headers["location"] != "/home" {
		t.Fatalf("sign-in: %d %s %s", r.Status, r.Headers["location"], r.Body)
	}
	if r.Headers["set-cookie"] == "" {
		t.Fatal("no session started")
	}
	user, _ := h.FindOne(ctx, "user", map[string]any{"email": "alice@acme.test"})
	if user == nil || user["name"] != "Alice Adeyemi" || user["emailVerified"] != true {
		t.Fatalf("user: %v", user)
	}
	if a, _ := h.FindOne(ctx, "account", map[string]any{"providerId": "saml:acme", "providerAccountId": "alice@acme.test"}); a == nil {
		t.Fatal("no account row")
	}
	if m, _ := h.FindOne(ctx, "org_member", map[string]any{"orgId": "org1", "userId": user["id"]}); m == nil || m["role"] != "member" {
		t.Fatalf("member: %v", m)
	}
	// The same person signing in again is the same user.
	rid, state, cookie = begin(t, e)
	c := claims{id: "_assertion2"}.defaults(h, rid)
	if r := acs(e, i.signed(c), state, cookie); r.Headers["location"] != "/home" {
		t.Fatalf("second sign-in: %s", r.Headers["location"])
	}
	if n, _ := h.Count(ctx, "user", nil); n != 1 {
		t.Fatalf("%d users", n)
	}
}

func TestSAMLMetadata(t *testing.T) {
	e, _ := samlEngine(t, newIdP(t), nil)
	r := get(e, "/api/auth/saml/acme/metadata", "")
	doc, err := parseXML([]byte(r.Body))
	if r.Status != 200 || err != nil || doc.attr("entityID") != spEntity {
		t.Fatalf("metadata: %d %v", r.Status, err)
	}
	if !strings.Contains(r.Body, `WantAssertionsSigned="true"`) || !strings.Contains(r.Body, acsURL) {
		t.Fatal("metadata misses the address or the signing requirement")
	}
}

// Every way of getting a bad response past the checks, one by one. Each
// must end in an error and never in a session.
func TestSAMLRefusals(t *testing.T) {
	i := newIdP(t)
	other := newIdP(t)
	type tc struct {
		name string
		want string
		make func(h *fakeHost, rid string) string
	}
	sign := func(c claims) string { return i.signed(c) }
	cases := []tc{
		{"unsigned assertion", "saml_unsigned", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			return c.response(c.assertion(""))
		}},
		{"signed by another key", "saml_signature_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			return c.response(c.assertion(i.signature(c, other.key)))
		}},
		{"name changed after signing", "saml_signature_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			return strings.Replace(sign(c), ">alice@acme.test</saml:NameID>", ">boss@acme.test</saml:NameID>", 1)
		}},
		{"attribute changed after signing", "saml_signature_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			return strings.Replace(sign(c), "Alice Adeyemi", "Mallory", 1)
		}},
		{"a second, unsigned assertion beside the signed one", "saml_response_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			evil := c
			evil.id, evil.nameID, evil.email = "_evil", "boss@acme.test", "boss@acme.test"
			return c.response(evil.assertion("") + c.assertion(i.signature(c, i.key)))
		}},
		{"the signed assertion hidden in Extensions", "saml_response_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			evil := c
			evil.id, evil.nameID, evil.email = "_evil", "boss@acme.test", "boss@acme.test"
			return c.response(`<samlp:Extensions>` + c.assertion(i.signature(c, i.key)) + `</samlp:Extensions>` + evil.assertion(""))
		}},
		{"the signed assertion inside the evil one", "saml_response_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			evil := c
			evil.id, evil.nameID, evil.email = "_evil", "boss@acme.test", "boss@acme.test"
			evilXML := strings.Replace(evil.assertion(""), "</saml:Issuer>", "</saml:Issuer><saml:Advice>"+c.assertion(i.signature(c, i.key))+"</saml:Advice>", 1)
			return c.response(evilXML)
		}},
		{"evil assertion with the signed one's ID and its signature", "saml_signature_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			evil := c
			evil.nameID, evil.email = "boss@acme.test", "boss@acme.test"
			return c.response(evil.assertion(i.signature(c, i.key)))
		}},
		{"signature taken from another assertion id", "saml_signature_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			d := c
			d.id = "_other"
			return c.response(c.assertion(i.signature(d, i.key)))
		}},
		{"a doctype", "saml_response_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			return `<!DOCTYPE x [<!ENTITY a "b">]>` + strings.TrimPrefix(sign(c), `<?xml version="1.0"?>`)
		}},
		{"sha-1 signature", "saml_signature_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			c.sigAlg = "http://www.w3.org/2000/09/xmldsig#rsa-sha1"
			return sign(c)
		}},
		{"encrypted assertion", "saml_response_invalid", func(h *fakeHost, rid string) string {
			c := claims{}.defaults(h, rid)
			return c.response(`<saml:EncryptedAssertion></saml:EncryptedAssertion>` + c.assertion(i.signature(c, i.key)))
		}},
		{"another issuer", "saml_issuer_mismatch", func(h *fakeHost, rid string) string {
			return sign(claims{issuer: "https://evil.test"}.defaults(h, rid))
		}},
		{"another audience", "saml_audience_mismatch", func(h *fakeHost, rid string) string {
			return sign(claims{audience: "https://other-app.test"}.defaults(h, rid))
		}},
		{"another recipient", "saml_rejected", func(h *fakeHost, rid string) string {
			return sign(claims{recipient: "https://evil.test/acs"}.defaults(h, rid))
		}},
		{"an answer to another request", "saml_rejected", func(h *fakeHost, rid string) string {
			return sign(claims{}.defaults(h, "_someoneelses"))
		}},
		{"over", "saml_expired", func(h *fakeHost, rid string) string {
			return sign(claims{notOnOrAfter: h.now.Add(-10 * time.Minute).UTC().Format("2006-01-02T15:04:05Z")}.defaults(h, rid))
		}},
		{"not yet", "saml_expired", func(h *fakeHost, rid string) string {
			return sign(claims{notBefore: h.now.Add(time.Hour).UTC().Format("2006-01-02T15:04:05Z")}.defaults(h, rid))
		}},
		{"confirmation over", "saml_rejected", func(h *fakeHost, rid string) string {
			return sign(claims{confirmUntil: h.now.Add(-10 * time.Minute).UTC().Format("2006-01-02T15:04:05Z")}.defaults(h, rid))
		}},
		{"the identity provider said no", "saml_rejected", func(h *fakeHost, rid string) string {
			return sign(claims{status: "urn:oasis:names:tc:SAML:2.0:status:Responder"}.defaults(h, rid))
		}},
		{"not a response", "saml_response_invalid", func(h *fakeHost, rid string) string { return `<a/>` }},
		{"nonsense", "saml_response_invalid", func(h *fakeHost, rid string) string { return `<a><b></a>` }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e, h := samlEngine(t, i, nil)
			rid, state, cookie := begin(t, e)
			r := acs(e, c.make(h, rid), state, cookie)
			if got := errorOf(t, r); got != c.want {
				t.Fatalf("error %q, want %q", got, c.want)
			}
			if r.Headers["set-cookie"] != "" {
				t.Fatal("a session was started")
			}
			if n, _ := h.Count(context.Background(), "user", nil); n != 0 {
				t.Fatal("a user was created")
			}
		})
	}
}

func TestSAMLBrowserBindingAndSingleUse(t *testing.T) {
	i := newIdP(t)
	e, h := samlEngine(t, i, nil)
	rid, state, cookie := begin(t, e)
	good := i.signed(claims{}.defaults(h, rid))
	// Another browser (no cookie, or someone else's) gets nowhere.
	if r := acs(e, good, state, ""); r.Status != 400 {
		t.Fatalf("no cookie: %d", r.Status)
	}
	if r := acs(e, good, state, samlStateCookie+"=nope"); r.Status != 400 {
		t.Fatalf("wrong cookie: %d", r.Status)
	}
	if r := acs(e, good, "made-up", cookie); r.Status != 400 {
		t.Fatalf("made-up state: %d", r.Status)
	}
	if r := acs(e, good, state, cookie); r.Headers["location"] != "/home" {
		t.Fatalf("the real one: %v", r.Headers)
	}
	// The same answer again: the state is spent.
	if r := acs(e, good, state, cookie); r.Status != 400 {
		t.Fatalf("replay: %d", r.Status)
	}
	// And the assertion itself is remembered even for a fresh request.
	p := e.samlProvider("acme")
	c := claims{id: "_once"}.defaults(h, "_req")
	if _, err := e.checkSAMLResponse(context.Background(), p, base64.StdEncoding.EncodeToString([]byte(i.signed(c))), "_req"); err != nil {
		t.Fatal(err)
	}
	_, err := e.checkSAMLResponse(context.Background(), p, base64.StdEncoding.EncodeToString([]byte(i.signed(c))), "_req")
	if f, ok := err.(*samlFail); !ok || f.code != "saml_replayed" {
		t.Fatalf("replayed assertion: %v", err)
	}
}

func TestSAMLNeverJoinsExistingUsersByEmailAlone(t *testing.T) {
	i := newIdP(t)
	for _, domains := range [][]string{nil, {"acme.test"}} {
		e, h := samlEngine(t, i, func(p *SAMLProvider) { p.Domains = domains })
		ctx := context.Background()
		_, _ = h.Create(ctx, "user", map[string]any{"id": "u1", "email": "alice@acme.test", "name": "A", "emailVerified": false, "createdAt": float64(1), "updatedAt": float64(1)})
		rid, state, cookie := begin(t, e)
		r := acs(e, i.signed(claims{}.defaults(h, rid)), state, cookie)
		if domains == nil {
			if errorOf(t, r) != "account_exists" {
				t.Fatalf("joined on email alone: %v", r.Headers)
			}
		} else if r.Headers["location"] != "/home" {
			t.Fatalf("a company that lists its domains should join: %v", r.Headers)
		}
	}
}

func TestSAMLDomainsAreEnforced(t *testing.T) {
	i := newIdP(t)
	e, h := samlEngine(t, i, func(p *SAMLProvider) { p.Domains = []string{"other.test"} })
	rid, state, cookie := begin(t, e)
	r := acs(e, i.signed(claims{}.defaults(h, rid)), state, cookie)
	if errorOf(t, r) != "saml_domain_not_allowed" {
		t.Fatalf("%v", r.Headers)
	}
}

func TestSAMLConfigFailsClosed(t *testing.T) {
	i := newIdP(t)
	bad := []func(*SAMLProvider){
		func(p *SAMLProvider) { p.Certificates = nil },
		func(p *SAMLProvider) { p.Certificates = []string{"not a certificate"} },
		func(p *SAMLProvider) { p.EntityID = "" },
		func(p *SAMLProvider) { p.SSOURL = "http://idp.acme.test/sso" },
		func(p *SAMLProvider) { p.ID = "Bad ID" },
		func(p *SAMLProvider) { p.Organization = "acme"; p.Role = "nonesuch" },
	}
	for n, mod := range bad {
		p := SAMLProvider{ID: "acme", EntityID: idpEntity, SSOURL: "https://idp.acme.test/sso", Certificates: []string{i.cert}}
		mod(&p)
		_, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, Mailer: true,
			Organizations: OrganizationsConfig{Enabled: true}, SAML: SAMLConfig{Providers: []SAMLProvider{p}}}, newFakeHost())
		if err == nil {
			t.Errorf("case %d: expected a configuration error", n)
		}
	}
	// A bare base64 certificate works too.
	block, _ := pem.Decode([]byte(i.cert))
	if _, err := rsaKeysFromCertificates(base64.StdEncoding.EncodeToString(block.Bytes)); err != nil {
		t.Fatal(err)
	}
}

func TestExclusiveCanonicalization(t *testing.T) {
	// Unused declarations drop out, used ones come from ancestors, and
	// attributes sort by namespace then name.
	doc, err := parseXML([]byte(`<a:r xmlns:a="urn:a" xmlns:b="urn:b" xmlns:c="urn:c" xmlns="urn:d"><a:x z="1" b:y="2" a="3" xmlns:c="urn:c2">t &amp; &lt;<k/></a:x></a:r>`))
	if err != nil {
		t.Fatal(err)
	}
	got := string(canonicalize(doc.children[0], nil, nil))
	want := `<a:x xmlns:a="urn:a" xmlns:b="urn:b" a="3" z="1" b:y="2">t &amp; &lt;<k xmlns="urn:d"></k></a:x>`
	if got != want {
		t.Fatalf("\n got %s\nwant %s", got, want)
	}
	got = string(canonicalize(doc.children[0], nil, []string{"c"}))
	if !strings.Contains(got, `xmlns:c="urn:c2"`) {
		t.Fatalf("an inclusive prefix should show: %s", got)
	}
}
