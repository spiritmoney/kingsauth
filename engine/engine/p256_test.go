package engine

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"fmt"
	"math/big"
	"testing"
)

// The engine's own P-256 and RS256 checks must agree with the standard
// library on good signatures, tampered ones and malformed ones.

func TestP256AgreesWithCryptoECDSA(t *testing.T) {
	for i := 0; i < 200; i++ {
		priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		msg := sha256.Sum256([]byte(fmt.Sprint("message ", i)))
		sig, _ := ecdsa.SignASN1(rand.Reader, priv, msg[:])
		pub, err := parseP256(priv.X.FillBytes(make([]byte, 32)), priv.Y.FillBytes(make([]byte, 32)))
		if err != nil {
			t.Fatal(err)
		}
		cases := [][]byte{sig}
		bad := append([]byte(nil), sig...)
		bad[len(bad)-1] ^= 1
		cases = append(cases, bad, sig[:len(sig)-1], append(append([]byte(nil), sig...), 0))
		for j, c := range cases {
			want := ecdsa.VerifyASN1(&priv.PublicKey, msg[:], c)
			if got := verifyP256(pub, msg[:], c); got != want {
				t.Fatalf("key %d case %d: got %v, crypto/ecdsa says %v", i, j, got, want)
			}
		}
		other := sha256.Sum256([]byte("another message"))
		if verifyP256(pub, other[:], sig) {
			t.Fatal("signature verified for another message")
		}
	}
}

func TestP256RejectsEdgeCases(t *testing.T) {
	priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	pub, _ := parseP256(priv.X.FillBytes(make([]byte, 32)), priv.Y.FillBytes(make([]byte, 32)))
	msg := sha256.Sum256([]byte("x"))
	n := elliptic.P256().Params().N
	der := func(r, s *big.Int) []byte {
		enc := func(v *big.Int) []byte {
			b := v.Bytes()
			if len(b) == 0 || b[0]&0x80 != 0 {
				b = append([]byte{0}, b...)
			}
			return append([]byte{2, byte(len(b))}, b...)
		}
		body := append(enc(r), enc(s)...)
		return append([]byte{0x30, byte(len(body))}, body...)
	}
	for name, sig := range map[string][]byte{
		"r = 0":           der(big.NewInt(0), big.NewInt(1)),
		"s = 0":           der(big.NewInt(1), big.NewInt(0)),
		"r = n":           der(n, big.NewInt(1)),
		"s = n":           der(big.NewInt(1), n),
		"empty":           nil,
		"long length":     {0x30, 0x81, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01},
		"padded integer":  {0x30, 0x08, 0x02, 0x02, 0x00, 0x01, 0x02, 0x02, 0x00, 0x01},
		"negative":        {0x30, 0x06, 0x02, 0x01, 0x81, 0x02, 0x01, 0x01},
		"trailing inside": {0x30, 0x07, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x00},
	} {
		if verifyP256(pub, msg[:], sig) {
			t.Errorf("%s accepted", name)
		}
	}
	if _, err := parseP256(make([]byte, 32), make([]byte, 32)); err == nil {
		t.Error("the zero point was accepted")
	}
	y := new(big.Int).Add(priv.Y, big.NewInt(1))
	if _, err := parseP256(priv.X.FillBytes(make([]byte, 32)), y.FillBytes(make([]byte, 32))); err == nil {
		t.Error("a point off the curve was accepted")
	}
}

func TestRS256AgreesWithCryptoRSA(t *testing.T) {
	for _, bits := range []int{2048, 3072} {
		priv, _ := rsa.GenerateKey(rand.Reader, bits)
		pub := &rsaKey{n: priv.N, e: priv.E}
		for i := 0; i < 20; i++ {
			msg := sha256.Sum256([]byte(fmt.Sprint("message ", i)))
			sig, _ := rsa.SignPKCS1v15(rand.Reader, priv, crypto.SHA256, msg[:])
			bad := append([]byte(nil), sig...)
			bad[10] ^= 1
			for j, c := range [][]byte{sig, bad, sig[1:], append([]byte{0}, sig...)} {
				want := rsa.VerifyPKCS1v15(&priv.PublicKey, crypto.SHA256, msg[:], c) == nil
				if got := verifyRS256(pub, msg[:], c); got != want {
					t.Fatalf("%d bits, case %d: got %v, crypto/rsa says %v", bits, j, got, want)
				}
			}
		}
		// A SHA-1 signature over the same bytes is not accepted as SHA-256.
		msg := sha256.Sum256([]byte("x"))
		sig1, _ := rsa.SignPKCS1v15(rand.Reader, priv, crypto.SHA1, msg[:20])
		if verifyRS256(pub, msg[:], sig1) {
			t.Fatal("a SHA-1 signature was accepted")
		}
	}
}

func TestNormalizeEmail(t *testing.T) {
	good := map[string]string{
		"Ada@Example.com":        "ada@example.com",
		"  ada@example.com ":     "ada@example.com",
		"a.b+tag@sub.example.co": "a.b+tag@sub.example.co",
		"o'neil@example.ie":      "o'neil@example.ie",
		"ada@localhost":          "ada@localhost",
		"chukwuemeka@ẹ.ng":       "chukwuemeka@ẹ.ng",
	}
	for in, want := range good {
		if got, ok := normalizeEmail(in); !ok || got != want {
			t.Errorf("%q: %q %v", in, got, ok)
		}
	}
	for _, bad := range []string{
		"", "ada", "@example.com", "ada@", "ada@@example.com", "a da@example.com", ".ada@example.com", "ada.@example.com",
		"a..da@example.com", "ada@-example.com", "ada@example-.com", "ada@example..com", "ada@.example.com", "ada@example.com.",
		"Ada <ada@example.com>", `"ada"@example.com`, "ada@[127.0.0.1]", "ada@exa_mple.com", "ada@exa\nmple.com",
		string(make([]byte, 65)) + "@example.com",
	} {
		if got, ok := normalizeEmail(bad); ok {
			t.Errorf("%q accepted as %q", bad, got)
		}
	}
}

func TestClientIPGroups(t *testing.T) {
	for in, want := range map[string]string{
		"203.0.113.7":            "203.0.113.7",
		"::ffff:203.0.113.7":     "203.0.113.7",
		"2001:db8:1:2:3:4:5:6":   "2001:db8:1:2::/64",
		"fe80::1%eth0":           "fe80::/64",
		"not an address":         "",
		"":                       "",
		" 2001:db8:1:2:ffff::1 ": "2001:db8:1:2::/64",
	} {
		if got := clientIP(Request{IP: in}); got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
}
