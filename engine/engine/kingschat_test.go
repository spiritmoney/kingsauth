package engine

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"
	"time"
)

func rows(h *fakeHost, model string) []map[string]any {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []map[string]any
	for _, r := range h.data[model] {
		out = append(out, r)
	}
	return out
}

func TestKingsChatStartBuildsLoginURLAndStateCookie(t *testing.T) {
	e, h, _ := kcEngine(t, "")
	state, r := begin(t, e, "?forceLogin=true&callbackURL=/dashboard")
	loc, _ := url.Parse(r.Headers["location"])
	if loc.Host != "accounts.example.test" || loc.Path != "/login" {
		t.Fatalf("login URL: %s", r.Headers["location"])
	}
	q := loc.Query()
	if q.Get("clientId") != kcClient || q.Get("origin") != state || q.Get("forceLogin") != "true" {
		t.Fatalf("query: %v", q)
	}
	c := r.Cookies[0]
	for _, want := range []string{"__Secure-kingsauth.kc_state=", "Path=/api/auth/callback/kingschat", "HttpOnly", "SameSite=None", "Secure", "Max-Age=600"} {
		if !strings.Contains(c, want) {
			t.Errorf("state cookie lacks %q: %s", want, c)
		}
	}
	// Only a hash of the state is stored.
	for _, v := range rows(h, "verification") {
		if strings.Contains(toJSON(v), state) {
			t.Fatal("stored verification holds the raw state")
		}
	}
	// No forceLogin unless asked for.
	_, r2 := begin(t, e, "")
	if strings.Contains(r2.Headers["location"], "forceLogin") {
		t.Fatal("forceLogin leaked into a plain sign-in")
	}
}

func TestKingsChatLoginPathIsConfigurable(t *testing.T) {
	h := newFakeHost()
	e, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		KingsChat: &KingsChatConfig{ClientID: "c", LoginPath: "/log-in"}}, h)
	if err != nil {
		t.Fatal(err)
	}
	r := get(e, "/api/auth/sign-in/kingschat", "")
	if !strings.HasPrefix(r.Headers["location"], "https://accounts.kingschat.online/log-in?") {
		t.Fatalf("got %s", r.Headers["location"])
	}
}

func toJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func TestKingsChatSignInEndToEnd(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	state, _ := begin(t, e, "?callbackURL=/dashboard")
	code := kc.newCode("kc-user-1")
	r := callback(e, code, state, state)
	if r.Status != 302 || r.Headers["location"] != "/dashboard" {
		t.Fatalf("callback: %d %s %v", r.Status, r.Body, r.Headers)
	}
	if len(r.Cookies) != 2 || !strings.HasPrefix(r.Cookies[0], "__Host-kingsauth.session=") ||
		!strings.Contains(r.Cookies[1], "kc_state=;") || !strings.Contains(r.Cookies[1], "Max-Age=0") {
		t.Fatalf("cookies: %v", r.Cookies)
	}
	s := get(e, "/api/auth/session", strings.SplitN(r.Cookies[0], ";", 2)[0])
	if !strings.Contains(s.Body, `"user"`) || strings.Contains(s.Body, `"user":null`) {
		t.Fatalf("session: %s", s.Body)
	}
	if len(rows(h, "user")) != 1 || len(rows(h, "account")) != 1 {
		t.Fatal("expected one user and one account")
	}
	// The state is spent.
	if got := errCode(t, callback(e, kc.newCode("kc-user-1"), state, state)); got != "kingschat_state_mismatch" {
		t.Fatalf("reused state: %s", got)
	}
	// Signing in again finds the same user.
	signIn(t, e, kc, "kc-user-1")
	if len(rows(h, "user")) != 1 {
		t.Fatal("second sign-in created another user")
	}
}

func TestKingsChatTokensAreEncryptedAndNeverSent(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	var all []Response
	state, start := begin(t, e, "")
	all = append(all, start)
	cb := callback(e, kc.newCode("kc-user-1"), state, state)
	all = append(all, cb, get(e, "/api/auth/session", strings.SplitN(cb.Cookies[0], ";", 2)[0]))
	mobile := e.Handle(t.Context(), Request{Method: "POST", URL: origin + "/api/auth/kingschat/code",
		Body: `{"code":"` + kc.newCode("kc-user-2") + `"}`, Headers: map[string]string{}})
	all = append(all, mobile)
	kc.mu.Lock()
	issued := append([]string(nil), kc.issued...)
	kc.mu.Unlock()
	if len(issued) < 4 {
		t.Fatalf("expected tokens to be issued, got %d", len(issued))
	}
	for _, r := range all {
		blob := toJSON(r)
		for _, tok := range issued {
			if strings.Contains(blob, tok) {
				t.Fatalf("a KingsChat token reached the client: %s", blob)
			}
		}
	}
	for _, a := range rows(h, "account") {
		for _, field := range []string{"accessToken", "refreshToken"} {
			v, _ := a[field].(string)
			if !strings.HasPrefix(v, "v1.") {
				t.Fatalf("%s is not sealed: %q", field, v)
			}
			for _, tok := range issued {
				if strings.Contains(v, tok) {
					t.Fatalf("%s holds the plain token", field)
				}
			}
		}
	}
	for _, l := range h.logs {
		for _, tok := range issued {
			if strings.Contains(l, tok) {
				t.Fatal("a token was logged")
			}
		}
	}
	// A sealed value does not open anywhere but where it was made.
	a := rows(h, "account")[0]
	if _, err := e.open(a["refreshToken"].(string), "kingschat:someone-else:refresh"); err == nil {
		t.Fatal("sealed token opened under the wrong context")
	}
}

func TestKingsChatRedirectTestIsRejectedClearly(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	r := callback(e, "", "kingschat-redirect-url-test", "")
	if r.Status != 400 || errCode(t, r) != "kingschat_redirect_test" {
		t.Fatalf("got %d %s", r.Status, r.Body)
	}
	if _, _, tokens := kc.counts(); tokens != 0 || len(rows(h, "user")) != 0 {
		t.Fatal("the portal test must not reach KingsChat or create anything")
	}
	// With a code too, still the same answer.
	if errCode(t, callback(e, "abc", "kingschat-redirect-url-test", "")) != "kingschat_redirect_test" {
		t.Fatal("test origin with a code was not recognised")
	}
}

func TestKingsChatStateChecks(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	state, _ := begin(t, e, "")
	cases := []struct {
		name, code, origin, cookie, want string
	}{
		{"no cookie", "c", state, "", "kingschat_state_mismatch"},
		{"other cookie", "c", state, "someoneelse", "kingschat_state_mismatch"},
		{"unknown state", "c", "forged", "forged", "kingschat_state_mismatch"},
		{"missing code", "", state, state, "kingschat_bad_callback"},
		{"missing origin", "c", "", state, "kingschat_bad_callback"},
	}
	for _, c := range cases {
		r := callback(e, c.code, c.origin, c.cookie)
		if r.Status != 400 || errCode(t, r) != c.want {
			t.Errorf("%s: %d %s", c.name, r.Status, r.Body)
		}
		if len(r.Cookies) == 0 || !strings.Contains(r.Cookies[len(r.Cookies)-1], "Max-Age=0") {
			t.Errorf("%s: state cookie not cleared", c.name)
		}
	}
	if _, _, tokens := kc.counts(); tokens != 0 {
		t.Fatal("KingsChat was called for a bad state")
	}
	// Expired.
	h.advance(10*time.Minute + time.Second)
	if got := errCode(t, callback(e, kc.newCode("u"), state, state)); got != "kingschat_state_expired" {
		t.Fatalf("expired: %s", got)
	}
	if _, _, tokens := kc.counts(); tokens != 0 {
		t.Fatal("KingsChat was called for an expired state")
	}
}

func TestKingsChatReturnToCannotLeaveTheApp(t *testing.T) {
	e, _, kc := kcEngine(t, "")
	for q, want := range map[string]string{
		"":                                                  "/",
		"?callbackURL=/a/b%3Fc%3D1":                         "/a/b?c=1",
		"?callbackURL=//evil.example":                       "/",
		"?callbackURL=https://evil.example/x":               "/",
		"?callbackURL=/%5Cevil.example":                     "/",
		"?callbackURL=https://app.example.com/ok":           "https://app.example.com/ok",
		"?callbackURL=javascript:alert(1)":                  "/",
		"?callbackURL=https://app.example.com@evil.example": "/",
	} {
		state, _ := begin(t, e, q)
		r := callback(e, kc.newCode("u"), state, state)
		if r.Headers["location"] != want {
			t.Errorf("%q -> %q, want %q", q, r.Headers["location"], want)
		}
	}
}

func TestKingsChatVerificationRejectsBadTokens(t *testing.T) {
	cases := []struct {
		name string
		mod  func(kc *fakeKC)
	}{
		{"wrong issuer", func(kc *fakeKC) { kc.claimsMod = func(c map[string]any) { c["iss"] = "someone-else" } }},
		{"other app", func(kc *fakeKC) { kc.claimsMod = func(c map[string]any) { c["acid"] = "client-999" } }},
		{"expired in milliseconds", func(kc *fakeKC) {
			kc.claimsMod = func(c map[string]any) { c["exp"] = kc.host.Now().Add(-time.Second).UnixMilli() }
		}},
		{"exp written in seconds", func(kc *fakeKC) {
			kc.claimsMod = func(c map[string]any) { c["exp"] = kc.host.Now().Add(time.Hour).Unix() }
		}},
		{"no exp", func(kc *fakeKC) { kc.claimsMod = func(c map[string]any) { delete(c, "exp") } }},
		{"no sub", func(kc *fakeKC) { kc.claimsMod = func(c map[string]any) { delete(c, "sub") } }},
		{"alg none", func(kc *fakeKC) { kc.headerMod = func(h map[string]any) { h["alg"] = "none" } }},
		{"alg HS256", func(kc *fakeKC) { kc.headerMod = func(h map[string]any) { h["alg"] = "HS256" } }},
		{"no kid", func(kc *fakeKC) { kc.headerMod = func(h map[string]any) { delete(h, "kid") } }},
		{"signed with another key", func(kc *fakeKC) { kc.signWith = newTestKey(kc.t, "key-1") }}, // same kid, different key
		{"unknown kid", func(kc *fakeKC) { kc.signWith = newTestKey(kc.t, "ghost") }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e, h, kc := kcEngine(t, "")
			kc.set(func() { c.mod(kc) })
			r := signIn(t, e, kc, "u")
			if r.Status != 401 || errCode(t, r) != "kingschat_token_invalid" {
				t.Fatalf("got %d %s", r.Status, r.Body)
			}
			if len(rows(h, "user")) != 0 || len(rows(h, "session")) != 0 {
				t.Fatal("a rejected token created a user or session")
			}
		})
	}
}

func TestKingsChatIgnoresAudience(t *testing.T) {
	e, _, kc := kcEngine(t, "")
	kc.set(func() { kc.claimsMod = func(c map[string]any) { c["aud"] = []string{"anything", "else"} } })
	if r := signIn(t, e, kc, "u"); r.Status != 302 {
		t.Fatalf("aud must not matter: %d %s", r.Status, r.Body)
	}
}

func TestKingsChatCertificateCache(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	signIn(t, e, kc, "u")
	signIn(t, e, kc, "u")
	if certs, _, _ := kc.counts(); certs != 1 {
		t.Fatalf("certificates should be cached, fetched %d times", certs)
	}
	h.advance(24*time.Hour + time.Minute)
	signIn(t, e, kc, "u")
	if certs, _, _ := kc.counts(); certs != 2 {
		t.Fatalf("cache should expire after 24 hours, fetched %d times", certs)
	}
}

func TestKingsChatKeyRotationRefetchesOnce(t *testing.T) {
	e, _, kc := kcEngine(t, "")
	signIn(t, e, kc, "u") // caches key-1
	next := newTestKey(t, "key-2")
	kc.set(func() { kc.keys = []testKey{next}; kc.signWith = next })
	if r := signIn(t, e, kc, "u"); r.Status != 302 {
		t.Fatalf("rotation not picked up: %d %s", r.Status, r.Body)
	}
	if certs, _, _ := kc.counts(); certs != 2 {
		t.Fatalf("expected exactly one refetch, fetched %d times", certs)
	}
	// A key that is still unknown after the refetch stops there.
	kc.set(func() { kc.signWith = newTestKey(t, "ghost") })
	if errCode(t, signIn(t, e, kc, "u")) != "kingschat_token_invalid" {
		t.Fatal("ghost key accepted")
	}
	if certs, _, _ := kc.counts(); certs != 3 {
		t.Fatalf("expected one refetch for the unknown key, total %d", certs)
	}
}

func TestKingsChatExchangeErrors(t *testing.T) {
	t.Run("invalid client", func(t *testing.T) {
		e, _, kc := kcEngine(t, "")
		kc.set(func() { kc.clientID = "someone-else" }) // the fake no longer recognises our ID
		r := signIn(t, e, kc, "u")
		if r.Status != 500 || errCode(t, r) != "kingschat_invalid_client" {
			t.Fatalf("%d %s", r.Status, r.Body)
		}
	})
	t.Run("rejected code shows KingsChat's message", func(t *testing.T) {
		e, _, kc := kcEngine(t, "")
		state, _ := begin(t, e, "")
		r := callback(e, "never-issued", state, state)
		if r.Status != 401 || errCode(t, r) != "kingschat_code_rejected" || !strings.Contains(r.Body, "That sign-in code has expired.") {
			t.Fatalf("%d %s", r.Status, r.Body)
		}
		_ = kc
	})
	t.Run("code used twice", func(t *testing.T) {
		e, _, kc := kcEngine(t, "")
		code := kc.newCode("u")
		s1, _ := begin(t, e, "")
		if callback(e, code, s1, s1).Status != 302 {
			t.Fatal("first use failed")
		}
		s2, _ := begin(t, e, "")
		if errCode(t, callback(e, code, s2, s2)) != "kingschat_code_rejected" {
			t.Fatal("a used code was accepted")
		}
	})
	t.Run("server error", func(t *testing.T) {
		e, _, kc := kcEngine(t, "")
		kc.set(func() { kc.tokenStatus, kc.tokenBody = 500, `oops` })
		r := signIn(t, e, kc, "u")
		if r.Status != 502 || errCode(t, r) != "kingschat_unavailable" {
			t.Fatalf("%d %s", r.Status, r.Body)
		}
	})
	t.Run("unreadable success", func(t *testing.T) {
		e, _, kc := kcEngine(t, "")
		kc.set(func() { kc.tokenStatus, kc.tokenBody = 200, `{"nope":true}` })
		if errCode(t, signIn(t, e, kc, "u")) != "kingschat_bad_response" {
			t.Fatal("expected bad_response")
		}
	})
	t.Run("no refresh token", func(t *testing.T) {
		e, _, kc := kcEngine(t, "")
		kc.set(func() { kc.omitRefresh = true })
		if errCode(t, signIn(t, e, kc, "u")) != "kingschat_bad_response" {
			t.Fatal("expected bad_response")
		}
	})
	t.Run("unreachable", func(t *testing.T) {
		e, _, kc := kcEngine(t, "")
		state, _ := begin(t, e, "")
		code := kc.newCode("u")
		kc.srv.Close()
		r := callback(e, code, state, state)
		if r.Status != 502 || errCode(t, r) != "kingschat_unavailable" {
			t.Fatalf("%d %s", r.Status, r.Body)
		}
	})
}

func TestKingsChatWithoutAPIKeySkipsProfile(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	signIn(t, e, kc, "u")
	if _, profiles, _ := kc.counts(); profiles != 0 {
		t.Fatal("the profile was read without an API key")
	}
	u := rows(h, "user")[0]
	if u["name"] != "" || u["email"] != nil {
		t.Fatalf("user should have no profile data: %v", u)
	}
}

func TestKingsChatProfile(t *testing.T) {
	profile := func(email string, verified bool) string {
		return toJSON(map[string]any{"profile": map[string]any{
			"id": "u", "name": "Ada Obi", "username": "ada", "email": email, "phone_number": "+2340000",
			"avatar": "https://img.example/ada.png", "is_email_verified": verified,
		}})
	}
	t.Run("verified email is kept", func(t *testing.T) {
		e, h, kc := kcEngine(t, "api-key-1")
		kc.set(func() { kc.profileBody = profile("Ada@Example.com", true) })
		signIn(t, e, kc, "u")
		u := rows(h, "user")[0]
		if u["email"] != "ada@example.com" || u["emailVerified"] != true || u["name"] != "Ada Obi" || u["image"] != "https://img.example/ada.png" {
			t.Fatalf("%v", u)
		}
		kc.mu.Lock()
		defer kc.mu.Unlock()
		if kc.profileHdr.Get("api-key") != "api-key-1" || !strings.HasPrefix(kc.profileHdr.Get("Authorization"), "Bearer ") {
			t.Fatalf("headers: %v", kc.profileHdr)
		}
	})
	t.Run("unverified email is not stored", func(t *testing.T) {
		e, h, kc := kcEngine(t, "api-key-1")
		kc.set(func() { kc.profileBody = profile("ada@example.com", false) })
		signIn(t, e, kc, "u")
		u := rows(h, "user")[0]
		if u["email"] != nil || u["emailVerified"] != false || u["name"] != "Ada Obi" {
			t.Fatalf("%v", u)
		}
		// So it cannot be used to squat the address.
		if r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, ""); r.Status != 200 || len(rows(h, "user")) != 2 {
			t.Fatalf("the real owner could not sign up: %d %s", r.Status, r.Body)
		}
	})
	t.Run("never linked by email alone", func(t *testing.T) {
		e, h, kc := kcEngine(t, "api-key-1")
		post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse","name":"Ada"}`, "")
		kc.set(func() { kc.profileBody = profile("ada@example.com", true) })
		r := signIn(t, e, kc, "u")
		if r.Status != 302 {
			t.Fatalf("%d %s", r.Status, r.Body)
		}
		us := rows(h, "user")
		if len(us) != 2 {
			t.Fatalf("expected a separate user, have %d", len(us))
		}
		if us[1]["email"] != nil || us[1]["emailVerified"] != false {
			t.Fatalf("the new user must not take the existing email: %v", us[1])
		}
		for _, a := range rows(h, "account") {
			if a["providerId"] == "kingschat" && a["userId"] == us[0]["id"] {
				t.Fatal("KingsChat was linked to the email user")
			}
		}
	})
	t.Run("project cannot access profile", func(t *testing.T) {
		e, h, kc := kcEngine(t, "api-key-1")
		kc.set(func() { kc.profileStatus, kc.profileBody = 403, `{"code":"project_cannot_access_profile"}` })
		if r := signIn(t, e, kc, "u"); r.Status != 302 {
			t.Fatalf("sign-in must continue: %d %s", r.Status, r.Body)
		}
		logged := false
		for _, l := range h.logs {
			logged = logged || strings.Contains(l, "cannot read profiles")
		}
		if !logged {
			t.Fatal("the refusal was not logged")
		}
		if rows(h, "user")[0]["name"] != "" {
			t.Fatal("expected no profile data")
		}
	})
	t.Run("profile updates on the next sign-in", func(t *testing.T) {
		e, h, kc := kcEngine(t, "api-key-1")
		kc.set(func() { kc.profileBody = profile("", false) })
		signIn(t, e, kc, "u")
		kc.set(func() { kc.profileBody = strings.ReplaceAll(profile("", false), "Ada Obi", "Ada Okafor") })
		signIn(t, e, kc, "u")
		if us := rows(h, "user"); len(us) != 1 || us[0]["name"] != "Ada Okafor" {
			t.Fatalf("%v", us)
		}
	})
}

func TestKingsChatRefresh(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	signIn(t, e, kc, "u")
	userID := rows(h, "user")[0]["id"].(string)
	ctx := t.Context()

	first, err := e.KingsChatAccessToken(ctx, userID)
	if err != nil || first == "" {
		t.Fatalf("%v", err)
	}
	if _, _, tokens := kc.counts(); tokens != 1 {
		t.Fatalf("a fresh token must not be refreshed (%d token calls)", tokens)
	}
	h.advance(61 * time.Minute)
	second, err := e.KingsChatAccessToken(ctx, userID)
	if err != nil || second == first {
		t.Fatalf("expected a new token: %v", err)
	}
	// The replacement refresh token is the one stored, so a second refresh
	// works even though KingsChat retired the first.
	h.advance(61 * time.Minute)
	if third, err := e.KingsChatAccessToken(ctx, userID); err != nil || third == second {
		t.Fatalf("second refresh failed: %v", err)
	}
	// If KingsChat keeps the same refresh token and omits it, ours stays.
	kc.set(func() { kc.omitRefresh, kc.rotateRefresh = true, false })
	h.advance(61 * time.Minute)
	if _, err := e.KingsChatAccessToken(ctx, userID); err != nil {
		t.Fatalf("refresh with no new refresh token: %v", err)
	}
	h.advance(61 * time.Minute)
	if _, err := e.KingsChatAccessToken(ctx, userID); err != nil {
		t.Fatalf("the old refresh token should have been kept: %v", err)
	}
}

func TestKingsChatRefreshFailures(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	if _, err := e.KingsChatAccessToken(t.Context(), "nobody"); err != ErrNoKingsChatAccount {
		t.Fatalf("got %v", err)
	}
	signIn(t, e, kc, "u")
	userID := rows(h, "user")[0]["id"].(string)
	kc.set(func() { kc.refreshes = map[string]string{} }) // KingsChat forgot the session
	h.advance(2 * time.Hour)
	_, err := e.KingsChatAccessToken(t.Context(), userID)
	if ae, ok := err.(*apiError); !ok || ae.code != "kingschat_reauth_required" {
		t.Fatalf("got %v", err)
	}
}

func TestKingsChatMobileCode(t *testing.T) {
	e, h, kc := kcEngine(t, "")
	send := func(body, originHdr string) Response {
		hd := map[string]string{"content-type": "application/json"}
		if originHdr != "" {
			hd["origin"] = originHdr
		}
		return e.Handle(t.Context(), Request{Method: "POST", URL: origin + "/api/auth/kingschat/code", Body: body, Headers: hd})
	}
	r := send(`{"code":"`+kc.newCode("m1")+`"}`, "")
	if r.Status != 200 || len(r.Cookies) != 1 || !strings.Contains(r.Body, `"user"`) {
		t.Fatalf("native app: %d %s", r.Status, r.Body)
	}
	if r := send(`{"code":"`+kc.newCode("m2")+`"}`, origin); r.Status != 200 {
		t.Fatalf("trusted origin: %d %s", r.Status, r.Body)
	}
	if r := send(`{"code":"`+kc.newCode("m3")+`"}`, "https://evil.example"); r.Status != 403 || errCode(t, r) != "origin_not_trusted" {
		t.Fatalf("a browser from another site must be refused: %d %s", r.Status, r.Body)
	}
	for _, bad := range []string{``, `{}`, `{"code":""}`, `{"code":5}`, `not json`} {
		if r := send(bad, ""); r.Status != 400 || errCode(t, r) != "bad_request" {
			t.Errorf("%q: %d %s", bad, r.Status, r.Body)
		}
	}
	if r := send(`{"code":"never-issued"}`, ""); errCode(t, r) != "kingschat_code_rejected" {
		t.Fatalf("%s", r.Body)
	}
	if r := send(`{"code":"`+kc.newCode("m4")+`"}`, ""); r.Status != 200 {
		t.Fatal("a good code after a bad one failed")
	}
	if len(rows(h, "user")) != 3 {
		t.Fatalf("users: %d", len(rows(h, "user")))
	}
}

func TestKingsChatOffByDefault(t *testing.T) {
	e, _ := testEngine(t)
	for _, c := range [][2]string{{"GET", "/api/auth/sign-in/kingschat"}, {"POST", "/api/auth/callback/kingschat"}, {"POST", "/api/auth/kingschat/code"}} {
		r := e.Handle(t.Context(), Request{Method: c[0], URL: origin + c[1], Headers: map[string]string{"origin": origin}})
		if r.Status != 404 {
			t.Errorf("%v: %d", c, r.Status)
		}
	}
}

func TestKingsChatConfigNeedsClientID(t *testing.T) {
	_, err := New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}, KingsChat: &KingsChatConfig{}}, newFakeHost())
	if err == nil || !strings.Contains(err.Error(), "kingschat.clientId") {
		t.Fatalf("got %v", err)
	}
	_, err = New(Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin},
		KingsChat: &KingsChatConfig{ClientID: "c", LoginPath: "login"}}, newFakeHost())
	if err == nil {
		t.Fatal("a login path without a leading slash was accepted")
	}
}

func TestOtherPostsStillNeedATrustedOrigin(t *testing.T) {
	e, _, _ := kcEngine(t, "")
	for _, p := range []string{"/api/auth/sign-out", "/api/auth/sign-in/email"} {
		r := e.Handle(t.Context(), Request{Method: "POST", URL: origin + p, Headers: map[string]string{"origin": "https://accounts.kingschat.online"}})
		if r.Status != 403 {
			t.Errorf("%s: %d", p, r.Status)
		}
	}
}
