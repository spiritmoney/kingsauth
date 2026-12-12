// Retention through the real package on Postgres: an account unused for
// over two years is warned first, and its rows go when it is deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { kingsAuth } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const origin = "http://localhost:3000";

test("retention on Postgres: old audit events go, unused accounts are warned then deleted", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    const sent: any[] = [];
    const auth = kingsAuth({
      baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database: pgAdapter(pool),
      emailAndPassword: { enabled: true }, password: { breachCheck: false },
      email: { mailer: { send: async (m) => { sent.push(m); } } }, maintenance: false,
    });
    const signUp = (email: string) => auth.handler(new Request(origin + "/api/auth/sign-up/email", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password: "a long passphrase" }),
    }));
    await signUp("old@example.com");
    await signUp("new@example.com");
    await pool.query(`UPDATE "user" SET last_active_at = now() - interval '729 days' WHERE email = 'old@example.com'`);
    await pool.query(`UPDATE "audit_event" SET created_at = now() - interval '400 days' WHERE type = 'user.created'`);

    const first = await auth.maintain();
    assert.equal(first.auditRemoved, 2);
    assert.equal(first.inactiveWarned, 1);
    assert.equal(first.inactiveDeleted, 0);
    assert.deepEqual(sent.filter((m) => m.kind === "account-inactive").map((m) => m.to), ["old@example.com"]);

    // Thirty days on (and past two years), it is deleted with its sessions.
    await pool.query(`UPDATE "user" SET inactivity_warned_at = now() - interval '31 days', last_active_at = now() - interval '760 days' WHERE email = 'old@example.com'`);
    const second = await auth.maintain();
    assert.equal(second.inactiveDeleted, 1);
    const { rows } = await pool.query(`SELECT email FROM "user"`);
    assert.deepEqual(rows.map((r) => r.email), ["new@example.com"]);
    const sessions = await pool.query(`SELECT count(*)::int AS n FROM "session"`);
    assert.equal(sessions.rows[0].n, 1);
  } finally {
    await pool.end();
    await db.drop();
  }
});
