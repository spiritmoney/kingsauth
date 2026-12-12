// Rate limits and the breach check, through the real package.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import pg from "pg";
import { kingsAuth, memoryAdapter, toNodeHandler, type KingsAuthConfig } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const origin = "http://localhost:3000";
// The default limits, with day-long windows: limits use fixed windows on the
// real clock, and a one-minute window could roll over mid-test.
const day = 86_400;
const rules = {
  "sign-in": { window: day, max: 10, accountWindow: day, accountMax: 10 },
  "sign-up": { window: day, max: 5 },
  "send-email": { window: day, max: 5, accountWindow: day, accountMax: 5 },
};
const base = (extra: Partial<KingsAuthConfig> = {}): KingsAuthConfig => ({
  baseURL: origin, secret: "p".repeat(32), trustedOrigins: [origin], database: memoryAdapter(),
  emailAndPassword: { enabled: true }, password: { breachCheck: false }, rateLimit: { rules }, ...extra,
});
const send = (auth: { handler(r: Request): Promise<Response> }, path: string, body: object, headers: Record<string, string> = {}) =>
  auth.handler(new Request(origin + path, { method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));

function rangeFor(password: string, count: number) {
  const h = createHash("sha1").update(password).digest("hex").toUpperCase();
  return { prefix: h.slice(0, 5), body: `003D68EB55068C33ACE09247EE4C639306B:3\r\n${h.slice(5)}:${count}\r\n` };
}

test("breached passwords are refused using only the hash prefix", async () => {
  const seen: string[] = [];
  const r = rangeFor("password123", 99);
  const auth = kingsAuth(base({
    password: {},
    fetch: (async (url: string, init: RequestInit) => {
      seen.push(url);
      assert.equal(new Headers(init.headers).get("add-padding"), "true");
      return new Response(r.body, { status: 200 });
    }) as any,
  }));
  const res = await send(auth, "/api/auth/sign-up/email", { email: "a@example.com", password: "password123" });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, "breached_password");
  assert.deepEqual(seen, [`https://api.pwnedpasswords.com/range/${r.prefix}`]);
});

test("when the breach service is down, the password is allowed and a warning logged", async () => {
  const logs: string[] = [];
  const auth = kingsAuth(base({
    password: {},
    fetch: (async () => { throw new Error("connect ECONNREFUSED"); }) as any,
    logger: (level, message) => logs.push(`${level}: ${message}`),
  }));
  const res = await send(auth, "/api/auth/sign-up/email", { email: "b@example.com", password: "correct horse" });
  assert.equal(res.status, 200);
  assert.ok(logs.some((l) => l.startsWith("warn: breach check unavailable")), logs.join("\n"));
});

test("per-IP limit uses the socket address behind toNodeHandler", async () => {
  const auth = kingsAuth(base());
  const server = createServer(toNodeHandler(auth.handler)).listen(0);
  const url = `http://localhost:${(server.address() as any).port}/api/auth/sign-in/email`;
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await fetch(url, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email: `x${i}@example.com`, password: "wrong password" }) });
      statuses.push(res.status);
      if (res.status === 429) assert.ok(Number(res.headers.get("retry-after")) > 0);
      await res.arrayBuffer();
    }
    assert.deepEqual(statuses, [...Array(10).fill(401), 429]);
  } finally {
    server.close();
  }
});

test("behind a proxy, the configured header decides the address", async () => {
  const auth = kingsAuth(base({ ipAddress: { headers: ["x-forwarded-for"] } }));
  const attempt = (xff: string) => send(auth, "/api/auth/sign-up/email", { email: `${Math.random()}@example.com`, password: "correct horse" }, { "x-forwarded-for": xff });
  for (let i = 0; i < 5; i++) assert.equal((await attempt("1.1.1.1, 203.0.113.5")).status, 200);
  // A client can put anything first; the last hop (from your proxy) counts.
  assert.equal((await attempt("9.9.9.9, 203.0.113.5")).status, 429);
  assert.equal((await attempt("1.1.1.1, 203.0.113.6")).status, 200);
});

test("limits can be turned off", async () => {
  const auth = kingsAuth(base({ rateLimit: { enabled: false }, ipAddress: { headers: ["x-real-ip"] } }));
  for (let i = 0; i < 8; i++) {
    const res = await send(auth, "/api/auth/sign-up/email", { email: `off${i}@example.com`, password: "correct horse" }, { "x-real-ip": "203.0.113.1" });
    assert.equal(res.status, 200);
  }
});

test("rate limit counters live in Postgres without raw addresses", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    const auth = kingsAuth(base({ database: pgAdapter(pool), ipAddress: { headers: ["x-real-ip"] } }));
    for (let i = 0; i < 6; i++) {
      await send(auth, "/api/auth/sign-in/email", { email: "ada@example.com", password: "wrong password" }, { "x-real-ip": "203.0.113.44" });
    }
    const { rows } = await pool.query(`SELECT "id", "count" FROM "rate_limit"`);
    assert.ok(rows.length >= 2, "an IP counter and an account counter");
    assert.ok(rows.some((r) => r.count === 6));
    assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.id)));
  } finally {
    await pool.end();
    await db.drop();
  }
});
