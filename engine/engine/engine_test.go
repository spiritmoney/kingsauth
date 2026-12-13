package engine

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
)

// fakeHost is an in-memory host used to test the engine without a database.
type fakeHost struct {
	mu   sync.Mutex
	data map[string][]hostapi.Row
	now  time.Time
	mail []hostapi.Message
	logs []string
	http func(hostapi.HTTPRequest) (hostapi.HTTPResponse, error)
	reqs []hostapi.HTTPRequest
	// policy, when set, stands in for the developer's policy function.
	policy policyFunc
}

type policyFunc func(hostapi.PolicyQuery) (hostapi.PolicyVerdict, error)

func (f policyFunc) Decide(_ context.Context, q hostapi.PolicyQuery) (hostapi.PolicyVerdict, error) {
	return f(q)
}

type fakeHTTP struct{ h *fakeHost }

func (f fakeHTTP) Do(_ context.Context, r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	f.h.mu.Lock()
	f.h.reqs = append(f.h.reqs, r)
	do := f.h.http
	f.h.mu.Unlock()
	return do(r)
}

func (h *fakeHost) Send(_ context.Context, m hostapi.Message) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.mail = append(h.mail, m)
	return nil
}

func (h *fakeHost) lastMail(t *testing.T) hostapi.Message {
	t.Helper()
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.mail) == 0 {
		t.Fatal("no email was sent")
	}
	return h.mail[len(h.mail)-1]
}

func newFakeHost() *fakeHost {
	return &fakeHost{data: map[string][]hostapi.Row{}, now: time.Date(2027, 1, 4, 9, 0, 0, 0, time.UTC)}
}

func (h *fakeHost) Store() hostapi.Store { return h }
func (h *fakeHost) HTTP() hostapi.HTTPClient {
	if h.http == nil {
		return nil
	}
	return fakeHTTP{h}
}
func (h *fakeHost) Mail() hostapi.Mailer           { return h }
func (h *fakeHost) Passwords() hostapi.Passwords   { return fakePasswords{} }
func (h *fakeHost) Signatures() hostapi.Signatures { return testSignatures{} }
func (h *fakeHost) Policies() hostapi.Policies {
	if h.policy == nil {
		return nil
	}
	return h.policy
}
func (h *fakeHost) Now() time.Time { return h.now }
func (h *fakeHost) Log(level, msg string, fields map[string]any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.logs = append(h.logs, level+": "+msg+" "+fmt.Sprint(fields))
}
func (h *fakeHost) RandomBytes(n int) ([]byte, error) {
	b := make([]byte, n)
	_, err := rand.Read(b)
	return b, err
}

func matches(r hostapi.Row, w hostapi.Where) bool {
	for k, v := range w {
		if r[k] != v {
			return false
		}
	}
	return true
}

func (h *fakeHost) Create(_ context.Context, m string, d hostapi.Row) (hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	c := hostapi.Row{}
	for k, v := range d {
		c[k] = v
	}
	h.data[m] = append(h.data[m], c)
	return c, nil
}

func (h *fakeHost) FindOne(_ context.Context, m string, w hostapi.Where) (hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range h.data[m] {
		if matches(r, w) {
			return r, nil
		}
	}
	return nil, nil
}

func (h *fakeHost) Update(_ context.Context, m string, w hostapi.Where, d hostapi.Row) (hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range h.data[m] {
		if matches(r, w) {
			for k, v := range d {
				r[k] = v
			}
			return r, nil
		}
	}
	return nil, hostapi.ErrNotFound
}

func (h *fakeHost) Delete(_ context.Context, m string, w hostapi.Where) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	rows := h.data[m][:0]
	for _, r := range h.data[m] {
		if !matches(r, w) {
			rows = append(rows, r)
		}
	}
	h.data[m] = rows
	return nil
}

func (h *fakeHost) Consume(_ context.Context, m string, w hostapi.Where) (hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for i, r := range h.data[m] {
		if matches(r, w) {
			h.data[m] = append(h.data[m][:i:i], h.data[m][i+1:]...)
			return r, nil
		}
	}
	return nil, nil
}

func (h *fakeHost) Increment(_ context.Context, m, id, field string, create hostapi.Row) (hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range h.data[m] {
		if r["id"] == id {
			n, _ := r[field].(float64)
			r[field] = n + 1
			return r, nil
		}
	}
	c := hostapi.Row{"id": id, field: float64(1)}
	for k, v := range create {
		if k != "id" && k != field {
			c[k] = v
		}
	}
	h.data[m] = append(h.data[m], c)
	return c, nil
}

func (h *fakeHost) FindMany(_ context.Context, m string, q hostapi.Query) ([]hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []hostapi.Row
	for _, r := range h.data[m] {
		if !matches(r, q.Where) {
			continue
		}
		if q.Before != nil {
			t, ok := r[q.Before.Field].(float64)
			if !ok || t >= float64(q.Before.Millis) {
				continue
			}
		}
		c := hostapi.Row{}
		for k, v := range r {
			c[k] = v
		}
		out = append(out, c)
	}
	key := func(r hostapi.Row) string {
		if q.OrderBy == "" {
			return fmt.Sprint(r["id"])
		}
		if f, ok := r[q.OrderBy].(float64); ok {
			return fmt.Sprintf("%020.0f|%v", f, r["id"])
		}
		return fmt.Sprintf("%v|%v", r[q.OrderBy], r["id"])
	}
	sort.SliceStable(out, func(i, j int) bool {
		if q.Desc {
			return key(out[i]) > key(out[j])
		}
		return key(out[i]) < key(out[j])
	})
	if q.Offset >= len(out) {
		return nil, nil
	}
	out = out[q.Offset:]
	limit := min(max(q.Limit, 1), hostapi.MaxPage)
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (h *fakeHost) Count(_ context.Context, m string, w hostapi.Where) (int, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, r := range h.data[m] {
		if matches(r, w) {
			n++
		}
	}
	return n, nil
}

func (h *fakeHost) DeleteExpired(ctx context.Context, m string, before time.Time) (int, error) {
	return h.DeleteBefore(ctx, m, "expiresAt", before)
}

func (h *fakeHost) DeleteBefore(_ context.Context, m, field string, before time.Time) (int, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	rows := h.data[m][:0]
	n := 0
	for _, r := range h.data[m] {
		if exp, ok := r[field].(float64); ok && exp < float64(before.UnixMilli()) {
			n++
			continue
		}
		rows = append(rows, r)
	}
	h.data[m] = rows
	return n, nil
}

const origin = "https://app.example.com"

func testEngine(t *testing.T) (*Engine, *fakeHost) {
	t.Helper()
	h := newFakeHost()
	e, err := New(Config{
		BaseURL: origin, Secret: strings.Repeat("s", 32),
		TrustedOrigins: []string{origin}, EmailPassword: true,
	}, h)
	if err != nil {
		t.Fatal(err)
	}
	return e, h
}

func post(e *Engine, path, body, cookie string) Response {
	return e.Handle(context.Background(), Request{
		Method: "POST", URL: origin + path, Body: body,
		Headers: map[string]string{"origin": origin, "cookie": cookie, "content-type": "application/json"},
	})
}

func get(e *Engine, path, cookie string) Response {
	return e.Handle(context.Background(), Request{Method: "GET", URL: origin + path, Headers: map[string]string{"cookie": cookie}})
}

func sessionCookie(t *testing.T, r Response) string {
	t.Helper()
	sc := r.Headers["set-cookie"]
	if sc == "" {
		t.Fatalf("no cookie set: %d %s", r.Status, r.Body)
	}
	return strings.SplitN(sc, ";", 2)[0]
}

func TestConfigFailsClosed(t *testing.T) {
	h := newFakeHost()
	cases := []Config{
		{Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}},
		{BaseURL: origin, Secret: "short", TrustedOrigins: []string{origin}},
		{BaseURL: origin, Secret: strings.Repeat("s", 32)},
		{BaseURL: "not a url", Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}},
	}
	for i, c := range cases {
		if _, err := New(c, h); err == nil {
			t.Errorf("case %d: expected a configuration error", i)
		}
	}
}

func TestSignUpSessionSignOut(t *testing.T) {
	e, h := testEngine(t)
	r := post(e, "/api/auth/sign-up/email", `{"email":"Ada@Example.com","password":"correct horse","name":"Ada"}`, "")
	if r.Status != 200 {
		t.Fatalf("sign-up: %d %s", r.Status, r.Body)
	}
	c := sessionCookie(t, r)
	if !strings.HasPrefix(c, "__Host-kingsauth.session=") {
		t.Fatalf("expected __Host- cookie on https, got %s", c)
	}
	if !strings.Contains(r.Headers["set-cookie"], "HttpOnly") || !strings.Contains(r.Headers["set-cookie"], "Secure") {
		t.Fatal("cookie must be HttpOnly and Secure")
	}
	// The stored session holds a hash, never the token.
	token := strings.SplitN(c, "=", 2)[1]
	for _, s := range h.data["session"] {
		if s["tokenHash"] == token {
			t.Fatal("raw token stored")
		}
	}
	r = get(e, "/api/auth/session", c)
	var body struct {
		User map[string]any `json:"user"`
	}
	_ = json.Unmarshal([]byte(r.Body), &body)
	if body.User["email"] != "ada@example.com" {
		t.Fatalf("session user: %s", r.Body)
	}
	if r = post(e, "/api/auth/sign-out", "", c); r.Status != 200 {
		t.Fatalf("sign-out: %d", r.Status)
	}
	r = get(e, "/api/auth/session", c)
	if !strings.Contains(r.Body, `"user":null`) {
		t.Fatalf("session should be gone: %s", r.Body)
	}
}

func TestSignInDoesNotRevealAccounts(t *testing.T) {
	e, _ := testEngine(t)
	post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	wrong := post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"nope nope"}`, "")
	missing := post(e, "/api/auth/sign-in/email", `{"email":"nobody@example.com","password":"nope nope"}`, "")
	if wrong.Status != 401 || missing.Status != 401 || wrong.Body != missing.Body {
		t.Fatalf("responses differ: %s / %s", wrong.Body, missing.Body)
	}
	ok := post(e, "/api/auth/sign-in/email", `{"email":"ada@example.com","password":"correct horse"}`, "")
	if ok.Status != 200 {
		t.Fatalf("sign-in: %d %s", ok.Status, ok.Body)
	}
}

func TestUntrustedOriginRejected(t *testing.T) {
	e, _ := testEngine(t)
	r := e.Handle(context.Background(), Request{
		Method: "POST", URL: origin + "/api/auth/sign-in/email",
		Headers: map[string]string{"origin": "https://evil.example"}, Body: `{}`,
	})
	if r.Status != 403 {
		t.Fatalf("expected 403, got %d", r.Status)
	}
}

func TestSessionExpiresWhenIdle(t *testing.T) {
	e, h := testEngine(t)
	c := sessionCookie(t, post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, ""))
	h.now = h.now.Add(8 * 24 * time.Hour)
	r := get(e, "/api/auth/session", c)
	if !strings.Contains(r.Body, `"user":null`) || len(h.data["session"]) != 0 {
		t.Fatalf("idle session should be removed: %s", r.Body)
	}
}

func FuzzHandleNeverPanics(f *testing.F) {
	f.Add("POST", "/api/auth/sign-in/email", `{"email":"a@b.c","password":"x"}`, "kingsauth.session=abc")
	f.Add("GET", "/api/auth/session", "", "")
	f.Fuzz(func(t *testing.T, method, path, body, cookie string) {
		e, _ := testEngine(t)
		r := e.Handle(context.Background(), Request{Method: method, URL: origin + path, Body: body,
			Headers: map[string]string{"origin": origin, "cookie": cookie}})
		if r.Status == 500 && strings.Contains(r.Body, "internal_error") {
			t.Fatalf("engine panicked on %q %q", method, path)
		}
	})
}

// fakePasswords is fast and deterministic per salt; real hosts use argon2id.
type fakePasswords struct{}

func (fakePasswords) Hash(_ context.Context, pw string) (string, error) {
	salt := make([]byte, 8)
	_, _ = rand.Read(salt)
	sum := sha256.Sum256(append(salt, pw...))
	return "$fake$" + hex.EncodeToString(salt) + "$" + hex.EncodeToString(sum[:]), nil
}

func (fakePasswords) Verify(_ context.Context, hash, pw string) (hostapi.VerifyResult, error) {
	parts := strings.Split(hash, "$")
	if len(parts) != 4 {
		return hostapi.VerifyResult{}, nil
	}
	salt, _ := hex.DecodeString(parts[2])
	sum := sha256.Sum256(append(salt, pw...))
	return hostapi.VerifyResult{Match: subtle.ConstantTimeCompare([]byte(hex.EncodeToString(sum[:])), []byte(parts[3])) == 1}, nil
}
