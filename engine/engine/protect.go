package engine

import (
	"bufio"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"net/netip"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// ----- Rate limits -----

// RateRule limits one action per IP address and per account (an email
// address). Windows are fixed, in seconds. A zero max turns that half off.
type RateRule struct {
	Window        int `json:"window"`
	Max           int `json:"max"`
	AccountWindow int `json:"accountWindow"`
	AccountMax    int `json:"accountMax"`
}

type RateLimitConfig struct {
	Disabled bool                `json:"disabled"`
	Rules    map[string]RateRule `json:"rules"`
}

// Defaults: generous for people, slow for scripts.
var defaultRules = map[string]RateRule{
	// Password and code sign-in. The account half counts failed tries only.
	"sign-in": {Window: 60, Max: 10, AccountWindow: 15 * 60, AccountMax: 10},
	"sign-up": {Window: 60, Max: 5},
	// Anything that sends an email: codes, links, resets, verification.
	"send-email": {Window: 60, Max: 5, AccountWindow: 15 * 60, AccountMax: 5},
	"oauth":      {Window: 60, Max: 20},
	// Wrong SCIM tokens, counted from the second the token fails.
	"scim-auth": {Window: 60, Max: 30},
	// Starting a wallet step (create, send, recover): each costs the
	// server real work, so a signed-in account cannot start them endlessly.
	"wallet": {Window: 60, Max: 20, AccountWindow: 60 * 60, AccountMax: 30},
}

func (e *Engine) rule(action string) RateRule {
	r := defaultRules[action]
	if custom, ok := e.cfg.RateLimit.Rules[action]; ok {
		r = custom
	}
	return r
}

// clientIP is the caller's address as the host saw it. IPv6 addresses are
// grouped by /64, since one person usually controls a whole /64.
func clientIP(req Request) string {
	ip, err := netip.ParseAddr(strings.TrimSpace(req.IP))
	if err != nil {
		return ""
	}
	ip = ip.Unmap().WithZone("")
	if ip.Is4() {
		return ip.String()
	}
	return netip.PrefixFrom(ip, 64).Masked().Addr().String() + "/64"
}

func (e *Engine) bucket(action, kind, key string, window int) (string, time.Time) {
	now := e.host.Now().Unix()
	idx := now / int64(window)
	end := time.Unix((idx+1)*int64(window), 0)
	// A keyed hash, so IP addresses and emails are not stored in the clear.
	return e.keyedHash("rate-limit", action+"\x00"+kind+"\x00"+key+"\x00"+strconv.FormatInt(idx, 10)), end
}

// hit counts one event and reports whether it went over max.
func (e *Engine) hit(ctx context.Context, action, kind, key string, window, max int) (bool, time.Duration) {
	id, end := e.bucket(action, kind, key, window)
	row, err := e.host.Store().Increment(ctx, "rate_limit", id, "count", hostapi.Row{"expiresAt": millis(end)})
	if err != nil {
		e.host.Log("error", "rate limit store failed; allowing the request", map[string]any{"error": err.Error()})
		return false, 0
	}
	n, _ := row["count"].(float64)
	return int(n) > max, end.Sub(e.host.Now())
}

// over reports whether a counter is already at max, without counting.
func (e *Engine) over(ctx context.Context, action, kind, key string, window, max int) (bool, time.Duration) {
	id, end := e.bucket(action, kind, key, window)
	row, err := e.host.Store().FindOne(ctx, "rate_limit", hostapi.Where{"id": id})
	if err != nil || row == nil {
		return false, 0
	}
	n, _ := row["count"].(float64)
	return int(n) >= max, end.Sub(e.host.Now())
}

func tooMany(wait time.Duration) *Response {
	secs := int(wait.Seconds()) + 1
	r := errorResponse(429, "rate_limited", fmt.Sprintf("Too many attempts. Try again in %d seconds.", secs))
	r.Headers["retry-after"] = strconv.Itoa(secs)
	return &r
}

// limit counts this request against its IP address and, for actions that
// count every try, against the account. Sign-in checks the account here
// and counts it only on failure (see failed).
func (e *Engine) limit(ctx context.Context, req Request, action, account string) *Response {
	e.maybeCleanUp(ctx)
	if e.cfg.RateLimit.Disabled {
		return nil
	}
	r := e.rule(action)
	if ip := clientIP(req); ip != "" && r.Max > 0 && r.Window > 0 {
		if blocked, wait := e.hit(ctx, action, "ip", ip, r.Window, r.Max); blocked {
			return tooMany(wait)
		}
	}
	if account != "" && r.AccountMax > 0 && r.AccountWindow > 0 {
		if action == "sign-in" {
			if blocked, wait := e.over(ctx, action, "account", account, r.AccountWindow, r.AccountMax); blocked {
				return tooMany(wait)
			}
		} else if blocked, wait := e.hit(ctx, action, "account", account, r.AccountWindow, r.AccountMax); blocked {
			return tooMany(wait)
		}
	}
	return nil
}

// failed counts a failed sign-in against the account.
func (e *Engine) failed(ctx context.Context, action, account string) {
	r := e.rule(action)
	if e.cfg.RateLimit.Disabled || account == "" || r.AccountMax <= 0 || r.AccountWindow <= 0 {
		return
	}
	e.hit(ctx, action, "account", account, r.AccountWindow, r.AccountMax)
}

// maybeCleanUp removes expired rows now and then (about 1 request in 100).
func (e *Engine) maybeCleanUp(ctx context.Context) {
	b, err := e.host.RandomBytes(1)
	if err != nil || b[0] >= 3 {
		return
	}
	now := e.host.Now()
	for _, m := range []string{"rate_limit", "verification", "session"} {
		if _, err := e.host.Store().DeleteExpired(ctx, m, now); err != nil {
			e.host.Log("warn", "could not remove expired rows", map[string]any{"model": m, "error": err.Error()})
		}
	}
}

// ----- Passwords -----

const minPasswordLength = 8

type PasswordConfig struct {
	// MinLength can raise the minimum above 8, never lower it.
	MinLength int `json:"minLength"`
	// BreachCheck looks the password up in known data breaches. On unless
	// turned off.
	DisableBreachCheck bool   `json:"disableBreachCheck"`
	BreachCheckURL     string `json:"breachCheckURL"`
}

// maxPasswordLength bounds hashing work per request.
const maxPasswordLength = 256

const defaultBreachCheckURL = "https://api.pwnedpasswords.com/range/"

// checkPassword enforces the password rules before a password is stored.
func (e *Engine) checkPassword(ctx context.Context, password string) *Response {
	min := max(e.cfg.Password.MinLength, minPasswordLength)
	if n := utf8.RuneCountInString(password); n < min {
		r := errorResponse(400, "weak_password", fmt.Sprintf("Use a password of at least %d characters.", min))
		return &r
	} else if n > maxPasswordLength {
		r := errorResponse(400, "weak_password", fmt.Sprintf("Use a password of at most %d characters.", maxPasswordLength))
		return &r
	}
	if !e.cfg.Password.DisableBreachCheck && e.breached(ctx, password) {
		r := errorResponse(400, "breached_password", "This password has appeared in a data breach. Choose a different one.")
		return &r
	}
	return nil
}

// breached uses the k-anonymity range API: only the first 5 characters of
// the password's SHA-1 leave the server. If the service cannot be reached
// the password is allowed and a warning is logged, so an outage elsewhere
// never stops people from signing up.
func (e *Engine) breached(ctx context.Context, password string) bool {
	sum := sha1.Sum([]byte(password))
	h := strings.ToUpper(hex.EncodeToString(sum[:]))
	prefix, suffix := h[:5], h[5:]
	client := e.host.HTTP()
	if client == nil {
		e.host.Log("warn", "breach check skipped: the host has no HTTP client", nil)
		return false
	}
	base := e.cfg.Password.BreachCheckURL
	if base == "" {
		base = defaultBreachCheckURL
	}
	resp, err := client.Do(ctx, hostapi.HTTPRequest{
		Method:  "GET",
		URL:     base + prefix,
		Headers: map[string]string{"Add-Padding": "true", "User-Agent": "kingsauth"},
	})
	if err != nil || resp.Status != 200 {
		reason := "unexpected status"
		if err != nil {
			reason = err.Error()
		} else {
			reason = fmt.Sprintf("status %d", resp.Status)
		}
		e.host.Log("warn", "breach check unavailable; password allowed", map[string]any{"reason": reason})
		return false
	}
	sc := bufio.NewScanner(strings.NewReader(resp.Body))
	for sc.Scan() {
		s, count, ok := strings.Cut(strings.TrimSpace(sc.Text()), ":")
		// Padding lines have a count of 0.
		if ok && strings.EqualFold(s, suffix) && strings.TrimSpace(count) != "0" {
			return true
		}
	}
	return false
}
