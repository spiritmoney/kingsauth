package engine

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// ----- A tiny CBOR encoder, for building what authenticators send -----

type cborPair struct {
	k, v any
}

// cborMap keeps keys in the order given, as authenticators do.
type cborMap []cborPair

func cborHead(major byte, n uint64) []byte {
	switch {
	case n < 24:
		return []byte{major<<5 | byte(n)}
	case n < 1<<8:
		return []byte{major<<5 | 24, byte(n)}
	case n < 1<<16:
		return binary.BigEndian.AppendUint16([]byte{major<<5 | 25}, uint16(n))
	case n < 1<<32:
		return binary.BigEndian.AppendUint32([]byte{major<<5 | 26}, uint32(n))
	}
	return binary.BigEndian.AppendUint64([]byte{major<<5 | 27}, n)
}

func cborEncode(v any) []byte {
	switch x := v.(type) {
	case int:
		return cborEncode(int64(x))
	case int64:
		if x >= 0 {
			return cborHead(0, uint64(x))
		}
		return cborHead(1, uint64(-1-x))
	case []byte:
		return append(cborHead(2, uint64(len(x))), x...)
	case string:
		return append(cborHead(3, uint64(len(x))), x...)
	case bool:
		if x {
			return []byte{0xf5}
		}
		return []byte{0xf4}
	case cborMap:
		out := cborHead(5, uint64(len(x)))
		for _, p := range x {
			out = append(out, cborEncode(p.k)...)
			out = append(out, cborEncode(p.v)...)
		}
		return out
	}
	panic(fmt.Sprintf("cborEncode: %T", v))
}

// ----- A software authenticator -----

type softAuthenticator struct {
	t      *testing.T
	alg    int64
	ec     *ecdsa.PrivateKey
	rsa    *rsa.PrivateKey
	credID []byte
	count  uint32
	rpID   string
	origin string
	flags  byte // for the next ceremony
	user   []byte
}

func newAuthenticator(t *testing.T, alg int64) *softAuthenticator {
	a := &softAuthenticator{t: t, alg: alg, rpID: "app.example.com", origin: origin, flags: flagUP | flagUV, count: 0}
	a.credID = make([]byte, 16)
	rand.Read(a.credID)
	var err error
	if alg == algES256 {
		a.ec, err = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	} else {
		a.rsa, err = rsa.GenerateKey(rand.Reader, 2048)
	}
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func (a *softAuthenticator) cose() []byte {
	if a.ec != nil {
		pt, _ := a.ec.PublicKey.Bytes() // 0x04 || X || Y
		return cborEncode(cborMap{{1, 2}, {3, algES256}, {-1, 1}, {-2, pt[1:33]}, {-3, pt[33:65]}})
	}
	e := big4(a.rsa.PublicKey.E)
	return cborEncode(cborMap{{1, 3}, {3, algRS256}, {-1, a.rsa.PublicKey.N.Bytes()}, {-2, e}})
}

func big4(e int) []byte {
	b := binary.BigEndian.AppendUint32(nil, uint32(e))
	for len(b) > 1 && b[0] == 0 {
		b = b[1:]
	}
	return b
}

func (a *softAuthenticator) authData(withCred bool) []byte {
	h := sha256.Sum256([]byte(a.rpID))
	out := append([]byte(nil), h[:]...)
	flags := a.flags
	if withCred {
		flags |= flagAT
	}
	out = append(out, flags)
	out = binary.BigEndian.AppendUint32(out, a.count)
	if withCred {
		out = append(out, make([]byte, 16)...) // aaguid
		out = binary.BigEndian.AppendUint16(out, uint16(len(a.credID)))
		out = append(out, a.credID...)
		out = append(out, a.cose()...)
	}
	return out
}

func (a *softAuthenticator) clientData(typ, challenge string) []byte {
	b, _ := json.Marshal(map[string]any{"type": typ, "challenge": challenge, "origin": a.origin, "crossOrigin": false})
	return b
}

// register answers creation options the way navigator.credentials.create
// and PublicKeyCredential.toJSON() would.
func (a *softAuthenticator) register(options map[string]any) map[string]any {
	user := options["user"].(map[string]any)
	a.user, _ = b64url(user["id"].(string))
	att := cborEncode(cborMap{{"fmt", "none"}, {"attStmt", cborMap{}}, {"authData", a.authData(true)}})
	id := b64urlEncode(a.credID)
	return map[string]any{"id": id, "rawId": id, "type": "public-key", "response": map[string]any{
		"clientDataJSON":    b64urlEncode(a.clientData("webauthn.create", options["challenge"].(string))),
		"attestationObject": b64urlEncode(att),
		"transports":        []string{"internal", "hybrid"},
	}}
}

// assert answers request options, as navigator.credentials.get would.
func (a *softAuthenticator) assert(challenge string) map[string]any {
	a.count++
	ad := a.authData(false)
	cd := a.clientData("webauthn.get", challenge)
	return a.signed(ad, cd)
}

func (a *softAuthenticator) signed(ad, cd []byte) map[string]any {
	cdHash := sha256.Sum256(cd)
	digest := sha256.Sum256(append(append([]byte(nil), ad...), cdHash[:]...))
	var sig []byte
	var err error
	if a.ec != nil {
		sig, err = ecdsa.SignASN1(rand.Reader, a.ec, digest[:])
	} else {
		sig, err = rsa.SignPKCS1v15(rand.Reader, a.rsa, crypto.SHA256, digest[:])
	}
	if err != nil {
		a.t.Fatal(err)
	}
	id := b64urlEncode(a.credID)
	return map[string]any{"id": id, "rawId": id, "type": "public-key", "response": map[string]any{
		"clientDataJSON": b64urlEncode(cd), "authenticatorData": b64urlEncode(ad),
		"signature": b64urlEncode(sig), "userHandle": b64urlEncode(a.user),
	}}
}

// ----- Helpers -----

func passkeyEngine(t *testing.T, change func(*Config)) (*Engine, *fakeHost) {
	t.Helper()
	h := newFakeHost()
	cfg := Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		EmailPassword: true, Passkey: PasskeyConfig{Enabled: true}}
	if change != nil {
		change(&cfg)
	}
	e, err := New(cfg, h)
	if err != nil {
		t.Fatal(err)
	}
	return e, h
}

func signedUp(t *testing.T, e *Engine, email string) string {
	t.Helper()
	return sessionCookie(t, post(e, "/api/auth/sign-up/email", `{"email":"`+email+`","password":"correct horse"}`, ""))
}

func options(t *testing.T, r Response) map[string]any {
	t.Helper()
	var out struct {
		Options map[string]any `json:"options"`
	}
	if r.Status != 200 || json.Unmarshal([]byte(r.Body), &out) != nil || out.Options == nil {
		t.Fatalf("options: %d %s", r.Status, r.Body)
	}
	return out.Options
}

func postJSON(e *Engine, path string, body any, cookie string) Response {
	b, _ := json.Marshal(body)
	return post(e, path, string(b), cookie)
}

func addPasskey(t *testing.T, e *Engine, a *softAuthenticator, cookie string) Response {
	t.Helper()
	opts := options(t, post(e, "/api/auth/passkey/register/options", `{}`, cookie))
	return postJSON(e, "/api/auth/passkey/register/verify", map[string]any{"credential": a.register(opts), "name": "Laptop"}, cookie)
}

func signInWithPasskey(t *testing.T, e *Engine, a *softAuthenticator) Response {
	t.Helper()
	opts := options(t, post(e, "/api/auth/passkey/authenticate/options", `{}`, ""))
	return postJSON(e, "/api/auth/passkey/authenticate/verify", map[string]any{"credential": a.assert(opts["challenge"].(string))}, "")
}

func errorCode(r Response) string {
	var out struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	json.Unmarshal([]byte(r.Body), &out)
	return out.Error.Code
}

// ----- Tests -----

func TestPasskeyRegisterAndSignIn(t *testing.T) {
	for _, alg := range []int64{algES256, algRS256} {
		t.Run(fmt.Sprint(alg), func(t *testing.T) {
			e, h := passkeyEngine(t, nil)
			cookie := signedUp(t, e, "ada@example.com")
			opts := options(t, post(e, "/api/auth/passkey/register/options", `{}`, cookie))
			if opts["rp"].(map[string]any)["id"] != "app.example.com" || opts["attestation"] != "none" ||
				opts["authenticatorSelection"].(map[string]any)["userVerification"] != "required" {
				t.Fatalf("options: %v", opts)
			}
			a := newAuthenticator(t, alg)
			r := postJSON(e, "/api/auth/passkey/register/verify", map[string]any{"credential": a.register(opts), "name": "Laptop"}, cookie)
			if r.Status != 200 || !strings.Contains(r.Body, `"name":"Laptop"`) {
				t.Fatalf("register: %d %s", r.Status, r.Body)
			}
			pk := h.data["passkey"][0]
			if pk["algorithm"] != float64(alg) || pk["credentialId"] != b64urlEncode(a.credID) || pk["transports"] != "internal,hybrid" {
				t.Fatalf("stored: %v", pk)
			}

			r = signInWithPasskey(t, e, a)
			if r.Status != 200 {
				t.Fatalf("sign-in: %d %s", r.Status, r.Body)
			}
			s := get(e, "/api/auth/session", sessionCookie(t, r)).Body
			if !strings.Contains(s, "ada@example.com") {
				t.Fatalf("session: %s", s)
			}
			if h.data["passkey"][0]["counter"] != float64(1) || h.data["passkey"][0]["lastUsedAt"] == nil {
				t.Fatalf("counter not stored: %v", h.data["passkey"][0])
			}
			list := get(e, "/api/auth/passkeys", cookie)
			if list.Status != 200 || !strings.Contains(list.Body, "Laptop") || strings.Contains(list.Body, "publicKey") {
				t.Fatalf("list: %s", list.Body)
			}
		})
	}
}

func TestPasskeyChallengesWorkOnceAndExpire(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	a := newAuthenticator(t, algES256)
	addPasskey(t, e, a, cookie)

	opts := options(t, post(e, "/api/auth/passkey/authenticate/options", `{}`, ""))
	c := opts["challenge"].(string)
	if r := postJSON(e, "/api/auth/passkey/authenticate/verify", map[string]any{"credential": a.assert(c)}, ""); r.Status != 200 {
		t.Fatalf("first use: %d %s", r.Status, r.Body)
	}
	if r := postJSON(e, "/api/auth/passkey/authenticate/verify", map[string]any{"credential": a.assert(c)}, ""); errorCode(r) != "invalid_passkey" {
		t.Fatalf("reused challenge: %d %s", r.Status, r.Body)
	}
	opts = options(t, post(e, "/api/auth/passkey/authenticate/options", `{}`, ""))
	h.now = h.now.Add(passkeyChallengeTTL + time.Second)
	if r := postJSON(e, "/api/auth/passkey/authenticate/verify", map[string]any{"credential": a.assert(opts["challenge"].(string))}, ""); errorCode(r) != "invalid_passkey" {
		t.Fatalf("expired challenge: %d %s", r.Status, r.Body)
	}
	// A challenge the server never issued.
	if r := postJSON(e, "/api/auth/passkey/authenticate/verify", map[string]any{"credential": a.assert("made-up-challenge")}, ""); errorCode(r) != "invalid_passkey" {
		t.Fatalf("made-up challenge: %d", r.Status)
	}
}

func TestPasskeyRegistrationChallengeBelongsToItsUser(t *testing.T) {
	e, _ := passkeyEngine(t, nil)
	ada := signedUp(t, e, "ada@example.com")
	eve := signedUp(t, e, "eve@example.com")
	opts := options(t, post(e, "/api/auth/passkey/register/options", `{}`, ada))
	a := newAuthenticator(t, algES256)
	// Eve tries to finish Ada's ceremony with her own session.
	if r := postJSON(e, "/api/auth/passkey/register/verify", map[string]any{"credential": a.register(opts)}, eve); errorCode(r) != "invalid_passkey" {
		t.Fatalf("cross-user registration: %d %s", r.Status, r.Body)
	}
	if r := post(e, "/api/auth/passkey/register/options", `{}`, ""); r.Status != 401 || errorCode(r) != "unauthorized" {
		t.Fatalf("signed out: %d", r.Status)
	}
}

func TestPasskeyChecks(t *testing.T) {
	cases := map[string]struct {
		change func(a *softAuthenticator)
		cfg    func(*Config)
	}{
		"untrusted origin":        {func(a *softAuthenticator) { a.origin = "https://evil.example.com" }, nil},
		"plain http origin":       {func(a *softAuthenticator) { a.origin = "http://app.example.com" }, nil},
		"other rpId":              {func(a *softAuthenticator) { a.rpID = "evil.example.com" }, nil},
		"user not present":        {func(a *softAuthenticator) { a.flags = flagUV }, nil},
		"user not verified":       {func(a *softAuthenticator) { a.flags = flagUP }, nil},
		"backed up, not eligible": {func(a *softAuthenticator) { a.flags = flagUP | flagUV | flagBS }, nil},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			e, _ := passkeyEngine(t, c.cfg)
			cookie := signedUp(t, e, "ada@example.com")
			good := newAuthenticator(t, algES256)
			addPasskey(t, e, good, cookie)

			// The same fault at registration...
			bad := newAuthenticator(t, algES256)
			c.change(bad)
			if r := addPasskey(t, e, bad, cookie); errorCode(r) != "invalid_passkey" {
				t.Fatalf("registration accepted: %d %s", r.Status, r.Body)
			}
			// ...and at sign-in.
			c.change(good)
			if r := signInWithPasskey(t, e, good); errorCode(r) != "invalid_passkey" {
				t.Fatalf("sign-in accepted: %d %s", r.Status, r.Body)
			}
		})
	}
}

func TestPasskeyUserVerificationPreferred(t *testing.T) {
	e, _ := passkeyEngine(t, func(c *Config) { c.Passkey.UserVerification = "preferred" })
	cookie := signedUp(t, e, "ada@example.com")
	a := newAuthenticator(t, algES256)
	a.flags = flagUP
	if r := addPasskey(t, e, a, cookie); r.Status != 200 {
		t.Fatalf("register: %s", r.Body)
	}
	if r := signInWithPasskey(t, e, a); r.Status != 200 {
		t.Fatalf("sign-in: %s", r.Body)
	}
}

func TestPasskeyCounterCatchesClones(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	a := newAuthenticator(t, algES256)
	addPasskey(t, e, a, cookie)
	a.count = 10
	if r := signInWithPasskey(t, e, a); r.Status != 200 { // counter 11
		t.Fatal(r.Body)
	}
	a.count = 4 // a copy of the key, behind the real one
	if r := signInWithPasskey(t, e, a); errorCode(r) != "invalid_passkey" {
		t.Fatalf("clone accepted: %d", r.Status)
	}
	found := false
	for _, ev := range h.data["audit_event"] {
		found = found || ev["type"] == "passkey.counter_mismatch"
	}
	if !found {
		t.Fatal("counter mismatch not audited")
	}

	// Authenticators without a counter always send zero; that is allowed.
	b := newAuthenticator(t, algES256)
	addPasskey(t, e, b, cookie)
	for range 2 {
		b.count = 0
		ad := b.authData(false)
		opts := options(t, post(e, "/api/auth/passkey/authenticate/options", `{}`, ""))
		cred := b.signed(ad, b.clientData("webauthn.get", opts["challenge"].(string)))
		if r := postJSON(e, "/api/auth/passkey/authenticate/verify", map[string]any{"credential": cred}, ""); r.Status != 200 {
			t.Fatalf("zero counter: %s", r.Body)
		}
	}
}

func TestPasskeyForgeriesFail(t *testing.T) {
	e, _ := passkeyEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	a := newAuthenticator(t, algES256)
	addPasskey(t, e, a, cookie)
	challenge := func() string {
		return options(t, post(e, "/api/auth/passkey/authenticate/options", `{}`, ""))["challenge"].(string)
	}
	try := func(cred map[string]any) Response {
		return postJSON(e, "/api/auth/passkey/authenticate/verify", map[string]any{"credential": cred}, "")
	}

	// Signed by a different key.
	imposter := newAuthenticator(t, algES256)
	imposter.credID = a.credID
	imposter.user = a.user
	if r := try(imposter.assert(challenge())); errorCode(r) != "invalid_passkey" {
		t.Fatalf("other key: %d", r.Status)
	}
	// Signature over different client data.
	cred := a.assert(challenge())
	cred["response"].(map[string]any)["clientDataJSON"] = b64urlEncode(a.clientData("webauthn.get", challenge()))
	if r := try(cred); errorCode(r) != "invalid_passkey" {
		t.Fatalf("swapped client data: %d", r.Status)
	}
	// A registration response used to sign in.
	cd := a.clientData("webauthn.create", challenge())
	if r := try(a.signed(a.authData(false), cd)); errorCode(r) != "invalid_passkey" {
		t.Fatalf("wrong ceremony type: %d", r.Status)
	}
	// Someone else's user handle.
	cred = a.assert(challenge())
	cred["response"].(map[string]any)["userHandle"] = b64urlEncode([]byte("another-user"))
	if r := try(cred); errorCode(r) != "invalid_passkey" {
		t.Fatalf("user handle: %d", r.Status)
	}
	// A credential that was never registered.
	if r := try(newAuthenticator(t, algES256).assert(challenge())); errorCode(r) != "unknown_passkey" {
		t.Fatalf("unknown: %d %s", r.Status, r.Body)
	}
	// id and rawId disagree.
	cred = a.assert(challenge())
	cred["id"] = b64urlEncode([]byte("something else"))
	if r := try(cred); errorCode(r) != "invalid_passkey" {
		t.Fatalf("id mismatch: %d", r.Status)
	}
}

func TestPasskeyKeysAreChecked(t *testing.T) {
	small, _ := rsa.GenerateKey(rand.Reader, 1024)
	weak := cborEncode(cborMap{{1, 3}, {3, algRS256}, {-1, small.PublicKey.N.Bytes()}, {-2, []byte{1, 0, 1}}})
	if _, _, err := parseCOSEKey(weak); err == nil {
		t.Fatal("1024-bit RSA accepted")
	}
	offCurve := cborEncode(cborMap{{1, 2}, {3, algES256}, {-1, 1}, {-2, make([]byte, 32)}, {-3, make([]byte, 32)}})
	// The shape is fine, so parsing passes; the host refuses the point.
	e, _ := testEngine(t)
	if _, k, err := parseCOSEKey(offCurve); err != nil || e.checkPasskeyKey(context.Background(), k) == nil {
		t.Fatal("point off the curve accepted")
	}
	eddsa := cborEncode(cborMap{{1, 1}, {3, -8}, {-1, 6}, {-2, make([]byte, 32)}})
	if _, _, err := parseCOSEKey(eddsa); err == nil {
		t.Fatal("unsupported algorithm accepted")
	}
	a := newAuthenticator(t, algES256)
	if _, err := parseAuthenticatorData(append(a.authData(true), 0), true); err == nil {
		t.Fatal("trailing bytes accepted")
	}
}

func TestPasskeyRegistrationRules(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	ada := signedUp(t, e, "ada@example.com")
	eve := signedUp(t, e, "eve@example.com")
	a := newAuthenticator(t, algES256)
	addPasskey(t, e, a, ada)
	if r := addPasskey(t, e, a, eve); errorCode(r) != "passkey_exists" {
		t.Fatalf("same credential twice: %d %s", r.Status, r.Body)
	}
	opts := options(t, post(e, "/api/auth/passkey/register/options", `{}`, ada))
	if ex := opts["excludeCredentials"].([]any); len(ex) != 1 {
		t.Fatalf("excludeCredentials: %v", ex)
	}

	id := rowString(h.data["passkey"][0], "id")
	if r := postJSON(e, "/api/auth/passkey/delete", map[string]any{"id": id}, eve); r.Status != 404 {
		t.Fatalf("deleted someone else's passkey: %d", r.Status)
	}
	if r := postJSON(e, "/api/auth/passkey/rename", map[string]any{"id": id, "name": "Phone"}, ada); r.Status != 200 || !strings.Contains(r.Body, "Phone") {
		t.Fatalf("rename: %s", r.Body)
	}
	if r := postJSON(e, "/api/auth/passkey/delete", map[string]any{"id": id}, ada); r.Status != 200 {
		t.Fatalf("delete: %s", r.Body)
	}
	if r := signInWithPasskey(t, e, a); errorCode(r) != "unknown_passkey" {
		t.Fatalf("deleted passkey still signs in: %d", r.Status)
	}
}

func TestPasskeyLimit(t *testing.T) {
	e, h := passkeyEngine(t, nil)
	cookie := signedUp(t, e, "ada@example.com")
	userID := rowString(h.data["user"][0], "id")
	for i := range maxPasskeysPerUser {
		h.data["passkey"] = append(h.data["passkey"], hostapi.Row{"id": fmt.Sprint("p", i), "userId": userID, "credentialId": fmt.Sprint("c", i), "createdAt": float64(i)})
	}
	if r := post(e, "/api/auth/passkey/register/options", `{}`, cookie); errorCode(r) != "passkey_limit" {
		t.Fatalf("limit: %d", r.Status)
	}
}

func TestPasskeyConfig(t *testing.T) {
	bad := []PasskeyConfig{
		{Enabled: true, RPID: "other.com"},
		{Enabled: true, RPID: "ample.com"},
		{Enabled: true, UserVerification: "sometimes"},
	}
	for _, p := range bad {
		if _, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, Passkey: p}, newFakeHost()); err == nil {
			t.Errorf("accepted %+v", p)
		}
	}
	// A parent domain works, so passkeys span subdomains.
	e, _ := passkeyEngine(t, func(c *Config) { c.Passkey.RPID = "example.com" })
	cookie := signedUp(t, e, "ada@example.com")
	a := newAuthenticator(t, algES256)
	a.rpID = "example.com"
	if r := addPasskey(t, e, a, cookie); r.Status != 200 {
		t.Fatalf("parent rpId: %s", r.Body)
	}
	// Passkey routes do not exist unless turned on.
	plain, _ := testEngine(t)
	if r := post(plain, "/api/auth/passkey/authenticate/options", `{}`, ""); r.Status != 404 {
		t.Fatalf("passkeys off: %d", r.Status)
	}
}

func FuzzCBORNeverPanics(f *testing.F) {
	f.Add(cborEncode(cborMap{{1, 2}, {3, algES256}, {-1, 1}, {-2, make([]byte, 32)}}))
	f.Add([]byte{0x9b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff})
	f.Fuzz(func(t *testing.T, b []byte) {
		cborDecode(b)
		parseCOSEKey(b)
		parseAuthenticatorData(b, true)
	})
}
