// OAuth 2.0 sign-in through the real package, against a fake provider
// server that checks PKCE, the redirect URL and the client secret the way a
// real provider does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import pg from "pg";
import { kingsAuth, memoryAdapter, toNodeHandler, type KingsAuthConfig, type StoreAdapter } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const listen = (s: Server) => new Promise<number>((ok) => s.listen(0, "127.0.0.1", () => ok((s.address() as any).port)));

function fakeProvider(profile: Record<string, unknown>) {
  const codes = new Map<string, URLSearchParams>();
  const seen: string[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    seen.push(url.pathname);
    const json = (status: number, body: object) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    if (url.pathname === "/authorize") {
      // The person says yes straight away.
      const code = "code-" + (codes.size + 1);
      codes.set(code, url.searchParams);
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state")!);
      return res.writeHead(302, { location: back.toString() }).end();
    }
    if (url.pathname === "/token") {
      let body = "";
      for await (const c of req) body += c;
      const form = new URLSearchParams(body);
      const q = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      if (!q) return json(400, { error: "invalid_grant" });
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (challenge !== q.get("code_challenge") || q.get("code_challenge_method") !== "S256") return json(400, { error: "invalid_grant" });
      if (form.get("redirect_uri") !== q.get("redirect_uri")) return json(400, { error: "invalid_request" });
      if (form.get("client_id") !== "kingsauth-test" || form.get("client_secret") !== "provider-secret") return json(401, { error: "invalid_client" });
      return json(200, { access_token: "access-1", token_type: "Bearer", expires_in: 3600 });
    }
    if (url.pathname === "/userinfo") {
      if (req.headers.authorization !== "Bearer access-1") return json(401, { error: "invalid_token" });
      return json(200, profile);
    }
    res.writeHead(404).end();
  });
  return { server, seen };
}

async function setup(database: StoreAdapter, clientSecret = "provider-secret") {
  const provider = fakeProvider({ sub: "p-1", email: "Ruth@Example.com", email_verified: true, name: "Ruth" });
  const providerURL = `http://127.0.0.1:${await listen(provider.server)}`;
  const app = createServer();
  const port = await listen(app);
  const origin = `http://localhost:${port}`;
  const config: KingsAuthConfig = {
    baseURL: origin, secret: "o".repeat(32), trustedOrigins: [origin], database,
    password: { breachCheck: false },
    oauthProviders: [{
      id: "fake", name: "Fake", clientId: "kingsauth-test", clientSecret,
      authorizationURL: providerURL + "/authorize", tokenURL: providerURL + "/token", userInfoURL: providerURL + "/userinfo",
      scopes: ["openid", "email"],
    }],
  };
  const auth = kingsAuth(config);
  app.on("request", toNodeHandler(auth.handler));
  return {
    origin, provider,
    close: () => { app.close(); provider.server.close(); },
  };
}

// Plays the browser: follows redirects by hand and keeps cookies.
async function browse(start: string) {
  const jar = new Map<string, string>();
  let url = start;
  for (let i = 0; i < 5; i++) {
    const host = new URL(url).host;
    const cookie = [...jar].filter(([k]) => k.startsWith(host + " ")).map(([k, v]) => `${k.split(" ")[1]}=${v}`).join("; ");
    const res = await fetch(url, { redirect: "manual", headers: cookie ? { cookie } : {} });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const [name, value] = pair.split("=");
      if (value) jar.set(`${host} ${name}`, value);
      else jar.delete(`${host} ${name}`);
    }
    const loc = res.headers.get("location");
    if (res.status !== 302 || !loc) return { res, url, jar };
    url = new URL(loc, url).toString();
  }
  throw new Error("too many redirects");
}

async function run(database: StoreAdapter) {
  const t = await setup(database);
  try {
    const first = await browse(`${t.origin}/api/auth/sign-in/oauth/fake?callbackURL=/dashboard`);
    assert.equal(first.url, `${t.origin}/dashboard`);
    assert.deepEqual(t.provider.seen, ["/authorize", "/token", "/userinfo"]);
    const host = new URL(t.origin).host;
    const session = first.jar.get(`${host} kingsauth.session`);
    assert.ok(session, "signed in");
    assert.equal(first.jar.get(`${host} kingsauth.oauth_state`), undefined, "state cookie cleared");

    const me = await fetch(`${t.origin}/api/auth/session`, { headers: { cookie: `kingsauth.session=${session}` } });
    const body = await me.json();
    assert.equal(body.user.email, "ruth@example.com");
    assert.equal(body.user.emailVerified, true);

    // Signing in again finds the same person.
    const again = await browse(`${t.origin}/api/auth/sign-in/oauth/fake`);
    const me2 = await (await fetch(`${t.origin}/api/auth/session`, { headers: { cookie: `kingsauth.session=${again.jar.get(`${host} kingsauth.session`)}` } })).json();
    assert.equal(me2.user.id, body.user.id);
  } finally {
    t.close();
  }
}

test("OAuth sign-in with PKCE and state, memory store", () => run(memoryAdapter()));

test("OAuth sign-in with PKCE and state, Postgres", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await run(pgAdapter(pool));
    const { rows } = await pool.query(`SELECT provider_id, provider_account_id FROM "account"`);
    assert.deepEqual(rows, [{ provider_id: "fake", provider_account_id: "p-1" }]);
  } finally {
    await pool.end();
    await db.drop();
  }
});

test("a callback without the browser's state cookie is refused", async () => {
  const t = await setup(memoryAdapter());
  try {
    const start = await fetch(`${t.origin}/api/auth/sign-in/oauth/fake`, { redirect: "manual" });
    const atProvider = await fetch(start.headers.get("location")!, { redirect: "manual" });
    const res = await fetch(atProvider.headers.get("location")!, { redirect: "manual" });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, "state_mismatch");
  } finally {
    t.close();
  }
});

test("a rejected client secret ends at the error page, not signed in", async () => {
  const t = await setup(memoryAdapter(), "wrong-secret");
  try {
    const r = await browse(`${t.origin}/api/auth/sign-in/oauth/fake?callbackURL=/dashboard&errorCallbackURL=/sign-in`);
    assert.equal(r.url, `${t.origin}/sign-in?error=oauth_token_failed`);
    assert.equal(r.jar.get(`${new URL(t.origin).host} kingsauth.session`), undefined);
  } finally {
    t.close();
  }
});
