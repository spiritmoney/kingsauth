package engine

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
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

func (e *Engine) tokenHash(token string) string { return e.keyedHash("session", token) }

// keyedHash is HMAC-SHA256 under the app secret, separated by purpose so a
// value from one use can never stand in for another.
func (e *Engine) keyedHash(purpose, value string) string {
	m := hmac.New(sha256.New, []byte(e.cfg.Secret))
	m.Write([]byte(purpose + ":"))
	m.Write([]byte(value))
	return hex.EncodeToString(m.Sum(nil))
}

// sealKey is the AES-256 key for values stored encrypted, derived from the
// app secret so it needs no separate setup.
func (e *Engine) sealKey() []byte {
	m := hmac.New(sha256.New, []byte(e.cfg.Secret))
	m.Write([]byte("kingsauth:seal:v1"))
	return m.Sum(nil)
}

// seal encrypts a value with AES-256-GCM. context binds the ciphertext to
// where it belongs (for example the provider and field), so a copy moved to
// another row does not open.
func (e *Engine) seal(plain, context string) (string, error) {
	block, err := aes.NewCipher(e.sealKey())
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce, err := e.host.RandomBytes(gcm.NonceSize())
	if err != nil {
		return "", err
	}
	out := gcm.Seal(nonce, nonce, []byte(plain), []byte(context))
	return "v1." + base64.RawURLEncoding.EncodeToString(out), nil
}

func (e *Engine) open(sealed, context string) (string, error) {
	raw, ok := strings.CutPrefix(sealed, "v1.")
	if !ok {
		return "", errors.New("unknown sealed value format")
	}
	b, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(e.sealKey())
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(b) < gcm.NonceSize() {
		return "", errors.New("sealed value is too short")
	}
	plain, err := gcm.Open(nil, b[:gcm.NonceSize()], b[gcm.NonceSize():], []byte(context))
	return string(plain), err
}

func (e *Engine) newID() (string, error) {
	b, err := e.host.RandomBytes(16)
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
