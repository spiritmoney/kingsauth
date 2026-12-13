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
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// realHTTP lets the engine tests talk to the fake KingsChat server over real
// HTTP, the way the package's host does.
type realHTTP struct{}

func (realHTTP) Do(ctx context.Context, r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	req, err := http.NewRequestWithContext(ctx, r.Method, r.URL, strings.NewReader(r.Body))
	if err != nil {
		return hostapi.HTTPResponse{}, err
	}
	for k, v := range r.Headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return hostapi.HTTPResponse{}, err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return hostapi.HTTPResponse{Status: res.StatusCode, Body: string(b)}, nil
}

// realSignatures checks RS256 with the standard library, as the Node host
// does with its own.
type realSignatures struct{}

func (realSignatures) Verify(_ context.Context, c hostapi.SignatureCheck) (bool, error) {
	if c.Algorithm != "RS256" {
		return false, errors.New("unsupported algorithm")
	}
	block, _ := pem.Decode([]byte(c.Certificate))
	if block == nil {
		return false, errors.New("no PEM block")
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return false, err
	}
	pub, ok := cert.PublicKey.(*rsa.PublicKey)
	if !ok {
		return false, errors.New("not an RSA key")
	}
	sum := sha256.Sum256(c.Message)
	return rsa.VerifyPKCS1v15(pub, crypto.SHA256, sum[:], c.Signature) == nil, nil
}

type testKey struct {
	kid  string
	priv *rsa.PrivateKey
	pem  string
}

func newTestKey(t *testing.T, kid string) testKey {
	t.Helper()
	priv, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	tpl := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "kingschat-test"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour),
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatal(err)
	}
	return testKey{kid, priv, string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))}
}

// fakeKC is a stand-in for KingsChat's token, certificate and profile
// endpoints, with a switch for every behaviour the engine has to handle.
type fakeKC struct {
	t        *testing.T
	srv      *httptest.Server
	host     *fakeHost
	clientID string

	mu           sync.Mutex
	keys         []testKey // published certificates
	signWith     testKey   // key used to sign new tokens
	codes        map[string]string
	refreshes    map[string]string
	issued       []string // every access and refresh token handed out
	certFetches  int
	profileCalls int
	profileHdr   http.Header
	tokenCalls   int
	seq          int

	rotateRefresh bool
	omitRefresh   bool
	claimsMod     func(map[string]any)
	headerMod     func(map[string]any)
	tokenStatus   int // when set, the token endpoint answers this with tokenBody
	tokenBody     string
	profileStatus int // 0 means 200
	profileBody   string
}

func newFakeKC(t *testing.T, h *fakeHost, clientID string) *fakeKC {
	k := &fakeKC{t: t, host: h, clientID: clientID, codes: map[string]string{}, refreshes: map[string]string{}, rotateRefresh: true}
	k.signWith = newTestKey(t, "key-1")
	k.keys = []testKey{k.signWith}
	k.srv = httptest.NewServer(http.HandlerFunc(k.serve))
	t.Cleanup(k.srv.Close)
	return k
}

func (k *fakeKC) serve(w http.ResponseWriter, r *http.Request) {
	k.mu.Lock()
	defer k.mu.Unlock()
	body, _ := io.ReadAll(r.Body)
	reply := func(status int, v any) {
		w.Header().Set("content-type", "application/json")
		w.WriteHeader(status)
		if s, ok := v.(string); ok {
			w.Write([]byte(s))
			return
		}
		_ = json.NewEncoder(w).Encode(v)
	}
	switch r.URL.Path {
	case "/oauth2/certs":
		k.certFetches++
		var certs []map[string]string
		for _, key := range k.keys {
			certs = append(certs, map[string]string{"kid": key.kid, "pem_certificate": key.pem})
		}
		reply(200, map[string]any{"certificates": certs})
	case "/developer/api/user/profile":
		k.profileCalls++
		k.profileHdr = r.Header.Clone()
		if k.profileStatus != 0 {
			reply(k.profileStatus, k.profileBody)
			return
		}
		reply(200, k.profileBody)
	case "/developer/api/oauth2/token":
		k.tokenCalls++
		if k.tokenStatus != 0 {
			reply(k.tokenStatus, k.tokenBody)
			return
		}
		var in map[string]string
		_ = json.Unmarshal(body, &in)
		var sub string
		switch in["grant_type"] {
		case "code":
			if in["client_id"] != k.clientID {
				reply(403, map[string]string{"code": "invalid_client"})
				return
			}
			s, ok := k.codes[in["code"]]
			if !ok {
				reply(422, map[string]string{"user_message": "That sign-in code has expired."})
				return
			}
			delete(k.codes, in["code"]) // single use
			sub = s
		case "refresh_token":
			s, ok := k.refreshes[in["refresh_token"]]
			if !ok {
				reply(422, map[string]string{"user_message": "Please sign in again."})
				return
			}
			if k.rotateRefresh {
				delete(k.refreshes, in["refresh_token"])
			}
			sub = s
		default:
			reply(400, map[string]string{"code": "bad_grant"})
			return
		}
		access := k.mintLocked(sub)
		out := map[string]any{"access_token": access, "expires_in_millis": 3600000}
		k.issued = append(k.issued, access)
		if !k.omitRefresh {
			k.seq++
			refresh := "refresh-" + sub + "-" + string(rune('a'+k.seq))
			k.refreshes[refresh] = sub
			k.issued = append(k.issued, refresh)
			out["refresh_token"] = refresh
		}
		reply(200, out)
	default:
		reply(404, map[string]string{"code": "not_found"})
	}
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func (k *fakeKC) mintLocked(sub string) string {
	hdr := map[string]any{"alg": "RS256", "typ": "JWT", "kid": k.signWith.kid}
	if k.headerMod != nil {
		k.headerMod(hdr)
	}
	claims := map[string]any{
		"iss": "kingschat", "acid": k.clientID, "sub": sub,
		"aud": []string{"send_chat_message", "read_chat_message"}, // scopes, not an audience
		"exp": k.host.Now().Add(time.Hour).UnixMilli(), "iat": k.host.Now().UnixMilli(),
	}
	if k.claimsMod != nil {
		k.claimsMod(claims)
	}
	hb, _ := json.Marshal(hdr)
	cb, _ := json.Marshal(claims)
	signing := b64(hb) + "." + b64(cb)
	sum := sha256.Sum256([]byte(signing))
	sig, err := rsa.SignPKCS1v15(rand.Reader, k.signWith.priv, crypto.SHA256, sum[:])
	if err != nil {
		k.t.Fatal(err)
	}
	return signing + "." + b64(sig)
}

// newCode makes a code KingsChat would hand to the browser for this user.
func (k *fakeKC) newCode(sub string) string {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.seq++
	c := "code-" + sub + "-" + string(rune('a'+k.seq))
	k.codes[c] = sub
	return c
}

func (k *fakeKC) set(f func()) { k.mu.Lock(); defer k.mu.Unlock(); f() }

func (k *fakeKC) counts() (certs, profiles, tokens int) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.certFetches, k.profileCalls, k.tokenCalls
}

const kcClient = "client-123"

func kcEngine(t *testing.T, apiKey string) (*Engine, *fakeHost, *fakeKC) {
	t.Helper()
	h := newFakeHost()
	kc := newFakeKC(t, h, kcClient)
	e, err := New(Config{
		BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, EmailPassword: true,
		KingsChat: &KingsChatConfig{ClientID: kcClient, APIKey: apiKey, AccountsURL: "https://accounts.example.test", ConnectURL: kc.srv.URL},
	}, h)
	if err != nil {
		t.Fatal(err)
	}
	return e, h, kc
}

// begin starts a browser sign-in and returns the state value.
func begin(t *testing.T, e *Engine, query string) (state string, resp Response) {
	t.Helper()
	resp = get(e, "/api/auth/sign-in/kingschat"+query, "")
	if resp.Status != 302 || len(resp.Cookies) != 1 {
		t.Fatalf("start: %d %s %v", resp.Status, resp.Body, resp.Cookies)
	}
	return strings.SplitN(strings.SplitN(resp.Cookies[0], ";", 2)[0], "=", 2)[1], resp
}

// callback is what KingsChat's page does: a cross-site form post.
func callback(e *Engine, code, origin, cookieState string) Response {
	cookie := ""
	if cookieState != "" {
		cookie = e.kc.stateCookie + "=" + cookieState
	}
	body := "origin=" + origin
	if code != "" {
		body += "&code=" + code
	}
	return e.Handle(context.Background(), Request{
		Method: "POST", URL: "https://app.example.com/api/auth/callback/kingschat", Body: body,
		Headers: map[string]string{
			"origin": "https://accounts.kingschat.online", "cookie": cookie,
			"content-type": "application/x-www-form-urlencoded",
		},
	})
}

// signIn runs the whole browser flow for a user and returns the final response.
func signIn(t *testing.T, e *Engine, kc *fakeKC, sub string) Response {
	t.Helper()
	state, _ := begin(t, e, "")
	return callback(e, kc.newCode(sub), state, state)
}

func errCode(t *testing.T, r Response) string {
	t.Helper()
	var b struct {
		Error struct{ Code string } `json:"error"`
	}
	if err := json.Unmarshal([]byte(r.Body), &b); err != nil {
		t.Fatalf("not an error body: %d %q", r.Status, r.Body)
	}
	return b.Error.Code
}
