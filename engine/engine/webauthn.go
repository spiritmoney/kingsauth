package engine

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// WebAuthn (passkey) verification: client data, authenticator data and COSE
// public keys are read here; signatures are checked by the host's native
// crypto (hostapi.Signatures). See https://www.w3.org/TR/webauthn-3/ sections 7.1 and 7.2.

const (
	algES256 = -7   // ECDSA with P-256 and SHA-256
	algRS256 = -257 // RSASSA-PKCS1-v1_5 with SHA-256

	flagUP = 0x01 // user present
	flagUV = 0x04 // user verified (PIN, fingerprint, face)
	flagBE = 0x08 // backup eligible (a synced passkey)
	flagBS = 0x10 // backed up
	flagAT = 0x40 // attested credential data included
	flagED = 0x80 // extension data included

	maxCredentialID = 1023
)

var errPasskey = errors.New("passkey could not be verified")

// b64url decodes base64url with or without padding, as browsers send it.
func b64url(s string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(s, "="))
}

func b64urlEncode(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

type clientData struct {
	Type        string `json:"type"`
	Challenge   string `json:"challenge"`
	Origin      string `json:"origin"`
	CrossOrigin bool   `json:"crossOrigin"`
}

// parseClientData checks the parts of clientDataJSON that do not need the
// database: the ceremony type, the origin and that it is not cross-origin.
// The caller looks up the challenge.
func (e *Engine) parseClientData(raw []byte, wantType string) (clientData, error) {
	var cd clientData
	if json.Unmarshal(raw, &cd) != nil {
		return cd, fmt.Errorf("%w: clientDataJSON is not JSON", errPasskey)
	}
	if cd.Type != wantType {
		return cd, fmt.Errorf("%w: type %q, want %q", errPasskey, cd.Type, wantType)
	}
	if cd.CrossOrigin {
		return cd, fmt.Errorf("%w: cross-origin request", errPasskey)
	}
	if !e.passkeyOriginAllowed(cd.Origin) {
		return cd, fmt.Errorf("%w: origin %q is not trusted for rpId %q", errPasskey, cd.Origin, e.cfg.Passkey.RPID)
	}
	if cd.Challenge == "" || len(cd.Challenge) > 128 {
		return cd, fmt.Errorf("%w: no challenge", errPasskey)
	}
	return cd, nil
}

// passkeyOriginAllowed: the origin must be the app's own or a trusted one,
// and its host must sit within the rpId.
func (e *Engine) passkeyOriginAllowed(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	if origin != e.base.Scheme+"://"+e.base.Host && !e.originAllowed(origin) {
		return false
	}
	host := u.Hostname()
	if u.Scheme != "https" && !(u.Scheme == "http" && (host == "localhost" || host == "127.0.0.1")) {
		return false
	}
	rp := e.cfg.Passkey.RPID
	return host == rp || strings.HasSuffix(host, "."+rp)
}

type authenticatorData struct {
	raw          []byte
	rpIDHash     []byte
	flags        byte
	signCount    uint32
	aaguid       []byte
	credentialID []byte
	publicKey    []byte // COSE key, as sent
}

func parseAuthenticatorData(b []byte, wantCredential bool) (authenticatorData, error) {
	var a authenticatorData
	if len(b) < 37 {
		return a, fmt.Errorf("%w: authenticator data too short", errPasskey)
	}
	a.raw = b
	a.rpIDHash = b[:32]
	a.flags = b[32]
	a.signCount = binary.BigEndian.Uint32(b[33:37])
	rest := b[37:]
	if a.flags&flagAT != 0 {
		if len(rest) < 18 {
			return a, fmt.Errorf("%w: attested credential data too short", errPasskey)
		}
		a.aaguid = rest[:16]
		n := int(binary.BigEndian.Uint16(rest[16:18]))
		rest = rest[18:]
		if n == 0 || n > maxCredentialID || n > len(rest) {
			return a, fmt.Errorf("%w: bad credential id length", errPasskey)
		}
		a.credentialID = rest[:n]
		rest = rest[n:]
		_, used, err := cborDecode(rest)
		if err != nil {
			return a, fmt.Errorf("%w: public key is not valid CBOR", errPasskey)
		}
		a.publicKey = rest[:used]
		rest = rest[used:]
	} else if wantCredential {
		return a, fmt.Errorf("%w: no credential in registration", errPasskey)
	}
	if a.flags&flagED != 0 {
		_, used, err := cborDecode(rest)
		if err != nil {
			return a, fmt.Errorf("%w: extensions are not valid CBOR", errPasskey)
		}
		rest = rest[used:]
	}
	if len(rest) != 0 {
		return a, fmt.Errorf("%w: trailing bytes in authenticator data", errPasskey)
	}
	return a, nil
}

// checkFlags verifies the rpId hash and the presence and verification
// flags. Backup state may only be set when the passkey is backup eligible.
func (e *Engine) checkAuthenticatorData(a authenticatorData) error {
	want := sha256.Sum256([]byte(e.cfg.Passkey.RPID))
	if !hashEqual(string(a.rpIDHash), string(want[:])) {
		return fmt.Errorf("%w: rpId hash does not match %q", errPasskey, e.cfg.Passkey.RPID)
	}
	if a.flags&flagUP == 0 {
		return fmt.Errorf("%w: user not present", errPasskey)
	}
	if e.cfg.Passkey.UserVerification == "required" && a.flags&flagUV == 0 {
		return fmt.Errorf("%w: user not verified", errPasskey)
	}
	if a.flags&flagBS != 0 && a.flags&flagBE == 0 {
		return fmt.Errorf("%w: backed up but not backup eligible", errPasskey)
	}
	return nil
}

// coseKey is a passkey's public key in the form the host's verifier reads:
// an uncompressed P-256 point for ES256, PKCS #1 DER for RS256.
type coseKey struct {
	alg  string // hostapi.AlgES256 or hostapi.AlgRS256
	data []byte
}

// parseCOSEKey reads an ES256 or RS256 public key. It checks the shape and
// sizes; whether a P-256 point is on the curve is checked by the host, when
// the key is registered (checkPasskeyKey).
func parseCOSEKey(b []byte) (int64, coseKey, error) {
	v, used, err := cborDecode(b)
	m, ok := v.(map[any]any)
	if err != nil || !ok || used != len(b) {
		return 0, coseKey{}, fmt.Errorf("%w: public key is not a COSE map", errPasskey)
	}
	kty, _ := m[int64(1)].(int64)
	alg, _ := m[int64(3)].(int64)
	switch {
	case kty == 2 && alg == algES256:
		crv, _ := m[int64(-1)].(int64)
		x, _ := m[int64(-2)].([]byte)
		y, _ := m[int64(-3)].([]byte)
		if crv != 1 || len(x) != 32 || len(y) != 32 {
			return 0, coseKey{}, fmt.Errorf("%w: bad P-256 key", errPasskey)
		}
		point := append(append([]byte{4}, x...), y...)
		return alg, coseKey{hostapi.AlgES256, point}, nil
	case kty == 3 && alg == algRS256:
		n, _ := m[int64(-1)].([]byte)
		eb, _ := m[int64(-2)].([]byte)
		n = trimZeros(n)
		eb = trimZeros(eb)
		if len(n) < 256 || len(n) > 512 || len(eb) == 0 || len(eb) > 4 {
			return 0, coseKey{}, fmt.Errorf("%w: RSA keys must be 2048 to 4096 bits", errPasskey)
		}
		if eb[len(eb)-1]&1 == 0 || (len(eb) == 1 && eb[0] < 3) {
			return 0, coseKey{}, fmt.Errorf("%w: bad RSA exponent", errPasskey)
		}
		if n[len(n)-1]&1 == 0 {
			return 0, coseKey{}, fmt.Errorf("%w: bad RSA modulus", errPasskey)
		}
		return alg, coseKey{hostapi.AlgRS256, derSequence(derUint(n), derUint(eb))}, nil
	}
	return 0, coseKey{}, fmt.Errorf("%w: unsupported key (kty %d, alg %d); ES256 and RS256 are supported", errPasskey, kty, alg)
}

func trimZeros(b []byte) []byte {
	for len(b) > 0 && b[0] == 0 {
		b = b[1:]
	}
	return b
}

// derUint encodes a big-endian unsigned number as a DER INTEGER.
func derUint(b []byte) []byte {
	if len(b) == 0 || b[0]&0x80 != 0 {
		b = append([]byte{0}, b...)
	}
	return append(derHeader(0x02, len(b)), b...)
}

func derSequence(parts ...[]byte) []byte {
	var body []byte
	for _, p := range parts {
		body = append(body, p...)
	}
	return append(derHeader(0x30, len(body)), body...)
}

func derHeader(tag byte, n int) []byte {
	switch {
	case n < 0x80:
		return []byte{tag, byte(n)}
	case n < 0x100:
		return []byte{tag, 0x81, byte(n)}
	default:
		return []byte{tag, 0x82, byte(n >> 8), byte(n)}
	}
}

// checkPasskeyKey asks the host whether it can read the key at all (a P-256
// point off the curve, for example, it cannot), so a broken key is refused
// at registration rather than at every sign-in.
func (e *Engine) checkPasskeyKey(ctx context.Context, k coseKey) error {
	if _, err := e.host.Signatures().Verify(ctx, k.alg, k.data, []byte("kingsauth key check"), nil); err != nil {
		return fmt.Errorf("%w: the public key could not be read", errPasskey)
	}
	return nil
}

// verifyAssertion checks sig over authenticatorData || SHA-256(clientDataJSON),
// with the host's native crypto.
func (e *Engine) verifyAssertion(ctx context.Context, k coseKey, authData, clientDataJSON, sig []byte) error {
	cdHash := sha256.Sum256(clientDataJSON)
	data := append(append([]byte(nil), authData...), cdHash[:]...)
	ok, err := e.host.Signatures().Verify(ctx, k.alg, k.data, data, sig)
	if err != nil || !ok {
		return fmt.Errorf("%w: bad signature", errPasskey)
	}
	return nil
}
