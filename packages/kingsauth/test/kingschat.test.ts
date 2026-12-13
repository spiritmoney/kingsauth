// Sign-in with KingsChat, from the package's front door: the real engine in
// WebAssembly, the real Node host, and a fake KingsChat over real HTTP.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { kingsAuth, memoryAdapter } from "../src/index.ts";
import { FakeKingsChat, keys } from "./helpers/fake-kingschat.ts";

const origin = "https://app.example.com";
const kc = new FakeKingsChat();
before(async () => { await kc.start(); });
after(async () => { await kc.stop(); });

function makeAuth(apiKey?: string) {
  return kingsAuth({
    baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin], database: memoryAdapter(),
    emailAndPassword: { enabled: true },
    kingschat: { clientId: kc.clientId, apiKey, accountsURL: "https://accounts.example.test", connectURL: kc.url },
  });
}

async function begin(auth: ReturnType<typeof makeAuth>, query = "") {
  const res = await auth.handler(new Request(`${origin}/api/auth/sign-in/kingschat${query}`));
  const stateCookie = res.headers.getSetCookie()[0];
  return { res, state: stateCookie.split(";")[0].split("=")[1], stateCookie };
}

// What KingsChat's page does: a cross-site form post.
const callback = (auth: ReturnType<typeof makeAuth>, code: string, state: string, cookieState = state) =>
  auth.handler(new Request(`${origin}/api/auth/callback/kingschat`, {
    method: "POST",
    headers: {
      origin: "https://accounts.kingschat.online",
      "content-type": "application/x-www-form-urlencoded",
      cookie: cookieState ? `__Secure-kingsauth.kc_state=${cookieState}` : "",
    },
    body: new URLSearchParams({ code, origin: state }),
  }));

test("start redirects to KingsChat with a cross-site state cookie", async () => {
  const auth = makeAuth();
  const { res, state, stateCookie } = await begin(auth, "?forceLogin=true");
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location")!);
  assert.equal(loc.origin + loc.pathname, "https://accounts.example.test/login");
  assert.equal(loc.searchParams.get("clientId"), kc.clientId);
  assert.equal(loc.searchParams.get("origin"), state);
  assert.equal(loc.searchParams.get("forceLogin"), "true");
  for (const part of ["SameSite=None", "Secure", "HttpOnly", "Path=/api/auth/callback/kingschat"]) {
    assert.ok(stateCookie.includes(part), `${part} in ${stateCookie}`);
  }
});

test("a full sign-in sets two cookies on one redirect and starts a session", async () => {
  const auth = makeAuth("api-key-1");
  kc.profile = { id: "kc-1", name: "Ada Obi", email: "Ada@Example.com", is_email_verified: true, avatar: "https://img.example/a.png" };
  const { state } = await begin(auth, "?callbackURL=/dashboard");
  const res = await callback(auth, kc.newCode("kc-1"), state);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/dashboard");
  const cookies = res.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.match(cookies[0], /^__Host-kingsauth\.session=/);
  assert.match(cookies[1], /kc_state=;.*Max-Age=0/);
  assert.equal(kc.profileHeaders["api-key"], "api-key-1");
  assert.match(String(kc.profileHeaders["authorization"]), /^Bearer /);

  const s = await auth.getSession(new Headers({ cookie: cookies[0].split(";")[0] }));
  assert.equal(s.user?.email, "ada@example.com");
  assert.equal(s.user?.name, "Ada Obi");
  assert.equal(s.user?.emailVerified, true);
});

test("no KingsChat token ever reaches the client", async () => {
  const auth = makeAuth();
  const { state } = await begin(auth);
  const res = await callback(auth, kc.newCode("kc-2"), state);
  const blob = JSON.stringify([...res.headers]) + (await res.text());
  const mobile = await auth.handler(new Request(`${origin}/api/auth/kingschat/code`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: kc.newCode("kc-3") }),
  }));
  const blob2 = JSON.stringify([...mobile.headers]) + (await mobile.text());
  assert.equal(mobile.status, 200);
  for (const tok of kc.issued) {
    assert.ok(!blob.includes(tok) && !blob2.includes(tok), "a KingsChat token was sent to the client");
  }
});

test("the portal's Test Redirect URL gets a clear error", async () => {
  const auth = makeAuth();
  const res = await auth.handler(new Request(`${origin}/api/auth/callback/kingschat`, {
    method: "POST", headers: { origin: "https://accounts.kingschat.online", "content-type": "application/x-www-form-urlencoded" },
    body: "origin=kingschat-redirect-url-test",
  }));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, "kingschat_redirect_test");
});

test("a callback without the browser's state cookie is refused", async () => {
  const auth = makeAuth();
  const { state } = await begin(auth);
  const res = await callback(auth, kc.newCode("kc-4"), state, "");
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, "kingschat_state_mismatch");
});

test("a token signed with the wrong key is refused", async () => {
  const auth = makeAuth();
  kc.signWith = { ...keys.two, kid: keys.one.kid }; // claims to be key-1, signed by key-2
  try {
    const { state } = await begin(auth);
    const res = await callback(auth, kc.newCode("kc-5"), state);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, "kingschat_token_invalid");
  } finally {
    kc.signWith = keys.one;
  }
});

test("an expired token (exp is in milliseconds) is refused", async () => {
  const auth = makeAuth();
  kc.claims = (c) => { c.exp = Date.now() - 1000; };
  try {
    const { state } = await begin(auth);
    const res = await callback(auth, kc.newCode("kc-6"), state);
    assert.equal((await res.json()).error.code, "kingschat_token_invalid");
  } finally {
    kc.claims = () => {};
  }
});

test("rotated signing keys are picked up", async () => {
  const auth = makeAuth();
  let { state } = await begin(auth);
  assert.equal((await callback(auth, kc.newCode("kc-7"), state)).status, 302);
  kc.published = [keys.two];
  kc.signWith = keys.two;
  try {
    ({ state } = await begin(auth));
    assert.equal((await callback(auth, kc.newCode("kc-7"), state)).status, 302);
  } finally {
    kc.published = [keys.one];
    kc.signWith = keys.one;
  }
});

test("server code can get a KingsChat access token", async () => {
  const auth = makeAuth();
  const { state } = await begin(auth);
  const res = await callback(auth, kc.newCode("kc-8"), state);
  const { user } = await auth.getSession(new Headers({ cookie: res.headers.getSetCookie()[0].split(";")[0] }));
  const token = await auth.kingschat.getAccessToken(user!.id as string);
  assert.equal(token.split(".").length, 3);
  await assert.rejects(auth.kingschat.getAccessToken("nobody"), /no KingsChat account/);
});

test("getAccessToken needs KingsChat to be configured", async () => {
  const auth = kingsAuth({ baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin], database: memoryAdapter() });
  await assert.rejects(auth.kingschat.getAccessToken("u"), /not configured/);
});

test("KingsChat settings are checked at start-up", () => {
  assert.throws(() => kingsAuth({
    baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin], database: memoryAdapter(),
    kingschat: { clientId: "" },
  }), /kingschat\.clientId/);
});
