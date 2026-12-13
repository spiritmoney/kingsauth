package engine

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base32"
	"encoding/binary"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// TOTP, RFC 6238: HMAC-SHA1, 6 digits, 30-second steps. These are the
// settings every authenticator app supports.

const (
	totpPeriod    = 30
	totpDigits    = 6
	totpSkew      = 1 // accept one step either side, for clock drift
	totpSecretLen = 20
)

var base32NoPad = base32.StdEncoding.WithPadding(base32.NoPadding)

func totpCode(secret []byte, step int64) string {
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(step))
	m := hmac.New(sha1.New, secret)
	m.Write(msg[:])
	sum := m.Sum(nil)
	off := sum[len(sum)-1] & 0x0f
	n := binary.BigEndian.Uint32(sum[off:off+4]) & 0x7fffffff
	return fmt.Sprintf("%0*d", totpDigits, n%1_000_000)
}

func totpStep(t time.Time) int64 { return t.Unix() / totpPeriod }

// totpMatch returns the step the code belongs to, trying the current step
// and one on either side. Steps at or before lastStep are never accepted,
// so a code cannot be used twice, nor an older one after a newer one.
func totpMatch(secret []byte, code string, now time.Time, lastStep int64) (int64, bool) {
	code = strings.ReplaceAll(strings.TrimSpace(code), " ", "")
	if len(code) != totpDigits {
		return 0, false
	}
	cur := totpStep(now)
	var found int64
	ok := false
	// Check every candidate, so timing does not reveal which one matched.
	for d := int64(-totpSkew); d <= totpSkew; d++ {
		step := cur + d
		if hmac.Equal([]byte(totpCode(secret, step)), []byte(code)) && step > lastStep && !ok {
			found, ok = step, true
		}
	}
	return found, ok
}

func totpURI(issuer, account string, secret []byte) string {
	label := url.PathEscape(issuer) + ":" + url.PathEscape(account)
	q := url.Values{
		"secret": {base32NoPad.EncodeToString(secret)}, "issuer": {issuer},
		"algorithm": {"SHA1"}, "digits": {"6"}, "period": {"30"},
	}
	return "otpauth://totp/" + label + "?" + q.Encode()
}

// The TOTP secret must be readable to check codes, so it cannot be hashed.
// It is sealed with AES-256-GCM under a key derived from the app secret,
// bound to the user's id, so a copied row is useless on its own and cannot
// be moved to another user.

func (e *Engine) totpKey() []byte {
	m := hmac.New(sha256.New, []byte(e.cfg.Secret))
	m.Write([]byte("kingsauth/totp-secret/v1"))
	return m.Sum(nil)
}

func (e *Engine) sealTOTP(userID string, secret []byte) (string, error) {
	block, _ := aes.NewCipher(e.totpKey())
	gcm, _ := cipher.NewGCM(block)
	nonce, err := e.host.RandomBytes(gcm.NonceSize())
	if err != nil {
		return "", err
	}
	return "v1:" + b64urlEncode(gcm.Seal(nonce, nonce, secret, []byte(userID))), nil
}

var errSealed = errors.New("two-step secret cannot be opened; was the app secret changed?")

func (e *Engine) openTOTP(userID, sealed string) ([]byte, error) {
	raw, err := b64url(strings.TrimPrefix(sealed, "v1:"))
	if err != nil || !strings.HasPrefix(sealed, "v1:") {
		return nil, errSealed
	}
	block, _ := aes.NewCipher(e.totpKey())
	gcm, _ := cipher.NewGCM(block)
	if len(raw) < gcm.NonceSize() {
		return nil, errSealed
	}
	out, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], []byte(userID))
	if err != nil {
		return nil, errSealed
	}
	return out, nil
}

// firstNonEmpty returns the first value that is not empty.
func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
