// End-to-end: JS host -> WebAssembly engine -> standard Response, then the
// same flow through a real Node http server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import pg from "pg";
import { kingsAuth, memoryAdapter, toNodeHandler } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const origin = "http://localhost:3000";
const auth = kingsAuth({
  baseURL: origin,
  secret: "x".repeat(32),
  trustedOrigins: [origin],
  database: memoryAdapter(),
  emailAndPassword: { enabled: true }, password: { breachCheck: false },
});

const post = (path: string, body: object, cookie = "") =>
  auth.handler(new Request(origin + path, {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));

test("health check reports versions", async () => {
  const res = await auth.handler(new Request(origin + "/api/auth/ok"));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
});

test("sign up, read session, sign out", async () => {
  const up = await post("/api/auth/sign-up/email", { email: "ada@example.com", password: "correct horse", name: "Ada" });
  assert.equal(up.status, 200);
  const cookie = up.headers.get("set-cookie")!.split(";")[0];
  assert.match(cookie, /^kingsauth\.session=/);

  const s = await auth.getSession(new Headers({ cookie }));
  assert.equal(s.user?.email, "ada@example.com");

  assert.equal((await post("/api/auth/sign-out", {}, cookie)).status, 200);
  assert.equal((await auth.getSession(new Headers({ cookie }))).user, null);
});

test("wrong password gets a generic error", async () => {
  const res = await post("/api/auth/sign-in/email", { email: "ada@example.com", password: "wrong one" });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, "invalid_credentials");
});

test("works behind a plain Node http server", async () => {
  const server = createServer(toNodeHandler(auth.handler)).listen(0);
  const port = (server.address() as any).port;
  try {
    const res = await fetch(`http://localhost:${port}/api/auth/ok`);
    assert.equal(res.status, 200);
  } finally {
    server.close();
  }
});

test("refuses to start without a database", () => {
  assert.throws(() => kingsAuth({ baseURL: origin, secret: "x".repeat(32), trustedOrigins: [origin] } as any), /no database/);
});

test("sign up and sign in on Postgres", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    const pgAuth = kingsAuth({
      baseURL: origin, secret: "y".repeat(32), trustedOrigins: [origin],
      database: pgAdapter(pool), emailAndPassword: { enabled: true }, password: { breachCheck: false },
    });
    const send = (path: string, body: object) => pgAuth.handler(new Request(origin + path, {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    assert.equal((await send("/api/auth/sign-up/email", { email: "grace@example.com", password: "correct horse", name: "Grace" })).status, 200);
    const res = await send("/api/auth/sign-in/email", { email: "grace@example.com", password: "correct horse" });
    assert.equal(res.status, 200);
    const cookie = res.headers.get("set-cookie")!.split(";")[0];
    assert.equal((await pgAuth.getSession(new Headers({ cookie }))).user?.name, "Grace");
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM "audit_event" WHERE "type" = 'sign_in.success'`);
    assert.equal(rows[0].n, 2);
  } finally {
    await pool.end();
    await db.drop();
  }
});
