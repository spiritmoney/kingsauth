package engine

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"math/big"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

const (
	kcTestClient  = "client-123"
	kcTestConnect = "https://connect.kc.example"
)

type kcKeyPair struct {
	kid  string
	priv *rsa.PrivateKey
	pem  string
}

func newKCKey(t *testing.T, kid string) kcKeyPair {
	t.Helper()
	priv, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	tpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "kingschat-test"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatal(err)
	}
	return kcKeyPair{kid, priv, string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))}
}

// fakeKC stands in for KingsChat's token, certificate and profile endpoints,
// with a switch for every behaviour the engine has to handle.
type fakeKC struct {
	t    *testing.T
	host *fakeHost

	mu           sync.Mutex
	clientID     string // the client ID the fake accepts
	keys         []kcKeyPair
	signWith     kcKeyPair
	codes        map[string]string
	refreshes    map[string]string
	issued       []string
	seq          int
	certFetches  int
	profileCalls int
	tokenCalls   int
	profileHdr   map[string]string
	down         bool

	rotateRefresh bool
	omitRefresh   bool
	claimsMod     func(map[string]any)
	headerMod     func(map[string]any)
	tokenStatus   int
	tokenBody     string
	profileStatus int
	profileBody   string
}

func (k *fakeKC) set(f func()) { k.mu.Lock(); defer k.mu.Unlock(); f() }

func (k *fakeKC) counts() (certs, profiles, tokens int) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.certFetches, k.profileCalls, k.tokenCalls
}

func (k *fakeKC) newCode(sub string) string {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.seq++
	c := "code-" + sub + "-" + string(rune('a'+k.seq))
	k.codes[c] = sub
	return c
}

func b64u(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func (k *fakeKC) mint(sub string) string {
	hdr := map[string]any{"alg": "RS256", "typ": "JWT", "kid": k.signWith.kid}
	if k.headerMod != nil {
		k.headerMod(hdr)
	}
	claims := map[string]any{"iss": "kingschat", "acid": kcTestClient, "sub": sub,
		"aud": []string{"send_chat_message"}, // scopes, not an audience
		"exp": k.host.now.Add(time.Hour).UnixMilli(), "iat": k.host.now.UnixMilli()}
	if k.claimsMod != nil {
		k.claimsMod(claims)
	}
	hb, _ := json.Marshal(hdr)
	cb, _ := json.Marshal(claims)
	signing := b64u(hb) + "." + b64u(cb)
	sum := sha256.Sum256([]byte(signing))
	sig, err := rsa.SignPKCS1v15(rand.Reader, k.signWith.priv, crypto.SHA256, sum[:])
	if err != nil {
		k.t.Fatal(err)
	}
	return signing + "." + b64u(sig)
}

func (k *fakeKC) do(r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.down {
		return hostapi.HTTPResponse{}, errors.New("connection refused")
	}
	reply := func(status int, v any) (hostapi.HTTPResponse, error) {
		if s, ok := v.(string); ok {
			return hostapi.HTTPResponse{Status: status, Body: s}, nil
		}
		b, _ := json.Marshal(v)
		return hostapi.HTTPResponse{Status: status, Body: string(b)}, nil
	}
	switch r.URL {
	case kcTestConnect + "/oauth2/certs":
		k.certFetches++
		var certs []map[string]string
		for _, key := range k.keys {
			certs = append(certs, map[string]string{"kid": key.kid, "pem_certificate": key.pem})
		}
		return reply(200, map[string]any{"certificates": certs})
	case kcTestConnect + "/developer/api/user/profile":
		k.profileCalls++
		k.profileHdr = r.Headers
		if k.profileStatus != 0 {
			return reply(k.profileStatus, k.profileBody)
		}
		return reply(200, k.profileBody)
	case kcTestConnect + "/developer/api/oauth2/token":
		k.tokenCalls++
		if k.tokenStatus != 0 {
			return reply(k.tokenStatus, k.tokenBody)
		}
		var in map[string]string
		_ = json.Unmarshal([]byte(r.Body), &in)
		var sub string
		switch in["grant_type"] {
		case "code":
			if in["client_id"] != k.clientID {
				return reply(403, map[string]string{"code": "invalid_client"})
			}
			s, ok := k.codes[in["code"]]
			if !ok {
				return reply(422, map[string]string{"user_message": "That sign-in code has expired."})
			}
			delete(k.codes, in["code"]) // single use
			sub = s
		case "refresh_token":
			s, ok := k.refreshes[in["refresh_token"]]
			if !ok {
				return reply(422, map[string]string{"user_message": "Please sign in again."})
			}
			if k.rotateRefresh {
				delete(k.refreshes, in["refresh_token"])
			}
			sub = s
		default:
			return reply(400, map[string]string{"code": "bad_grant"})
		}
		access := k.mint(sub)
		out := map[string]any{"access_token": access, "expires_in_millis": 3600000}
		k.issued = append(k.issued, access)
		if !k.omitRefresh {
			k.seq++
			refresh := "refresh-" + sub + "-" + string(rune('a'+k.seq))
			k.refreshes[refresh] = sub
			k.issued = append(k.issued, refresh)
			out["refresh_token"] = refresh
		}
		return reply(200, out)
	}
	return reply(404, map[string]string{"code": "not_found"})
}

func kcEngineWith(t *testing.T, apiKey string, change func(*Config)) (*Engine, *fakeHost, *fakeKC) {
	t.Helper()
	h := newFakeHost()
	k := &fakeKC{t: t, host: h, clientID: kcTestClient, codes: map[string]string{}, refreshes: map[string]string{}, rotateRefresh: true}
	k.signWith = newKCKey(t, "key-1")
	k.keys = []kcKeyPair{k.signWith}
	h.http = k.do
	cfg := Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		EmailPassword: true, Password: PasswordConfig{DisableBreachCheck: true},
		KingsChat: KingsChatConfig{Enabled: true, ClientID: kcTestClient, APIKey: apiKey,
			AccountsURL: "https://accounts.kc.example", ConnectURL: kcTestConnect}}
	if change != nil {
		change(&cfg)
	}
	e, err := New(cfg, h)
	if err != nil {
		t.Fatal(err)
	}
	return e, h, k
}

func kcEngine(t *testing.T, apiKey string) (*Engine, *fakeHost, *fakeKC) {
	return kcEngineWith(t, apiKey, nil)
}

// kcBegin starts a browser sign-in and returns the state value.
func kcBegin(t *testing.T, e *Engine, query string) (string, Response) {
	t.Helper()
	r := get(e, "/api/auth/sign-in/kingschat"+query, "")
	if r.Status != 302 || len(r.Cookies) != 1 {
		t.Fatalf("start: %d %s %v", r.Status, r.Body, r.Cookies)
	}
	return strings.SplitN(strings.SplitN(r.Cookies[0], ";", 2)[0], "=", 2)[1], r
}

// kcCallback is what KingsChat's page does: a cross-site form post.
func kcCallback(e *Engine, code, state, cookieState string) Response {
	cookie := ""
	if cookieState != "" {
		cookie = kcStateCookie + "=" + cookieState
	}
	form := url.Values{"origin": {state}}
	if code != "" {
		form.Set("code", code)
	}
	return e.Handle(context.Background(), Request{Method: "POST", URL: origin + "/api/auth/callback/kingschat", Body: form.Encode(),
		Headers: map[string]string{"origin": "https://accounts.kingschat.online", "cookie": cookie, "content-type": "application/x-www-form-urlencoded"}})
}

func kcSignIn(t *testing.T, e *Engine, k *fakeKC, sub string) Response {
	t.Helper()
	state, _ := kcBegin(t, e, "")
	return kcCallback(e, k.newCode(sub), state, state)
}

func tableRows(h *fakeHost, model string) []hostapi.Row {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]hostapi.Row(nil), h.data[model]...)
}

func kcErrorOf(t *testing.T, r Response) string {
	t.Helper()
	var b struct{ Error struct{ Code string } }
	if err := json.Unmarshal([]byte(r.Body), &b); err != nil {
		t.Fatalf("not an error body: %d %q", r.Status, r.Body)
	}
	return b.Error.Code
}

// redirectError is the ?error= code of a redirect response.
func redirectError(t *testing.T, r Response) string {
	t.Helper()
	if r.Status != 302 {
		t.Fatalf("expected a redirect, got %d %s", r.Status, r.Body)
	}
	u, _ := url.Parse(r.Headers["location"])
	return u.Query().Get("error")
}

func hostapiMessageTo(to string) hostapi.Message {
	return hostapi.Message{To: to, Kind: "security-notice"}
}
