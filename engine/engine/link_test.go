package engine

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"
	"time"
)

// linkVia runs the browser's side of connecting a provider: start (signed
// in), consent, return. It answers with the callback response.
func linkVia(t *testing.T, e *Engine, fp *fakeProvider, session string) Response {
	t.Helper()
	r := post(e, "/api/auth/link/oauth/acme", `{"callbackURL":"/settings","errorCallbackURL":"/settings/error"}`, session)
	var start struct{ URL string }
	if r.Status != 200 || json.Unmarshal([]byte(r.Body), &start) != nil {
		t.Fatalf("start: %d %s", r.Status, r.Body)
	}
	code := fp.authorize(t, start.URL)
	state := fp.codes[code].Get("state")
	return get(e, "/api/auth/callback/acme?code="+code+"&state="+url.QueryEscape(state), session+"; "+cookieFrom(r, oauthStateCookie))
}

func TestLinkNeedsConfirmation(t *testing.T) {
	e, h, fp := oauthEngine(t, nil)
	session := sessionCookie(t, post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, ""))
	fp.profile["email"] = "someone-else@example.org" // emails need not match; they are never the reason to link

	back := linkVia(t, e, fp, session)
	if back.Status != 302 || back.Headers["location"] != "/settings?link=acme" {
		t.Fatalf("callback: %d %v %s", back.Status, back.Headers, back.Body)
	}
	if len(h.data["account"]) != 1 {
		t.Fatal("linked before the person confirmed")
	}
	pending := cookieFrom(back, linkCookie)
	both := session + "; " + pending
	if r := get(e, "/api/auth/link/pending", both); r.Status != 200 || !strings.Contains(r.Body, `"email":"someone-else@example.org"`) {
		t.Fatalf("pending: %d %s", r.Status, r.Body)
	}
	// Another signed-in person holding the cookie cannot confirm it.
	eve := sessionCookie(t, post(e, "/api/auth/sign-up/email", `{"email":"eve@example.com","password":"correct horse"}`, ""))
	if r := post(e, "/api/auth/link/confirm", `{}`, eve+"; "+pending); errorCode(r) != "link_expired" {
		t.Fatalf("eve confirmed ada's link: %s", r.Body)
	}
	r := post(e, "/api/auth/link/confirm", `{}`, both)
	if r.Status != 200 || len(h.data["account"]) != 3 {
		t.Fatalf("confirm: %d %s", r.Status, r.Body)
	}
	linked := false
	for _, a := range h.data["audit_event"] {
		linked = linked || a["type"] == "account.linked"
	}
	if !linked {
		t.Fatal("no audit event")
	}
	if r := post(e, "/api/auth/link/confirm", `{}`, both); errorCode(r) != "link_expired" {
		t.Fatalf("confirmed twice: %s", r.Body)
	}
	// The provider now signs in to Ada's account.
	signedIn, _, _ := signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme")
	if s := get(e, "/api/auth/session", cookieFrom(signedIn, "__Host-kingsauth.session")).Body; !strings.Contains(s, "ada@example.com") {
		t.Fatalf("provider signs in elsewhere: %s", s)
	}
	if s := get(e, "/api/auth/accounts", session).Body; !strings.Contains(s, `"providerId":"credential"`) || !strings.Contains(s, `"providerId":"acme"`) {
		t.Fatalf("accounts: %s", s)
	}
	// Linking again is refused at the callback.
	if r := linkVia(t, e, fp, session); r.Headers["location"] != "/settings/error?error=already_linked" {
		t.Fatalf("relink: %v", r.Headers)
	}
}

func TestLinkRefusesTakenAccountsAndOtherSessions(t *testing.T) {
	e, h, fp := oauthEngine(t, nil)
	signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme") // u-42 belongs to its own user now
	session := sessionCookie(t, post(e, "/api/auth/sign-up/email", `{"email":"bob@example.com","password":"correct horse"}`, ""))
	if r := linkVia(t, e, fp, session); r.Headers["location"] != "/settings/error?error=account_in_use" {
		t.Fatalf("took someone else's account: %v", r.Headers)
	}

	// The callback must come back to the same session that started it.
	fp.profile["sub"] = "u-43"
	r := post(e, "/api/auth/link/oauth/acme", `{"callbackURL":"/settings","errorCallbackURL":"/settings/error"}`, session)
	var start struct{ URL string }
	json.Unmarshal([]byte(r.Body), &start)
	code := fp.authorize(t, start.URL)
	other := sessionCookie(t, post(e, "/api/auth/sign-in/email", `{"email":"bob@example.com","password":"correct horse"}`, ""))
	back := get(e, "/api/auth/callback/acme?code="+code+"&state="+url.QueryEscape(fp.codes[code].Get("state")), other+"; "+cookieFrom(r, oauthStateCookie))
	if back.Headers["location"] != "/settings/error?error=link_session_changed" {
		t.Fatalf("finished in another session: %v", back.Headers)
	}

	// Starting needs a fresh step-up and a POST from our origin.
	h.now = h.now.Add(11 * time.Minute)
	if r := post(e, "/api/auth/link/oauth/acme", `{}`, session); errorCode(r) != "step_up_required" {
		t.Fatalf("stale session started a link: %s", r.Body)
	}
	if r := get(e, "/api/auth/link/oauth/acme", session); r.Status != 404 {
		t.Fatalf("GET started a link: %d", r.Status)
	}
	if r := post(e, "/api/auth/link/confirm", `{}`, session); errorCode(r) != "link_expired" {
		t.Fatalf("confirm without pending: %s", r.Body)
	}
}

func TestLinkCancelAndExpiry(t *testing.T) {
	e, h, fp := oauthEngine(t, nil)
	session := sessionCookie(t, post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, ""))
	both := session + "; " + cookieFrom(linkVia(t, e, fp, session), linkCookie)
	if r := post(e, "/api/auth/link/cancel", `{}`, both); r.Status != 200 {
		t.Fatal(r.Body)
	}
	if r := post(e, "/api/auth/link/confirm", `{}`, both); errorCode(r) != "link_expired" {
		t.Fatalf("confirmed after cancel: %s", r.Body)
	}
	both = session + "; " + cookieFrom(linkVia(t, e, fp, session), linkCookie)
	h.now = h.now.Add(linkPendingTTL + time.Second)
	if r := post(e, "/api/auth/link/confirm", `{}`, both); errorCode(r) != "link_expired" {
		t.Fatalf("confirmed after expiry: %s", r.Body)
	}
	if len(h.data["account"]) != 1 {
		t.Fatal("an account was linked")
	}
}

func TestUnlinkKeepsAWayIn(t *testing.T) {
	e, _, fp := oauthEngine(t, nil)
	// Signed up through the provider: it is the only way in.
	r, _, _ := signInWith(t, e, fp, "/api/auth/sign-in/oauth/acme")
	session := cookieFrom(r, "__Host-kingsauth.session")
	if r := post(e, "/api/auth/unlink", `{"providerId":"acme"}`, session); errorCode(r) != "last_sign_in_method" {
		t.Fatalf("removed the last way in: %s", r.Body)
	}
	if r := post(e, "/api/auth/unlink", `{"providerId":"credential"}`, session); r.Status != 400 {
		t.Fatalf("credential: %s", r.Body)
	}

	e, h, fp := oauthEngine(t, nil)
	session = sessionCookie(t, post(e, "/api/auth/sign-up/email", `{"email":"ada@example.com","password":"correct horse"}`, ""))
	post(e, "/api/auth/link/confirm", `{}`, session+"; "+cookieFrom(linkVia(t, e, fp, session), linkCookie))
	if r := post(e, "/api/auth/unlink", `{"providerId":"acme"}`, session); r.Status != 200 {
		t.Fatalf("unlink: %s", r.Body)
	}
	if len(h.data["account"]) != 1 {
		t.Fatal("account not removed")
	}
	if r := post(e, "/api/auth/unlink", `{"providerId":"acme"}`, session); r.Status != 404 {
		t.Fatalf("unlink twice: %d", r.Status)
	}
}
