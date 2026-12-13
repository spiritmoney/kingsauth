package engine

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
)

// Passwords are hashed by the host (see hostapi.Passwords). The engine keeps
// one hash of a random value so a sign-in for an unknown email costs the same
// as one for a real account, and response time does not reveal who is
// registered.
type dummy struct {
	once sync.Once
	hash string
	err  error
}

func (e *Engine) dummyHash(ctx context.Context) (string, error) {
	e.dummy.once.Do(func() {
		b, err := e.host.RandomBytes(24)
		if err != nil {
			e.dummy.err = err
			return
		}
		e.dummy.hash, e.dummy.err = e.host.Passwords().Hash(ctx, base64.RawStdEncoding.EncodeToString(b))
	})
	return e.dummy.hash, e.dummy.err
}

// Tokens. A session token is 32 random bytes sent to the browser; only its
// keyed hash is stored, so a database leak does not leak usable sessions.
func (e *Engine) newToken() (string, error) {
	b, err := e.host.RandomBytes(32)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func (e *Engine) tokenHash(token string) string {
	m := hmac.New(sha256.New, []byte(e.cfg.Secret))
	m.Write([]byte("session:"))
	m.Write([]byte(token))
	return hex.EncodeToString(m.Sum(nil))
}

// keyedHash is HMAC-SHA256 with the app secret, separated by purpose, so a
// code made for one use can never be replayed for another. Codes, links
// and session tokens are stored only in this form.
func (e *Engine) keyedHash(purpose, value string) string {
	m := hmac.New(sha256.New, []byte(e.cfg.Secret))
	m.Write([]byte(purpose))
	m.Write([]byte{0})
	m.Write([]byte(value))
	return hex.EncodeToString(m.Sum(nil))
}

func hashEqual(a, b string) bool { return hmac.Equal([]byte(a), []byte(b)) }

// newCode returns six random digits, uniformly from 000000 to 999999.
func (e *Engine) newCode() (string, error) {
	for {
		b, err := e.host.RandomBytes(4)
		if err != nil {
			return "", err
		}
		n := binary.BigEndian.Uint32(b)
		if n < 4_294_000_000 { // largest multiple of 1e6 below 2^32, so every code is equally likely
			return fmt.Sprintf("%06d", n%1_000_000), nil
		}
	}
}

func (e *Engine) newID() (string, error) {
	b, err := e.host.RandomBytes(16)
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// sealKey is the AES-256 key for values stored encrypted, derived from the
// app secret so it needs no separate setup.
func (e *Engine) sealKey() []byte {
	m := hmac.New(sha256.New, []byte(e.cfg.Secret))
	m.Write([]byte("kingsauth:seal:v1"))
	return m.Sum(nil)
}

// seal encrypts a value with AES-256-GCM. context binds the ciphertext to
// where it belongs (the provider, the account, the field), so a copy moved
// to another row does not open.
func (e *Engine) seal(plain, bind string) (string, error) {
	gcm, err := e.sealCipher()
	if err != nil {
		return "", err
	}
	nonce, err := e.host.RandomBytes(gcm.NonceSize())
	if err != nil {
		return "", err
	}
	return "v1." + base64.RawURLEncoding.EncodeToString(gcm.Seal(nonce, nonce, []byte(plain), []byte(bind))), nil
}

func (e *Engine) open(sealed, bind string) (string, error) {
	raw, ok := strings.CutPrefix(sealed, "v1.")
	if !ok {
		return "", errors.New("unknown sealed value format")
	}
	b, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return "", err
	}
	gcm, err := e.sealCipher()
	if err != nil {
		return "", err
	}
	if len(b) < gcm.NonceSize() {
		return "", errors.New("sealed value is too short")
	}
	plain, err := gcm.Open(nil, b[:gcm.NonceSize()], b[gcm.NonceSize():], []byte(bind))
	return string(plain), err
}

func (e *Engine) sealCipher() (cipher.AEAD, error) {
	block, err := aes.NewCipher(e.sealKey())
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}
