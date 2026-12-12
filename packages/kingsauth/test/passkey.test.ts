// Passkeys through the real package: the WebAssembly engine verifies
// credentials from a software authenticator, with the memory store and
// with Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { kingsAuth, memoryAdapter, type StoreAdapter } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";
import { SoftAuthenticator } from "./helpers/authenticator.ts";

const origin = "http://localhost:3000";

async function run(database: StoreAdapter) {
  const auth = kingsAuth({
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database,
    emailAndPassword: { enabled: true }, password: { breachCheck: false }, passkey: { enabled: true },
  });
  const call = async (path: string, body?: object, cookie = "") => {
    const res = await auth.handler(new Request(origin + "/api/auth" + path, body === undefined
      ? { headers: { cookie } }
      : { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
    const setCookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("kingsauth.session="));
    return { status: res.status, body: await res.json(), cookie: setCookie };
  };

  const signUp = await call("/sign-up/email", { email: "ruth@example.com", password: "a long passphrase" });
  const cookie = signUp.cookie!;
  for (const alg of ["ES256", "RS256"] as const) {
    const device = new SoftAuthenticator(alg, origin);
    const reg = await call("/passkey/register/options", {}, cookie);
    assert.equal(reg.status, 200);
    assert.equal(reg.body.options.rp.id, "localhost");
    const added = await call("/passkey/register/verify", { credential: device.register(reg.body.options), name: alg }, cookie);
    assert.equal(added.status, 200, JSON.stringify(added.body));

    const opts = await call("/passkey/authenticate/options", {});
    const signedIn = await call("/passkey/authenticate/verify", { credential: device.authenticate(opts.body.options) });
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    const me = await call("/session", undefined, signedIn.cookie);
    assert.equal(me.body.user.email, "ruth@example.com");

    // The same answer again is refused: the challenge is spent.
    const replay = await call("/passkey/authenticate/verify", { credential: device.authenticate(opts.body.options) });
    assert.equal(replay.body.error.code, "invalid_passkey");
  }
  const list = await call("/passkeys", undefined, cookie);
  assert.deepEqual(list.body.passkeys.map((p: any) => p.name), ["ES256", "RS256"]);
}

test("passkeys register and sign in, memory store", () => run(memoryAdapter()));

test("passkeys register and sign in, Postgres", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await run(pgAdapter(pool));
    const { rows } = await pool.query(`SELECT algorithm, counter FROM "passkey" ORDER BY algorithm DESC`);
    assert.deepEqual(rows.map((r) => [r.algorithm, Number(r.counter)]), [[-7, 1], [-257, 1]]);
    // The counter column holds the full unsigned 32-bit range.
    await pool.query(`UPDATE "passkey" SET counter = 4294967295`);
  } finally {
    await pool.end();
    await db.drop();
  }
});
