package evm

import (
	"errors"
	"math/big"
)

// secp256k1 public-key arithmetic, used only for public operations: turning a
// public key into an address and recovering the signer of a signature. These
// never touch secret values, so plain big-integer math is safe here.

var (
	curveP, _  = new(big.Int).SetString("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F", 16)
	curveN, _  = new(big.Int).SetString("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141", 16)
	curveGx, _ = new(big.Int).SetString("79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798", 16)
	curveGy, _ = new(big.Int).SetString("483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8", 16)
	halfN      = new(big.Int).Rsh(curveN, 1)
)

type point struct{ x, y *big.Int } // nil x means the point at infinity

func (p point) inf() bool { return p.x == nil }

func mod(a *big.Int) *big.Int { return a.Mod(a, curveP) }

func add(p, q point) point {
	if p.inf() {
		return q
	}
	if q.inf() {
		return p
	}
	var l *big.Int
	if p.x.Cmp(q.x) == 0 {
		if new(big.Int).Add(p.y, q.y).Mod(new(big.Int).Add(p.y, q.y), curveP).Sign() == 0 {
			return point{}
		}
		num := new(big.Int).Mul(big.NewInt(3), new(big.Int).Mul(p.x, p.x))
		den := new(big.Int).ModInverse(new(big.Int).Lsh(p.y, 1), curveP)
		l = mod(num.Mul(num, den))
	} else {
		num := new(big.Int).Sub(q.y, p.y)
		den := new(big.Int).ModInverse(mod(new(big.Int).Sub(q.x, p.x)), curveP)
		l = mod(num.Mul(num, den))
	}
	x := mod(new(big.Int).Sub(new(big.Int).Sub(new(big.Int).Mul(l, l), p.x), q.x))
	y := mod(new(big.Int).Sub(new(big.Int).Mul(l, new(big.Int).Sub(p.x, x)), p.y))
	return point{x, y}
}

func mul(p point, k *big.Int) point {
	r := point{}
	for i := k.BitLen() - 1; i >= 0; i-- {
		r = add(r, r)
		if k.Bit(i) == 1 {
			r = add(r, p)
		}
	}
	return r
}

var generator = point{curveGx, curveGy}

// ParsePublicKey reads a 33-byte compressed or 65-byte uncompressed key.
func ParsePublicKey(b []byte) (x, y *big.Int, err error) {
	switch {
	case len(b) == 65 && b[0] == 4:
		x, y = new(big.Int).SetBytes(b[1:33]), new(big.Int).SetBytes(b[33:])
	case len(b) == 33 && (b[0] == 2 || b[0] == 3):
		x = new(big.Int).SetBytes(b[1:])
		y = liftX(x, b[0] == 3)
		if y == nil {
			return nil, nil, errors.New("evm: public key is not on the curve")
		}
	default:
		return nil, nil, errors.New("evm: public key must be 33 or 65 bytes")
	}
	if !onCurve(x, y) {
		return nil, nil, errors.New("evm: public key is not on the curve")
	}
	return x, y, nil
}

func onCurve(x, y *big.Int) bool {
	lhs := mod(new(big.Int).Mul(y, y))
	rhs := mod(new(big.Int).Add(new(big.Int).Exp(x, big.NewInt(3), curveP), big.NewInt(7)))
	return x.Cmp(curveP) < 0 && y.Cmp(curveP) < 0 && lhs.Cmp(rhs) == 0
}

func liftX(x *big.Int, odd bool) *big.Int {
	if x.Cmp(curveP) >= 0 {
		return nil
	}
	ySq := mod(new(big.Int).Add(new(big.Int).Exp(x, big.NewInt(3), curveP), big.NewInt(7)))
	y := new(big.Int).ModSqrt(ySq, curveP)
	if y == nil {
		return nil
	}
	if (y.Bit(0) == 1) != odd {
		y.Sub(curveP, y)
	}
	return y
}

// Address is the last 20 bytes of the Keccak-256 hash of the public key.
func Address(x, y *big.Int) [20]byte {
	var buf [64]byte
	x.FillBytes(buf[:32])
	y.FillBytes(buf[32:])
	h := Keccak256(buf[:])
	var a [20]byte
	copy(a[:], h[12:])
	return a
}

// Recover returns the address that produced signature (r, s, yParity) over
// digest. It rejects high-s signatures, which EVM chains do not accept.
func Recover(digest [32]byte, r, s *big.Int, yParity byte) ([20]byte, error) {
	if r.Sign() <= 0 || r.Cmp(curveN) >= 0 || s.Sign() <= 0 || s.Cmp(halfN) > 0 || yParity > 1 {
		return [20]byte{}, errors.New("evm: signature values out of range")
	}
	ry := liftX(r, yParity == 1)
	if ry == nil {
		return [20]byte{}, errors.New("evm: invalid signature")
	}
	e := new(big.Int).SetBytes(digest[:])
	rInv := new(big.Int).ModInverse(r, curveN)
	u1 := new(big.Int).Mod(new(big.Int).Mul(new(big.Int).Neg(e), rInv), curveN)
	u2 := new(big.Int).Mod(new(big.Int).Mul(s, rInv), curveN)
	q := add(mul(generator, u1), mul(point{r, ry}, u2))
	if q.inf() {
		return [20]byte{}, errors.New("evm: invalid signature")
	}
	return Address(q.x, q.y), nil
}

// NormalizeS turns a valid high-s signature into its low-s twin and flips
// the parity bit to match, as EIP-2 requires.
func NormalizeS(s *big.Int, yParity byte) (*big.Int, byte) {
	if s.Cmp(halfN) > 0 {
		return new(big.Int).Sub(curveN, s), yParity ^ 1
	}
	return s, yParity
}
