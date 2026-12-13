//go:build enterprise

package engine

import (
	"bytes"
	"encoding/base64"
	"errors"
	"strings"
)

// rsaKeysFromCertificates reads every certificate in s (PEM, or one block
// of plain base64) and returns each RSA public key as PKCS #1 DER, which
// is what the host's signature check takes. Only the key is read; dates
// and names are not checked, because the certificate is pinned in the auth
// file and identity providers often run on long or expired ones.
func rsaKeysFromCertificates(s string) ([][]byte, error) {
	var ders [][]byte
	if strings.Contains(s, "-----BEGIN") {
		rest := s
		for {
			i := strings.Index(rest, "-----BEGIN CERTIFICATE-----")
			if i < 0 {
				break
			}
			rest = rest[i+len("-----BEGIN CERTIFICATE-----"):]
			j := strings.Index(rest, "-----END CERTIFICATE-----")
			if j < 0 {
				return nil, errors.New("a PEM block has no end")
			}
			d, err := b64Loose(rest[:j])
			if err != nil {
				return nil, err
			}
			ders = append(ders, d)
			rest = rest[j:]
		}
	} else {
		d, err := b64Loose(s)
		if err != nil {
			return nil, err
		}
		ders = append(ders, d)
	}
	if len(ders) == 0 {
		return nil, errors.New("no certificate found")
	}
	var keys [][]byte
	for _, d := range ders {
		k, err := rsaKeyFromCert(d)
		if err != nil {
			return nil, err
		}
		keys = append(keys, k)
	}
	return keys, nil
}

func b64Loose(s string) ([]byte, error) {
	s = strings.Map(func(r rune) rune {
		if r == ' ' || r == '\n' || r == '\r' || r == '\t' {
			return -1
		}
		return r
	}, s)
	return base64.StdEncoding.DecodeString(s)
}

// derNext reads one DER element: its tag, content and what follows.
func derNext(b []byte) (tag byte, val, rest []byte, ok bool) {
	if len(b) < 2 {
		return 0, nil, nil, false
	}
	tag = b[0]
	n, i := int(b[1]), 2
	if n >= 0x80 {
		k := n & 0x7f
		if k == 0 || k > 3 || len(b) < 2+k {
			return 0, nil, nil, false
		}
		n = 0
		for _, c := range b[2 : 2+k] {
			n = n<<8 | int(c)
		}
		i = 2 + k
	}
	if n < 0 || len(b)-i < n {
		return 0, nil, nil, false
	}
	return tag, b[i : i+n], b[i+n:], true
}

var oidRSA = []byte{0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01}

func rsaKeyFromCert(der []byte) ([]byte, error) {
	bad := errors.New("not an RSA certificate")
	tag, cert, _, ok := derNext(der)
	if !ok || tag != 0x30 {
		return nil, bad
	}
	tag, tbs, _, ok := derNext(cert)
	if !ok || tag != 0x30 {
		return nil, bad
	}
	rest := tbs
	if len(rest) > 0 && rest[0] == 0xa0 { // version
		_, _, rest, ok = derNext(rest)
		if !ok {
			return nil, bad
		}
	}
	// serial, signature algorithm, issuer, validity, subject
	for i := 0; i < 5; i++ {
		if _, _, rest, ok = derNext(rest); !ok {
			return nil, bad
		}
	}
	tag, spki, _, ok := derNext(rest)
	if !ok || tag != 0x30 {
		return nil, bad
	}
	tag, alg, rest, ok := derNext(spki)
	if !ok || tag != 0x30 {
		return nil, bad
	}
	tag, oid, _, ok := derNext(alg)
	if !ok || tag != 0x06 || !bytes.Equal(oid, oidRSA) {
		return nil, bad
	}
	tag, bits, _, ok := derNext(rest)
	if !ok || tag != 0x03 || len(bits) < 2 || bits[0] != 0 {
		return nil, bad
	}
	return bits[1:], nil
}
