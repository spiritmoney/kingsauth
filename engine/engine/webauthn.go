package engine

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/url"
	"strings"
)

// WebAuthn (passkey) verification, done entirely in the engine with the
// standard library: client data, authenticator data, COSE public keys and
// signatures. See https://www.w3.org/TR/webauthn-3/ sections 7.1 and 7.2.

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

// parseCOSEKey reads an ES256 or RS256 public key.
func parseCOSEKey(b []byte) (int64, crypto.PublicKey, error) {
	v, used, err := cborDecode(b)
	m, ok := v.(map[any]any)
	if err != nil || !ok || used != len(b) {
		return 0, nil, fmt.Errorf("%w: public key is not a COSE map", errPasskey)
	}
	kty, _ := m[int64(1)].(int64)
	alg, _ := m[int64(3)].(int64)
	switch {
	case kty == 2 && alg == algES256:
		crv, _ := m[int64(-1)].(int64)
		x, _ := m[int64(-2)].([]byte)
		y, _ := m[int64(-3)].([]byte)
		if crv != 1 || len(x) != 32 || len(y) != 32 {
			return 0, nil, fmt.Errorf("%w: bad P-256 key", errPasskey)
		}
		point := append(append([]byte{4}, x...), y...)
		pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), point)
		if err != nil {
			return 0, nil, fmt.Errorf("%w: point is not on P-256", errPasskey)
		}
		return alg, pub, nil
	case kty == 3 && alg == algRS256:
		n, _ := m[int64(-1)].([]byte)
		eb, _ := m[int64(-2)].([]byte)
		if len(n) < 256 || len(n) > 512 || len(eb) == 0 || len(eb) > 4 {
			return 0, nil, fmt.Errorf("%w: RSA keys must be 2048 to 4096 bits", errPasskey)
		}
		exp := int(new(big.Int).SetBytes(eb).Int64())
		if exp < 3 || exp%2 == 0 {
			return 0, nil, fmt.Errorf("%w: bad RSA exponent", errPasskey)
		}
		pub := &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: exp}
		if pub.N.BitLen() < 2048 {
			return 0, nil, fmt.Errorf("%w: RSA keys must be at least 2048 bits", errPasskey)
		}
		return alg, pub, nil
	}
	return 0, nil, fmt.Errorf("%w: unsupported key (kty %d, alg %d); ES256 and RS256 are supported", errPasskey, kty, alg)
}

// verifyAssertion checks sig over authenticatorData || SHA-256(clientDataJSON).
func verifyAssertion(alg int64, pub crypto.PublicKey, authData, clientDataJSON, sig []byte) error {
	cdHash := sha256.Sum256(clientDataJSON)
	digest := sha256.Sum256(append(append([]byte(nil), authData...), cdHash[:]...))
	switch alg {
	case algES256:
		k, ok := pub.(*ecdsa.PublicKey)
		if ok && ecdsa.VerifyASN1(k, digest[:], sig) {
			return nil
		}
	case algRS256:
		k, ok := pub.(*rsa.PublicKey)
		if ok && rsa.VerifyPKCS1v15(k, crypto.SHA256, digest[:], sig) == nil {
			return nil
		}
	}
	return fmt.Errorf("%w: bad signature", errPasskey)
}
