// Sign in with KingsChat, from the package's front door: the real engine in
// WebAssembly, the real Node host, and a fake KingsChat over real HTTP. The
// engine's own tests cover each check; these show the pieces work together,
// including on Postgres.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { kingsAuth, memoryAdapter, type StoreAdapter } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { FakeKingsChat, keys } from "./helpers/fake-kingschat.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const origin = "https://app.example.com";
const kc = new FakeKingsChat();
before(async () => { await kc.start(); });
after(async () => { await kc.stop(); });

function makeAuth(apiKey?: string, database: StoreAdapter = memoryAdapter()) {
  return kingsAuth({
    baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin], database,
    maintenance: false,
    kingschat: { clientId: kc.clientId, apiKey, accountsURL: "https://accounts.example.test", connectURL: kc.url },
  });
}
type Auth = ReturnType<typeof makeAuth>;

async function begin(auth: Auth, query = "") {
  const res = await auth.handler(new Request(`${origin}/api/auth/sign-in/kingschat${query}`));
  const stateCookie = res.headers.getSetCookie()[0];
  return { res, state: stateCookie.split(";")[0].split("=")[1], stateCookie };
}

// What KingsChat's page does: a cross-site form post.
const callback = (auth: Auth, code: string, state: string, cookieState = state) =>
  auth.handler(new Request(`${origin}/api/auth/callback/kingschat`, {
    method: "POST",
    headers: {
      origin: "https://accounts.kingschat.online",
      "content-type": "application/x-www-form-urlencoded",
      cookie: cookieState ? `kingsauth.kingschat_state=${cookieState}` : "",
    },
    body: new URLSearchParams({ code, origin: state }),
  }));

const sessionCookie = (res: Response) => {
  const c = res.headers.getSetCookie().find((x) => /kingsauth\.session=[^;]/.test(x));
  assert.ok(c, "no session cookie");
  return c.split(";")[0];
};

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

test("a full sign-in starts a session and keeps the verified email", async () => {
  const auth = makeAuth("api-key-1");
  kc.profile = { id: "kc-1", name: "Ada Obi", email: "Ada@Example.com", is_email_verified: true, avatar: "https://img.example/a.png" };
  const { state } = await begin(auth, "?callbackURL=/dashboard");
  const res = await callback(auth, kc.newCode("kc-1"), state);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/dashboard");
  assert.match(res.headers.getSetCookie().join("\n"), /kingschat_state=;.*Max-Age=0/);
  assert.equal(kc.profileHeaders["api-key"], "api-key-1");
  assert.match(String(kc.profileHeaders["authorization"]), /^Bearer /);

  const s = await auth.getSession(new Headers({ cookie: sessionCookie(res) }));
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
    method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ code: kc.newCode("kc-3") }),
  }));
  const blob2 = JSON.stringify([...mobile.headers]) + (await mobile.text());
  assert.equal(mobile.status, 200);
  for (const tok of kc.issued) assert.ok(!blob.includes(tok) && !blob2.includes(tok), "a KingsChat token was sent to the client");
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
  assert.equal((await res.json()).error.code, "state_mismatch");
});

test("a token signed with the wrong key sends the person back with an error", async () => {
  const auth = makeAuth();
  kc.signWith = { ...keys.two, kid: keys.one.kid }; // claims to be key-1, signed by key-2
  try {
    const { state } = await begin(auth, "?errorCallbackURL=/oops");
    const res = await callback(auth, kc.newCode("kc-5"), state);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/oops?error=kingschat_token_invalid");
  } finally {
    kc.signWith = keys.one;
  }
});

test("an expired token (exp is in milliseconds) is refused", async () => {
  const auth = makeAuth();
  kc.claims = (c) => { c.exp = Date.now() - 1000; };
  try {
    const { state } = await begin(auth, "?errorCallbackURL=/oops");
    const res = await callback(auth, kc.newCode("kc-6"), state);
    assert.equal(res.headers.get("location"), "/oops?error=kingschat_token_invalid");
  } finally {
    kc.claims = () => {};
  }
});

test("rotated signing keys are picked up", async () => {
  const auth = makeAuth();
  let { state } = await begin(auth);
  assert.equal((await callback(auth, kc.newCode("kc-7"), state)).headers.get("location"), "/");
  kc.published = [keys.two];
  kc.signWith = keys.two;
  try {
    ({ state } = await begin(auth));
    const res = await callback(auth, kc.newCode("kc-7"), state);
    assert.equal(res.headers.get("location"), "/");
  } finally {
    kc.published = [keys.one];
    kc.signWith = keys.one;
  }
});

test("server code can get a KingsChat access token", async () => {
  const auth = makeAuth();
  const { state } = await begin(auth);
  const res = await callback(auth, kc.newCode("kc-8"), state);
  const { user } = await auth.getSession(new Headers({ cookie: sessionCookie(res) }));
  const token = await auth.kingschat.getAccessToken(user!.id as string);
  assert.equal(token.split(".").length, 3);
  await assert.rejects(auth.kingschat.getAccessToken("nobody"), /no KingsChat account/);
});

test("getAccessToken needs KingsChat to be configured", async () => {
  const auth = kingsAuth({ baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin], database: memoryAdapter() });
  await assert.rejects(auth.kingschat.getAccessToken("u"), /not turned on/);
});

test("KingsChat settings are checked at start-up", () => {
  assert.throws(() => kingsAuth({
    baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin], database: memoryAdapter(),
    kingschat: { clientId: "" },
  }), /kingschat\.clientId/);
});

test("on Postgres: a person with no email signs in, and tokens are stored sealed", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    const auth = makeAuth(undefined, pgAdapter(pool));
    const { state } = await begin(auth);
    const res = await callback(auth, kc.newCode("kc-pg"), state);
    assert.equal(res.headers.get("location"), "/");
    const { user } = await auth.getSession(new Headers({ cookie: sessionCookie(res) }));
    assert.ok(user);
    const users = await pool.query(`SELECT email FROM "user"`);
    assert.equal(users.rows.length, 1);
    assert.equal(users.rows[0].email, null);
    const accounts = await pool.query(`SELECT * FROM account WHERE provider_id = 'kingschat'`);
    assert.equal(accounts.rows.length, 1);
    const row = accounts.rows[0];
    assert.equal(row.provider_account_id, "kc-pg");
    for (const tok of kc.issued) {
      assert.ok(!String(row.access_token).includes(tok) && !String(row.refresh_token).includes(tok));
    }
    assert.ok(row.access_token && row.refresh_token && row.access_token_expires_at);
    assert.equal((await auth.kingschat.getAccessToken(user!.id as string)).split(".").length, 3);
  } finally {
    await pool.end();
    await db.drop();
  }
});
