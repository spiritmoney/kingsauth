package engine

import (
	"crypto/elliptic"
	"errors"
	"math/big"
)

// ECDSA P-256 signature checks for passkeys, on crypto/elliptic. The
// crypto/ecdsa package would add about 1 MB to the WebAssembly engine; this
// does the same checks for verification only (public data, nothing
// secret), and the tests compare it with crypto/ecdsa.

type p256Key struct{ x, y *big.Int }

var p256 = elliptic.P256()

func parseP256(x, y []byte) (*p256Key, error) {
	k := &p256Key{new(big.Int).SetBytes(x), new(big.Int).SetBytes(y)}
	p := p256.Params().P
	if k.x.Cmp(p) >= 0 || k.y.Cmp(p) >= 0 || !p256.IsOnCurve(k.x, k.y) {
		return nil, errors.New("point is not on P-256")
	}
	return k, nil
}

// verifyP256 checks an ASN.1 DER signature over a SHA-256 digest.
func verifyP256(k *p256Key, digest []byte, sig []byte) bool {
	r, s, ok := parseDERSignature(sig)
	if !ok || len(digest) != 32 {
		return false
	}
	n := p256.Params().N
	if r.Sign() <= 0 || s.Sign() <= 0 || r.Cmp(n) >= 0 || s.Cmp(n) >= 0 {
		return false
	}
	e := new(big.Int).SetBytes(digest) // 256 bits, the size of n: no truncation
	w := new(big.Int).ModInverse(s, n)
	if w == nil {
		return false
	}
	u1 := new(big.Int).Mul(e, w)
	u1.Mod(u1, n)
	u2 := new(big.Int).Mul(r, w)
	u2.Mod(u2, n)
	x1, y1 := p256.ScalarBaseMult(u1.FillBytes(make([]byte, 32)))
	x2, y2 := p256.ScalarMult(k.x, k.y, u2.FillBytes(make([]byte, 32)))
	x, y := p256.Add(x1, y1, x2, y2)
	if x.Sign() == 0 && y.Sign() == 0 { // the point at infinity
		return false
	}
	return x.Mod(x, n).Cmp(r) == 0
}

// parseDERSignature reads SEQUENCE { INTEGER r, INTEGER s } in strict DER:
// short lengths, minimal positive integers, nothing left over.
func parseDERSignature(b []byte) (r, s *big.Int, ok bool) {
	if len(b) < 8 || b[0] != 0x30 || int(b[1]) != len(b)-2 || b[1] >= 0x80 {
		return nil, nil, false
	}
	rest := b[2:]
	readInt := func() *big.Int {
		if len(rest) < 3 || rest[0] != 0x02 || rest[1] >= 0x80 {
			return nil
		}
		l := int(rest[1])
		if l == 0 || l > 33 || len(rest) < 2+l {
			return nil
		}
		v := rest[2 : 2+l]
		if v[0]&0x80 != 0 || (l > 1 && v[0] == 0 && v[1]&0x80 == 0) {
			return nil // negative, or not minimal
		}
		rest = rest[2+l:]
		return new(big.Int).SetBytes(v)
	}
	if r = readInt(); r == nil {
		return nil, nil, false
	}
	if s = readInt(); s == nil || len(rest) != 0 {
		return nil, nil, false
	}
	return r, s, true
}

// RSA PKCS #1 v1.5 signature checks with SHA-256 (RS256), on math/big, for
// the same reason: crypto/rsa adds size and only verification is needed.

type rsaKey struct {
	n *big.Int
	e int
}

// The DER prefix of DigestInfo for SHA-256 (RFC 8017, section 9.2).
var sha256DigestInfo = []byte{0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20}

func verifyRS256(k *rsaKey, digest, sig []byte) bool {
	size := (k.n.BitLen() + 7) / 8
	if len(digest) != 32 || len(sig) != size {
		return false
	}
	s := new(big.Int).SetBytes(sig)
	if s.Cmp(k.n) >= 0 {
		return false
	}
	em := new(big.Int).Exp(s, big.NewInt(int64(k.e)), k.n).FillBytes(make([]byte, size))
	// EM = 0x00 0x01 FF..FF 0x00 DigestInfo digest, compared whole.
	want := make([]byte, size)
	want[1] = 1
	t := append(append([]byte{}, sha256DigestInfo...), digest...)
	pad := size - len(t) - 3
	if pad < 8 {
		return false
	}
	for i := 2; i < 2+pad; i++ {
		want[i] = 0xff
	}
	copy(want[3+pad:], t)
	return string(em) == string(want)
}
