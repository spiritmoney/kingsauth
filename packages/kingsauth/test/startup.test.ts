// Start-up: the database schema. In development KingsAuth migrates by itself, safely when
// two servers start at once. In production it never touches the schema: a database that is
// behind stops start-up and the message gives the command to run.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { kingsAuth, migrate } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";

const URL_ = process.env.KINGSAUTH_TEST_DATABASE_URL;
const skip = URL_ ? false : "needs KINGSAUTH_TEST_DATABASE_URL (scripts/test-db.sh)";
const origin = "http://localhost:3000";

async function freshDatabase(): Promise<{ url: string; drop(): Promise<void> }> {
  const name = "ka_start_" + Math.random().toString(36).slice(2, 10);
  const admin = new pg.Client({ connectionString: URL_ });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const u = new URL(URL_!);
  u.pathname = "/" + name;
  return {
    url: u.toString(),
    async drop() {
      const a = new pg.Client({ connectionString: URL_ });
      await a.connect();
      // pool.end() returns before the server has seen every connection leave. WITH (FORCE) would
      // cut a connection that is still closing, and its client then reports "terminating connection
      // due to administrator command" as an uncaught error in whichever test is running. Wait until
      // the server shows no session on this database, then drop it plainly.
      for (let i = 0; i < 100; i++) {
        const { rows } = await a.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1`, [name]);
        if (rows[0].n === 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await a.query(`DROP DATABASE IF EXISTS ${name}`);
      await a.end();
    },
  };
}

function app(pool: pg.Pool) {
  return kingsAuth({
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database: pgAdapter(pool),
    emailAndPassword: { enabled: true }, password: { breachCheck: false }, maintenance: false,
  });
}

async function withNodeEnv<T>(value: string, fn: () => Promise<T>): Promise<T> {
  const saved = process.env.NODE_ENV;
  process.env.NODE_ENV = value;
  try { return await fn(); } finally { if (saved === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = saved; }
}

test("development: a fresh database is migrated at start-up", { skip }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await withNodeEnv("development", async () => {
      const auth = app(pool);
      await auth.ready();
      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM kingsauth_migrations`);
      assert.ok(rows[0].n >= 1);
      const res = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
        method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email: "a@example.com", password: "a long passphrase" }),
      }));
      assert.equal(res.status, 200);
    });
  } finally { await pool.end(); await db.drop(); }
});

test("development: two servers starting at once migrate once and both start", { skip }, async () => {
  const db = await freshDatabase();
  const a = new pg.Pool({ connectionString: db.url }), b = new pg.Pool({ connectionString: db.url });
  try {
    await withNodeEnv("development", async () => {
      await Promise.all([app(a).ready(), app(b).ready(), app(a).ready()]);
      const { rows } = await a.query(`SELECT version, count(*)::int AS n FROM kingsauth_migrations GROUP BY version HAVING count(*) > 1`);
      assert.equal(rows.length, 0, "no migration was recorded twice");
    });
  } finally { await a.end(); await b.end(); await db.drop(); }
});

test("production: a database that is behind stops start-up, names the command, and is left alone", { skip }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await withNodeEnv("production", async () => {
      await assert.rejects(app(pool).ready(), /database is behind[\s\S]*npx kingsauth migrate[\s\S]*deploy step/);
      const { rows } = await pool.query(`SELECT to_regclass('public.kingsauth_migrations') AS t`);
      assert.equal(rows[0].t, null, "nothing was created");
      // After the deploy step has run, it starts.
      const c = await pool.connect();
      try { await migrate(c); } finally { c.release(); }
      await app(pool).ready();
    });
  } finally { await pool.end(); await db.drop(); }
});
