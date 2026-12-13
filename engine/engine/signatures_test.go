package engine

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"math/big"
	"os"
	"testing"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// Signatures are checked by the host (hostapi.Signatures). testSignatures is
// the Go test host's verifier, on the standard library. The vectors in
// testdata/signatures.json are run against it here and against the
// TypeScript host's node:crypto verifier in packages/kingsauth/test, so both
// hosts agree with crypto/ecdsa and crypto/rsa on good, tampered and
// malformed signatures and keys.

type testSignatures struct{}

func (testSignatures) Verify(_ context.Context, alg string, pub, data, sig []byte) (bool, error) {
	digest := sha256.Sum256(data)
	switch alg {
	case hostapi.AlgES256:
		k, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), pub)
		if err != nil {
			return false, err
		}
		return ecdsa.VerifyASN1(k, digest[:], sig), nil
	case hostapi.AlgRS256:
		k, err := x509.ParsePKCS1PublicKey(pub)
		if err != nil {
			return false, err
		}
		return rsa.VerifyPKCS1v15(k, crypto.SHA256, digest[:], sig) == nil, nil
	}
	return false, errors.New("unknown algorithm " + alg)
}

// SignES256 and PublicKeyES256 are hostapi.Signer for the test host: a key
// per label, made from the label.
func testKey(label string) *ecdsa.PrivateKey {
	d := sha256.Sum256([]byte("test signing key " + label))
	k, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), d[:])
	if err != nil {
		panic(err)
	}
	return k
}

func (testSignatures) SignES256(_ context.Context, label string, data []byte) ([]byte, error) {
	d := sha256.Sum256(data)
	r, s, err := ecdsa.Sign(rand.Reader, testKey(label), d[:])
	if err != nil {
		return nil, err
	}
	out := make([]byte, 64)
	r.FillBytes(out[:32])
	s.FillBytes(out[32:])
	return out, nil
}

func (testSignatures) PublicKeyES256(_ context.Context, label string) ([]byte, error) {
	k := testKey(label)
	return k.PublicKey.Bytes()
}

// sigVector is one case. Valid is what crypto/ecdsa or crypto/rsa says;
// KeyError means the host must refuse the key itself.
type sigVector struct {
	Name     string `json:"name"`
	Alg      string `json:"alg"`
	Key      string `json:"key"`
	Data     string `json:"data"`
	Sig      string `json:"sig"`
	Valid    bool   `json:"valid"`
	KeyError bool   `json:"keyError,omitempty"`
}

var updateVectors = flag.Bool("update-vectors", false, "rewrite testdata/signatures.json")

const vectorsFile = "testdata/signatures.json"

func makeVectors(t *testing.T) []sigVector {
	var out []sigVector
	add := func(name, alg string, key, data, sig []byte, valid bool) {
		out = append(out, sigVector{name, alg, hex.EncodeToString(key), hex.EncodeToString(data), hex.EncodeToString(sig), valid, false})
	}
	for i := 0; i < 8; i++ {
		priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		pub, _ := priv.PublicKey.Bytes()
		data := []byte(fmt.Sprint("message ", i))
		digest := sha256.Sum256(data)
		sig, _ := ecdsa.SignASN1(rand.Reader, priv, digest[:])
		bad := append([]byte(nil), sig...)
		bad[len(bad)-1] ^= 1
		check := func(s []byte) bool { return ecdsa.VerifyASN1(&priv.PublicKey, digest[:], s) }
		for name, s := range map[string][]byte{
			"good": sig, "tampered": bad, "truncated": sig[:len(sig)-1],
			"trailing byte": append(append([]byte(nil), sig...), 0),
		} {
			add(fmt.Sprintf("ES256 %d %s", i, name), hostapi.AlgES256, pub, data, s, check(s))
		}
		add(fmt.Sprintf("ES256 %d other message", i), hostapi.AlgES256, pub, []byte("another message"), sig, false)
	}
	priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	pub, _ := priv.PublicKey.Bytes()
	n := elliptic.P256().Params().N
	der := func(r, s *big.Int) []byte { return derSequence(derUint(r.Bytes()), derUint(s.Bytes())) }
	for name, sig := range map[string][]byte{
		"r = 0":           der(big.NewInt(0), big.NewInt(1)),
		"s = 0":           der(big.NewInt(1), big.NewInt(0)),
		"r = n":           der(n, big.NewInt(1)),
		"s = n":           der(big.NewInt(1), n),
		"empty":           {},
		"long length":     {0x30, 0x81, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01},
		"padded integer":  {0x30, 0x08, 0x02, 0x02, 0x00, 0x01, 0x02, 0x02, 0x00, 0x01},
		"negative":        {0x30, 0x06, 0x02, 0x01, 0x81, 0x02, 0x01, 0x01},
		"trailing inside": {0x30, 0x07, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x00},
	} {
		add("ES256 edge "+name, hostapi.AlgES256, pub, []byte("x"), sig, false)
	}
	// High-S: the same signature with s replaced by n - s is valid ECDSA
	// (WebAuthn does not require low S), and both verifiers must agree.
	{
		data := []byte("high s")
		digest := sha256.Sum256(data)
		r, s, _ := ecdsa.Sign(rand.Reader, priv, digest[:])
		hs := new(big.Int).Sub(n, s)
		add("ES256 edge high S", hostapi.AlgES256, pub, data, der(r, hs), ecdsa.Verify(&priv.PublicKey, digest[:], r, hs))
	}
	y := new(big.Int).Add(priv.Y, big.NewInt(1))
	offCurve := append(append([]byte{4}, priv.X.FillBytes(make([]byte, 32))...), y.FillBytes(make([]byte, 32))...)
	zero := append([]byte{4}, make([]byte, 64)...)
	out = append(out,
		sigVector{"ES256 key off the curve", hostapi.AlgES256, hex.EncodeToString(offCurve), "78", "", false, true},
		sigVector{"ES256 key is the zero point", hostapi.AlgES256, hex.EncodeToString(zero), "78", "", false, true},
	)
	for _, bits := range []int{2048, 3072} {
		priv, _ := rsa.GenerateKey(rand.Reader, bits)
		pub := x509.MarshalPKCS1PublicKey(&priv.PublicKey)
		for i := 0; i < 4; i++ {
			data := []byte(fmt.Sprint("message ", i))
			digest := sha256.Sum256(data)
			sig, _ := rsa.SignPKCS1v15(rand.Reader, priv, crypto.SHA256, digest[:])
			bad := append([]byte(nil), sig...)
			bad[10] ^= 1
			for name, s := range map[string][]byte{"good": sig, "tampered": bad, "short": sig[1:], "zero padded": append([]byte{0}, sig...)} {
				valid := rsa.VerifyPKCS1v15(&priv.PublicKey, crypto.SHA256, digest[:], s) == nil
				add(fmt.Sprintf("RS256 %d-%d %s", bits, i, name), hostapi.AlgRS256, pub, data, s, valid)
			}
		}
		// A SHA-1 signature over the same bytes is not accepted as SHA-256.
		data := []byte("x")
		d1 := sha256.Sum256(data)
		sig1, _ := rsa.SignPKCS1v15(rand.Reader, priv, crypto.SHA1, d1[:20])
		add(fmt.Sprintf("RS256 %d SHA-1", bits), hostapi.AlgRS256, pub, data, sig1, false)
	}
	return out
}

func loadVectors(t *testing.T) []sigVector {
	if *updateVectors {
		v := makeVectors(t)
		b, _ := json.MarshalIndent(v, "", "  ")
		if err := os.WriteFile(vectorsFile, append(b, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	b, err := os.ReadFile(vectorsFile)
	if err != nil {
		t.Fatalf("%v (run go test -run Signature -update-vectors)", err)
	}
	var v []sigVector
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestSignatureVectorsAgainstTestHost(t *testing.T) {
	vectors := loadVectors(t)
	if len(vectors) < 60 {
		t.Fatalf("only %d vectors", len(vectors))
	}
	for _, v := range vectors {
		key, _ := hex.DecodeString(v.Key)
		data, _ := hex.DecodeString(v.Data)
		sig, _ := hex.DecodeString(v.Sig)
		ok, err := testSignatures{}.Verify(context.Background(), v.Alg, key, data, sig)
		if v.KeyError {
			if err == nil {
				t.Errorf("%s: key accepted", v.Name)
			}
			continue
		}
		if err != nil || ok != v.Valid {
			t.Errorf("%s: got %v %v, want %v", v.Name, ok, err, v.Valid)
		}
	}
}

// The keys the engine builds from COSE keys are the ones the host reads.
func TestCOSEKeysReachTheHostIntact(t *testing.T) {
	ec, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	rk, _ := rsa.GenerateKey(rand.Reader, 2048)
	data := []byte("signed")
	digest := sha256.Sum256(data)
	esig, _ := ecdsa.SignASN1(rand.Reader, ec, digest[:])
	rsig, _ := rsa.SignPKCS1v15(rand.Reader, rk, crypto.SHA256, digest[:])
	for _, c := range []struct {
		cose []byte
		sig  []byte
	}{
		{cborEncode(cborMap{{1, 2}, {3, algES256}, {-1, 1}, {-2, ec.X.FillBytes(make([]byte, 32))}, {-3, ec.Y.FillBytes(make([]byte, 32))}}), esig},
		{cborEncode(cborMap{{1, 3}, {3, algRS256}, {-1, rk.N.Bytes()}, {-2, big.NewInt(int64(rk.E)).Bytes()}}), rsig},
	} {
		_, k, err := parseCOSEKey(c.cose)
		if err != nil {
			t.Fatal(err)
		}
		if ok, err := (testSignatures{}).Verify(context.Background(), k.alg, k.data, data, c.sig); !ok || err != nil {
			t.Fatalf("%s: %v %v", k.alg, ok, err)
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
