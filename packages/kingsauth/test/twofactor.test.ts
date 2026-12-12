// Two-step verification through the real package: authenticator app codes,
// backup codes and step-up, with the memory store and with Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import pg from "pg";
import { kingsAuth, memoryAdapter, type StoreAdapter } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const origin = "http://localhost:3000";

function base32(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of s) {
    value = (value << 5) | alphabet.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// RFC 6238 with SHA-1, 6 digits, 30 seconds.
function totp(secret: Buffer, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const o = mac[mac.length - 1] & 0x0f;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function run(database: StoreAdapter) {
  const auth = kingsAuth({
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database,
    emailAndPassword: { enabled: true }, password: { breachCheck: false }, twoFactor: { enabled: true },
  });
  const call = async (path: string, body?: object, cookie = "") => {
    const res = await auth.handler(new Request(origin + "/api/auth" + path, body === undefined
      ? { headers: { cookie } }
      : { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
    const set = res.headers.getSetCookie().map((c) => c.split(";")[0]);
    return {
      status: res.status, body: await res.json(),
      cookie: set.find((c) => c.startsWith("kingsauth.session=")),
      pending: set.find((c) => c.startsWith("kingsauth.two_factor=") && !c.endsWith("=")),
    };
  };

  const cookie = (await call("/sign-up/email", { email: "ruth@example.com", password: "a long passphrase" })).cookie!;
  const setup = await call("/two-factor/totp/setup", {}, cookie);
  assert.equal(setup.status, 200, JSON.stringify(setup.body));
  assert.match(setup.body.uri, /^otpauth:\/\/totp\//);
  const secret = base32(setup.body.secret);
  // A code from the previous 30 seconds turns it on; the current one stays fresh for sign-in.
  const enabled = await call("/two-factor/totp/enable", { code: totp(secret, Date.now() - 30000) }, cookie);
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  assert.equal(enabled.body.backupCodes.length, 10);

  const first = await call("/sign-in/email", { email: "ruth@example.com", password: "a long passphrase" });
  assert.equal(first.body.twoFactorRequired, true);
  assert.equal(first.cookie, undefined);
  const second = await call("/two-factor/verify", { code: totp(secret) }, first.pending);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const me = await call("/session", undefined, second.cookie);
  assert.equal(me.body.user.email, "ruth@example.com");
  assert.equal(me.body.session.stepUpFresh, true);

  const again = await call("/sign-in/email", { email: "ruth@example.com", password: "a long passphrase" });
  const backup = await call("/two-factor/verify", { backupCode: enabled.body.backupCodes[0] }, again.pending);
  assert.equal(backup.status, 200);
  const reuse = await call("/sign-in/email", { email: "ruth@example.com", password: "a long passphrase" });
  const refused = await call("/two-factor/verify", { backupCode: enabled.body.backupCodes[0] }, reuse.pending);
  assert.equal(refused.body.error.code, "invalid_two_factor_code");

  const step = await call("/step-up", { password: "a long passphrase" }, cookie);
  assert.equal(step.status, 200, JSON.stringify(step.body));
  const status = await call("/two-factor", undefined, cookie);
  assert.deepEqual(status.body, { enabled: true, backupCodesLeft: 9, passkeys: 0 });
}

test("two-step verification, memory store", () => run(memoryAdapter()));

test("two-step verification, Postgres", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await run(pgAdapter(pool));
    const { rows } = await pool.query(`SELECT totp_secret, totp_enabled FROM "two_factor"`);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].totp_enabled, true);
    assert.match(rows[0].totp_secret, /^v1:/);
    const codes = await pool.query(`SELECT count(*)::int AS n FROM "backup_code"`);
    assert.equal(codes.rows[0].n, 9);
  } finally {
    await pool.end();
    await db.drop();
  }
});
