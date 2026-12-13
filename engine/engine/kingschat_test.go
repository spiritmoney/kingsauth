package engine

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"
	"time"
)

func toJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func TestKingsChatStart(t *testing.T) {
	e, h, _ := kcEngine(t, "")
	state, r := kcBegin(t, e, "?forceLogin=true&callbackURL=/dashboard")
	loc, _ := url.Parse(r.Headers["location"])
	if loc.Host != "accounts.kc.example" || loc.Path != "/login" {
		t.Fatalf("login URL: %s", r.Headers["location"])
	}
	q := loc.Query()
	if q.Get("clientId") != kcTestClient || q.Get("origin") != state || q.Get("forceLogin") != "true" {
		t.Fatalf("query: %v", q)
	}
	for _, want := range []string{kcStateCookie + "=", "Path=/api/auth/callback/kingschat", "HttpOnly", "SameSite=None", "Secure", "Max-Age=600"} {
		if !strings.Contains(r.Cookies[0], want) {
			t.Errorf("state cookie lacks %q: %s", want, r.Cookies[0])
		}
	}
	for _, v := range tableRows(h, "verification") {
		if strings.Contains(toJSON(v), state) {
			t.Fatal("the raw state was stored")
		}
	}
	if _, r2 := kcBegin(t, e, ""); strings.Contains(r2.Headers["location"], "forceLogin") {
		t.Fatal("forceLogin was added without being asked for")
	}
	if r := get(e, "/api/auth/sign-in/kingschat?callbackURL=https://evil.example", ""); r.Status != 400 || kcErrorOf(t, r) != "invalid_callback_url" {
		t.Fatalf("an outside callbackURL was accepted: %d %s", r.Status, r.Body)
	}
}

func TestKingsChatLoginPathIsConfigurable(t *testing.T) {
	e, _, _ := kcEngineWith(t, "", func(c *Config) { c.KingsChat.LoginPath = "/log-in" })
	if r := get(e, "/api/auth/sign-in/kingschat", ""); !strings.HasPrefix(r.Headers["location"], "https://accounts.kc.example/log-in?") {
		t.Fatalf("got %s", r.Headers["location"])
	}
}

func TestKingsChatSignInEndToEnd(t *testing.T) {
	e, h, k := kcEngine(t, "")
	state, _ := kcBegin(t, e, "?callbackURL=/dashboard")
	r := kcCallback(e, k.newCode("kc-1"), state, state)
	if r.Status != 302 || r.Headers["location"] != "/dashboard" {
		t.Fatalf("callback: %d %v %s", r.Status, r.Headers, r.Body)
	}
	session := cookieFrom(r, "__Host-kingsauth.session")
	if session == "" || !strings.Contains(strings.Join(r.Cookies, ""), kcStateCookie+"=; ") {
		t.Fatalf("expected a session cookie and a cleared state cookie: %v %v", r.Headers, r.Cookies)
	}
	if body := get(e, "/api/auth/session", session).Body; strings.Contains(body, `"user":null`) || !strings.Contains(body, `"user"`) {
		t.Fatalf("session: %s", body)
	}
	if len(tableRows(h, "user")) != 1 || len(tableRows(h, "account")) != 1 {
		t.Fatal("expected one user and one account")
	}
	if got := kcErrorOf(t, kcCallback(e, k.newCode("kc-1"), state, state)); got != "state_mismatch" {
		t.Fatalf("a used state was accepted: %s", got)
	}
	kcSignIn(t, e, k, "kc-1")
	if len(tableRows(h, "user")) != 1 {
		t.Fatal("a second sign-in made another user")
	}
	var created int
	for _, a := range tableRows(h, "audit_event") {
		if a["type"] == "user.created" {
			created++
		}
	}
	if created != 1 {
		t.Fatalf("user.created audited %d times", created)
	}
}

func TestKingsChatTokensAreEncryptedAndNeverSent(t *testing.T) {
	e, h, k := kcEngine(t, "")
	state, start := kcBegin(t, e, "")
	cb := kcCallback(e, k.newCode("kc-1"), state, state)
	sess := get(e, "/api/auth/session", cookieFrom(cb, "__Host-kingsauth.session"))
	mobile := e.Handle(context.Background(), Request{Method: "POST", URL: origin + "/api/auth/kingschat/code",
		Body: `{"code":"` + k.newCode("kc-2") + `"}`, Headers: map[string]string{}})
	if mobile.Status != 200 {
		t.Fatalf("mobile: %d %s", mobile.Status, mobile.Body)
	}
	k.mu.Lock()
	issued := append([]string(nil), k.issued...)
	k.mu.Unlock()
	if len(issued) != 4 {
		t.Fatalf("expected 4 tokens issued, got %d", len(issued))
	}
	for _, r := range []Response{start, cb, sess, mobile} {
		for _, tok := range issued {
			if strings.Contains(toJSON(r), tok) {
				t.Fatal("a KingsChat token reached the client")
			}
		}
	}
	for _, a := range tableRows(h, "account") {
		for _, f := range []string{"accessToken", "refreshToken"} {
			v, _ := a[f].(string)
			if !strings.HasPrefix(v, "v1.") {
				t.Fatalf("%s is not sealed: %q", f, v)
			}
			for _, tok := range issued {
				if strings.Contains(v, tok) {
					t.Fatalf("%s holds the plain token", f)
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
	a := tableRows(h, "account")[0]
	if _, err := e.open(a["refreshToken"].(string), "kingschat:someone-else:refresh"); err == nil {
		t.Fatal("a sealed token opened under the wrong binding")
	}
}

func TestKingsChatRedirectTest(t *testing.T) {
	e, h, k := kcEngine(t, "")
	for _, code := range []string{"", "abc"} {
		r := kcCallback(e, code, "kingschat-redirect-url-test", "")
		if r.Status != 400 || kcErrorOf(t, r) != "kingschat_redirect_test" {
			t.Fatalf("got %d %s", r.Status, r.Body)
		}
	}
	if _, _, tokens := k.counts(); tokens != 0 || len(tableRows(h, "user")) != 0 {
		t.Fatal("the portal test must not reach KingsChat or create anything")
	}
}

func TestKingsChatStateChecks(t *testing.T) {
	e, h, k := kcEngine(t, "")
	state, _ := kcBegin(t, e, "")
	for _, c := range []struct{ name, code, origin, cookie, want string }{
		{"no cookie", "c", state, "", "state_mismatch"},
		{"other cookie", "c", state, "other", "state_mismatch"},
		{"unknown state", "c", "forged", "forged", "state_mismatch"},
		{"missing code", "", state, state, "kingschat_bad_callback"},
		{"missing origin", "c", "", state, "kingschat_bad_callback"},
	} {
		r := kcCallback(e, c.code, c.origin, c.cookie)
		if r.Status != 400 || kcErrorOf(t, r) != c.want {
			t.Errorf("%s: %d %s", c.name, r.Status, r.Body)
		}
		if !strings.Contains(strings.Join(r.Cookies, ""), "Max-Age=0") {
			t.Errorf("%s: the state cookie was not cleared", c.name)
		}
	}
	h.now = h.now.Add(10*time.Minute + time.Second)
	if got := kcErrorOf(t, kcCallback(e, k.newCode("u"), state, state)); got != "state_mismatch" {
		t.Fatalf("expired: %s", got)
	}
	if _, _, tokens := k.counts(); tokens != 0 {
		t.Fatal("KingsChat was called for a bad state")
	}
}

func TestKingsChatOnlyTheCallbackSkipsTheOriginCheck(t *testing.T) {
	e, _, _ := kcEngine(t, "")
	for _, p := range []string{"/api/auth/sign-out", "/api/auth/sign-in/email"} {
		if r := e.Handle(context.Background(), Request{Method: "POST", URL: origin + p, Headers: map[string]string{"origin": "https://accounts.kingschat.online"}}); r.Status != 403 {
			t.Errorf("%s: %d", p, r.Status)
		}
	}
}

func TestKingsChatErrorsRedirectBack(t *testing.T) {
	e, h, k := kcEngine(t, "")
	state, _ := kcBegin(t, e, "?callbackURL=/done&errorCallbackURL=/oops")
	r := kcCallback(e, "never-issued", state, state)
	if r.Status != 302 || !strings.HasPrefix(r.Headers["location"], "/oops?error=kingschat_code_rejected") {
		t.Fatalf("got %d %v", r.Status, r.Headers)
	}
	if !strings.Contains(strings.Join(r.Cookies, ""), "Max-Age=0") {
		t.Fatal("state cookie not cleared on an error")
	}
	var failures int
	for _, a := range tableRows(h, "audit_event") {
		if a["type"] == "sign_in.failure" {
			failures++
		}
	}
	if failures != 1 {
		t.Fatalf("sign_in.failure audited %d times", failures)
	}
	_ = k
}

func TestKingsChatReturnToCannotLeaveTheApp(t *testing.T) {
	e, _, k := kcEngine(t, "")
	for q, want := range map[string]string{
		"": "/", "?callbackURL=/a/b": "/a/b", "?callbackURL=https://app.example.com/ok": "https://app.example.com/ok",
	} {
		state, _ := kcBegin(t, e, q)
		if r := kcCallback(e, k.newCode("u"), state, state); r.Headers["location"] != want {
			t.Errorf("%q -> %q, want %q", q, r.Headers["location"], want)
		}
	}
	for _, bad := range []string{"//evil.example", "https://evil.example/x", "/\\evil.example", "javascript:alert(1)", "https://app.example.com@evil.example"} {
		if r := get(e, "/api/auth/sign-in/kingschat?callbackURL="+url.QueryEscape(bad), ""); r.Status != 400 {
			t.Errorf("%q was accepted", bad)
		}
	}
}

func TestKingsChatVerificationRejectsBadTokens(t *testing.T) {
	for _, c := range []struct {
		name string
		mod  func(k *fakeKC)
	}{
		{"wrong issuer", func(k *fakeKC) { k.claimsMod = func(c map[string]any) { c["iss"] = "someone-else" } }},
		{"other app", func(k *fakeKC) { k.claimsMod = func(c map[string]any) { c["acid"] = "client-999" } }},
		{"expired (milliseconds)", func(k *fakeKC) {
			k.claimsMod = func(c map[string]any) { c["exp"] = k.host.now.Add(-time.Second).UnixMilli() }
		}},
		{"exp written in seconds", func(k *fakeKC) {
			k.claimsMod = func(c map[string]any) { c["exp"] = k.host.now.Add(time.Hour).Unix() }
		}},
		{"no exp", func(k *fakeKC) { k.claimsMod = func(c map[string]any) { delete(c, "exp") } }},
		{"no sub", func(k *fakeKC) { k.claimsMod = func(c map[string]any) { delete(c, "sub") } }},
		{"alg none", func(k *fakeKC) { k.headerMod = func(h map[string]any) { h["alg"] = "none" } }},
		{"alg HS256", func(k *fakeKC) { k.headerMod = func(h map[string]any) { h["alg"] = "HS256" } }},
		{"no kid", func(k *fakeKC) { k.headerMod = func(h map[string]any) { delete(h, "kid") } }},
		{"signed with another key", func(k *fakeKC) { k.signWith = newKCKey(k.t, "key-1") }},
		{"unknown kid", func(k *fakeKC) { k.signWith = newKCKey(k.t, "ghost") }},
	} {
		t.Run(c.name, func(t *testing.T) {
			e, h, k := kcEngine(t, "")
			k.set(func() { c.mod(k) })
			if got := redirectError(t, kcSignIn(t, e, k, "u")); got != "kingschat_token_invalid" {
				t.Fatalf("got %q", got)
			}
			if len(tableRows(h, "user")) != 0 || len(tableRows(h, "session")) != 0 {
				t.Fatal("a rejected token made a user or a session")
			}
		})
	}
}

func TestKingsChatIgnoresAudience(t *testing.T) {
	e, _, k := kcEngine(t, "")
	k.set(func() { k.claimsMod = func(c map[string]any) { c["aud"] = []string{"anything"} } })
	if r := kcSignIn(t, e, k, "u"); r.Status != 302 || redirectErrorOrEmpty(r) != "" {
		t.Fatalf("aud must not matter: %d %v", r.Status, r.Headers)
	}
}

func redirectErrorOrEmpty(r Response) string {
	u, _ := url.Parse(r.Headers["location"])
	return u.Query().Get("error")
}

func TestKingsChatKeyCache(t *testing.T) {
	e, h, k := kcEngine(t, "")
	kcSignIn(t, e, k, "u")
	kcSignIn(t, e, k, "u")
	if certs, _, _ := k.counts(); certs != 1 {
		t.Fatalf("keys should be cached, fetched %d times", certs)
	}
	h.now = h.now.Add(24*time.Hour + time.Minute)
	kcSignIn(t, e, k, "u")
	if certs, _, _ := k.counts(); certs != 2 {
		t.Fatalf("the cache should end after 24 hours, fetched %d times", certs)
	}
}

func TestKingsChatKeyRotationRefetchesOnce(t *testing.T) {
	e, _, k := kcEngine(t, "")
	kcSignIn(t, e, k, "u")
	next := newKCKey(t, "key-2")
	k.set(func() { k.keys, k.signWith = []kcKeyPair{next}, next })
	if redirectErrorOrEmpty(kcSignIn(t, e, k, "u")) != "" {
		t.Fatal("a rotated key was not picked up")
	}
	if certs, _, _ := k.counts(); certs != 2 {
		t.Fatalf("expected exactly one refetch, fetched %d times", certs)
	}
	k.set(func() { k.signWith = newKCKey(t, "ghost") })
	if redirectError(t, kcSignIn(t, e, k, "u")) != "kingschat_token_invalid" {
		t.Fatal("a key KingsChat does not publish was accepted")
	}
	if certs, _, _ := k.counts(); certs != 3 {
		t.Fatalf("an unknown key id should cause one refetch, total %d", certs)
	}
}

func TestKingsChatExchangeErrors(t *testing.T) {
	t.Run("invalid client", func(t *testing.T) {
		e, _, k := kcEngine(t, "")
		k.set(func() { k.clientID = "someone-else" })
		if got := redirectError(t, kcSignIn(t, e, k, "u")); got != "kingschat_invalid_client" {
			t.Fatal(got)
		}
	})
	t.Run("rejected code keeps KingsChat's message on the mobile route", func(t *testing.T) {
		e, _, _ := kcEngine(t, "")
		r := e.Handle(context.Background(), Request{Method: "POST", URL: origin + "/api/auth/kingschat/code", Body: `{"code":"nope"}`})
		if r.Status != 401 || kcErrorOf(t, r) != "kingschat_code_rejected" || !strings.Contains(r.Body, "That sign-in code has expired.") {
			t.Fatalf("%d %s", r.Status, r.Body)
		}
	})
	t.Run("a used code", func(t *testing.T) {
		e, _, k := kcEngine(t, "")
		code := k.newCode("u")
		s1, _ := kcBegin(t, e, "")
		if kcCallback(e, code, s1, s1).Status != 302 {
			t.Fatal("first use failed")
		}
		s2, _ := kcBegin(t, e, "")
		if got := redirectError(t, kcCallback(e, code, s2, s2)); got != "kingschat_code_rejected" {
			t.Fatal(got)
		}
	})
	for name, c := range map[string]struct {
		set  func(k *fakeKC)
		want string
	}{
		"server error":       {func(k *fakeKC) { k.tokenStatus, k.tokenBody = 500, "oops" }, "kingschat_unavailable"},
		"unreadable success": {func(k *fakeKC) { k.tokenStatus, k.tokenBody = 200, `{"nope":true}` }, "kingschat_bad_response"},
		"no refresh token":   {func(k *fakeKC) { k.omitRefresh = true }, "kingschat_bad_response"},
		"unreachable":        {func(k *fakeKC) { k.down = true }, "kingschat_unavailable"},
	} {
		t.Run(name, func(t *testing.T) {
			e, _, k := kcEngine(t, "")
			state, _ := kcBegin(t, e, "")
			code := k.newCode("u")
			k.set(func() { c.set(k) })
			if got := redirectError(t, kcCallback(e, code, state, state)); got != c.want {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}

func TestKingsChatProfile(t *testing.T) {
	profile := func(email string, verified bool) string {
		return toJSON(map[string]any{"profile": map[string]any{"id": "u", "name": "Ada Obi", "username": "ada", "email": email,
			"phone_number": "+2340000", "avatar": "https://img.example/ada.png", "is_email_verified": verified}})
	}
	t.Run("no API key, no profile call", func(t *testing.T) {
		e, h, k := kcEngine(t, "")
		kcSignIn(t, e, k, "u")
		if _, profiles, _ := k.counts(); profiles != 0 {
			t.Fatal("the profile was read without an API key")
		}
		if u := tableRows(h, "user")[0]; u["email"] != nil || u["name"] != "" {
			t.Fatalf("%v", u)
		}
	})
	t.Run("verified email is kept", func(t *testing.T) {
		e, h, k := kcEngine(t, "api-key-1")
		k.set(func() { k.profileBody = profile("Ada@Example.com", true) })
		kcSignIn(t, e, k, "u")
		u := tableRows(h, "user")[0]
		if u["email"] != "ada@example.com" || u["emailVerified"] != true || u["name"] != "Ada Obi" || u["image"] != "https://img.example/ada.png" {
			t.Fatalf("%v", u)
		}
		k.mu.Lock()
		defer k.mu.Unlock()
		if k.profileHdr["api-key"] != "api-key-1" || !strings.HasPrefix(k.profileHdr["Authorization"], "Bearer ") {
			t.Fatalf("headers: %v", k.profileHdr)
		}
	})
	t.Run("unverified email is not stored", func(t *testing.T) {
		e, h, k := kcEngine(t, "api-key-1")
		k.set(func() { k.profileBody = profile("ada@example.com", false) })
		kcSignIn(t, e, k, "u")
		if u := tableRows(h, "user")[0]; u["email"] != nil || u["emailVerified"] != false || u["name"] != "Ada Obi" {
			t.Fatalf("%v", u)
		}
		// So it cannot be used to take the address from its real owner.
		if r := post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, ""); r.Status != 200 || len(tableRows(h, "user")) != 2 {
			t.Fatalf("the real owner could not sign up: %d %s", r.Status, r.Body)
		}
	})
	t.Run("never linked by email alone", func(t *testing.T) {
		e, h, k := kcEngine(t, "api-key-1")
		post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse","name":"Ada"}`, "")
		k.set(func() { k.profileBody = profile("ada@example.com", true) })
		if got := redirectError(t, kcSignIn(t, e, k, "u")); got != "account_exists" {
			t.Fatalf("got %q", got)
		}
		if len(tableRows(h, "user")) != 1 {
			t.Fatal("a user was made or changed")
		}
		for _, a := range tableRows(h, "account") {
			if a["providerId"] == "kingschat" {
				t.Fatal("KingsChat was linked to the email user")
			}
		}
	})
	t.Run("project cannot access profile", func(t *testing.T) {
		e, h, k := kcEngine(t, "api-key-1")
		k.set(func() { k.profileStatus, k.profileBody = 403, `{"code":"project_cannot_access_profile"}` })
		if r := kcSignIn(t, e, k, "u"); redirectErrorOrEmpty(r) != "" {
			t.Fatalf("sign-in must continue: %v", r.Headers)
		}
		logged := false
		for _, l := range h.logs {
			logged = logged || strings.Contains(l, "does not let this project read profiles")
		}
		if !logged {
			t.Fatal("the refusal was not logged")
		}
	})
	t.Run("the profile updates on the next sign-in", func(t *testing.T) {
		e, h, k := kcEngine(t, "api-key-1")
		k.set(func() { k.profileBody = profile("", false) })
		kcSignIn(t, e, k, "u")
		k.set(func() { k.profileBody = strings.ReplaceAll(profile("", false), "Ada Obi", "Ada Okafor") })
		kcSignIn(t, e, k, "u")
		if us := tableRows(h, "user"); len(us) != 1 || us[0]["name"] != "Ada Okafor" {
			t.Fatalf("%v", us)
		}
	})
}

func TestKingsChatBannedUsersAreRefused(t *testing.T) {
	e, h, k := kcEngine(t, "")
	kcSignIn(t, e, k, "u")
	h.data["user"][0]["bannedAt"] = float64(h.now.UnixMilli())
	if got := redirectError(t, kcSignIn(t, e, k, "u")); got != "user_banned" {
		t.Fatalf("got %q", got)
	}
}

func TestKingsChatRefresh(t *testing.T) {
	e, h, k := kcEngine(t, "")
	kcSignIn(t, e, k, "u")
	uid := tableRows(h, "user")[0]["id"].(string)
	ctx := context.Background()
	first, err := e.KingsChatAccessToken(ctx, uid)
	if err != nil || first == "" {
		t.Fatal(err)
	}
	if _, _, tokens := k.counts(); tokens != 1 {
		t.Fatalf("a fresh token must not be refreshed (%d token calls)", tokens)
	}
	h.now = h.now.Add(61 * time.Minute)
	second, err := e.KingsChatAccessToken(ctx, uid)
	if err != nil || second == first {
		t.Fatalf("expected a new token: %v", err)
	}
	// KingsChat retired the first refresh token; the saved one is the new one.
	h.now = h.now.Add(61 * time.Minute)
	if third, err := e.KingsChatAccessToken(ctx, uid); err != nil || third == second {
		t.Fatalf("second refresh: %v", err)
	}
	// When no new refresh token comes back, the old one stays.
	k.set(func() { k.omitRefresh, k.rotateRefresh = true, false })
	for i := 0; i < 2; i++ {
		h.now = h.now.Add(61 * time.Minute)
		if _, err := e.KingsChatAccessToken(ctx, uid); err != nil {
			t.Fatalf("refresh %d with no new refresh token: %v", i, err)
		}
	}
}

func TestKingsChatRefreshFailures(t *testing.T) {
	e, h, k := kcEngine(t, "")
	if _, err := e.KingsChatAccessToken(context.Background(), "nobody"); err != ErrNoKingsChatAccount {
		t.Fatalf("got %v", err)
	}
	kcSignIn(t, e, k, "u")
	uid := tableRows(h, "user")[0]["id"].(string)
	k.set(func() { k.refreshes = map[string]string{} })
	h.now = h.now.Add(2 * time.Hour)
	_, err := e.KingsChatAccessToken(context.Background(), uid)
	if ke, ok := err.(*KingsChatError); !ok || ke.Code != "kingschat_reauth_required" {
		t.Fatalf("got %v", err)
	}
}

func TestKingsChatMobileCode(t *testing.T) {
	e, h, k := kcEngine(t, "")
	send := func(body, originHdr string) Response {
		hd := map[string]string{"content-type": "application/json"}
		if originHdr != "" {
			hd["origin"] = originHdr
		}
		return e.Handle(context.Background(), Request{Method: "POST", URL: origin + "/api/auth/kingschat/code", Body: body, Headers: hd})
	}
	if r := send(`{"code":"`+k.newCode("m1")+`"}`, ""); r.Status != 200 || r.Headers["set-cookie"] == "" || !strings.Contains(r.Body, `"user"`) {
		t.Fatalf("native app: %d %s", r.Status, r.Body)
	}
	if r := send(`{"code":"`+k.newCode("m2")+`"}`, origin); r.Status != 200 {
		t.Fatalf("trusted origin: %d %s", r.Status, r.Body)
	}
	if r := send(`{"code":"`+k.newCode("m3")+`"}`, "https://evil.example"); r.Status != 403 || kcErrorOf(t, r) != "origin_not_trusted" {
		t.Fatalf("a browser from another site must be refused: %d %s", r.Status, r.Body)
	}
	for _, bad := range []string{``, `{}`, `{"code":""}`, `{"code":5}`, `not json`} {
		if r := send(bad, ""); r.Status != 400 || kcErrorOf(t, r) != "bad_request" {
			t.Errorf("%q: %d %s", bad, r.Status, r.Body)
		}
	}
	if len(tableRows(h, "user")) != 2 {
		t.Fatalf("users: %d", len(tableRows(h, "user")))
	}
}

func TestKingsChatTwoStepApplies(t *testing.T) {
	e, h, k := kcEngine(t, "")
	kcSignIn(t, e, k, "u")
	uid := tableRows(h, "user")[0]["id"].(string)
	e.cfg.TwoFactor.Enabled = true
	h.data["two_factor"] = append(h.data["two_factor"], map[string]any{"id": "tf", "userId": uid, "totpSecret": "x", "totpEnabled": true})
	r := e.Handle(context.Background(), Request{Method: "POST", URL: origin + "/api/auth/kingschat/code", Body: `{"code":"` + k.newCode("u") + `"}`})
	if !strings.Contains(r.Body, `"twoFactorRequired":true`) {
		t.Fatalf("two-step verification was skipped: %d %s", r.Status, r.Body)
	}
}

func TestKingsChatOffByDefault(t *testing.T) {
	e, _ := testEngine(t)
	for _, c := range [][2]string{{"GET", "/api/auth/sign-in/kingschat"}, {"POST", "/api/auth/callback/kingschat"}, {"POST", "/api/auth/kingschat/code"}} {
		if r := e.Handle(context.Background(), Request{Method: c[0], URL: origin + c[1], Headers: map[string]string{"origin": origin}}); r.Status != 404 {
			t.Errorf("%v: %d", c, r.Status)
		}
	}
}

func TestKingsChatConfigChecks(t *testing.T) {
	base := func() Config {
		return Config{BaseURL: origin, Secret: strings.Repeat("s", 32), TrustedOrigins: []string{origin}}
	}
	for name, mod := range map[string]func(*Config){
		"no client ID": func(c *Config) { c.KingsChat = KingsChatConfig{Enabled: true} },
		"login path":   func(c *Config) { c.KingsChat = KingsChatConfig{Enabled: true, ClientID: "c", LoginPath: "login"} },
		"insecure address": func(c *Config) {
			c.KingsChat = KingsChatConfig{Enabled: true, ClientID: "c", ConnectURL: "http://kc.example"}
		},
		"clashing provider id": func(c *Config) {
			c.KingsChat = KingsChatConfig{Enabled: true, ClientID: "c"}
			c.OAuthProviders = []OAuthProvider{{ID: "kingschat", ClientID: "x", AuthorizationURL: "https://a.example/a", TokenURL: "https://a.example/t", UserInfoURL: "https://a.example/u"}}
		},
	} {
		c := base()
		mod(&c)
		if _, err := New(c, newFakeHost()); err == nil {
			t.Errorf("%s: expected a configuration error", name)
		}
	}
}

// Unfinished sign-ins leave a state record. It is a verification row with an
// expiry, so the existing maintenance run clears it.
func TestKingsChatUnfinishedSignInsAreCleanedUp(t *testing.T) {
	e, h, _ := kcEngine(t, "")
	kcBegin(t, e, "")
	kcBegin(t, e, "")
	if n := len(tableRows(h, "verification")); n != 2 {
		t.Fatalf("expected 2 state records, have %d", n)
	}
	h.now = h.now.Add(11 * time.Minute)
	rep, err := e.Maintain(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if rep.ExpiredRemoved < 2 || len(tableRows(h, "verification")) != 0 {
		t.Fatalf("Maintain left %d state records (removed %d)", len(tableRows(h, "verification")), rep.ExpiredRemoved)
	}
}

func TestMailToAPersonWithNoEmailIsSkipped(t *testing.T) {
	e, h, k := kcEngine(t, "")
	kcSignIn(t, e, k, "u")
	e.sendMail(context.Background(), hostapiMessageTo(""))
	if len(h.mail) != 0 {
		t.Fatal("mail was sent to an empty address")
	}
}
