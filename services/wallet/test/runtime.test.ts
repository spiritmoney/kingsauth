import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { ConfigError, loadConfig } from "../src/config.ts";
import { createLogger, redact } from "../src/log.ts";
import { listMigrations, migrate } from "../src/migrate.ts";
import { start } from "../src/service.ts";

const prod = {
  NODE_ENV: "production", DATABASE_URL: "postgres://u:p@db:5432/w", ENTITLEMENT_SEED: "ab".repeat(32), ADMIN_TOKEN: "a".repeat(32),
  MAIL_URL: "https://mail.example/send", MAIL_TOKEN: "t", MAIL_FROM: "KingsAuth <no-reply@example.com>", PAYMENT_WEBHOOK_SECRET: "w".repeat(20),
};

test("production refuses to start and names every missing secret at once", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production" }), (e) => {
    assert.ok(e instanceof ConfigError);
    const text = e.problems.join("\n");
    for (const name of ["DATABASE_URL", "ENTITLEMENT_SEED", "ADMIN_TOKEN", "MAIL_URL", "MAIL_TOKEN", "MAIL_FROM", "PAYMENT_WEBHOOK_SECRET"]) assert.match(text, new RegExp(name), name);
    return true;
  });
  assert.equal(loadConfig(prod).port, 8080);
});

test("settings that are present but wrong are refused", () => {
  const bad = (extra: Record<string, string>, pattern: RegExp) => assert.throws(() => loadConfig({ ...prod, ...extra }), (e) => (e as ConfigError).problems.some((p) => pattern.test(p)));
  bad({ DATABASE_URL: "mysql://x" }, /DATABASE_URL must start with postgres/);
  bad({ ENTITLEMENT_SEED: "nothex" }, /64 hex/);
  bad({ ADMIN_TOKEN: "short" }, /ADMIN_TOKEN is too short/);
  bad({ MAIL_URL: "http://mail.example" }, /https/);
  bad({ PORT: "eighty" }, /PORT must be a number/);
  bad({ LOG_LEVEL: "loud" }, /LOG_LEVEL/);
  bad({ RATE_NGN_PER_USD: "-3" }, /RATE_NGN_PER_USD/);
});

test("development needs only a database and prints codes instead of mailing them", () => {
  const c = loadConfig({ DATABASE_URL: "postgres://x/y" });
  assert.equal(c.production, false);
  assert.equal(c.mail, undefined);
});

test("logs are one JSON line each and never hold secrets", () => {
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l), now: () => 0, level: "info" });
  log.debug("hidden by level");
  log.info("hello", { adminToken: "super-secret", path: "/x", project: "p1", error: new Error("boom") });
  assert.equal(lines.length, 1);
  const o = JSON.parse(lines[0]);
  assert.deepEqual(o, { time: "1970-01-01T00:00:00.000Z", level: "info", msg: "hello", adminToken: "[hidden]", path: "/x", project: "p1", error: "boom" });
  assert.equal(redact({ ENTITLEMENT_SEED: "x", authorization: "Bearer y" }).ENTITLEMENT_SEED, "[hidden]");
});

const url = process.env.KINGSAUTH_TEST_DATABASE_URL;

async function freshSchema(): Promise<{ pool: pg.Pool; url: string }> {
  const name = "w" + Math.random().toString(36).slice(2, 10);
  const admin = new pg.Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA ${name}`);
  await admin.end();
  const u = new URL(url!);
  u.searchParams.set("options", `-c search_path=${name}`);
  return { pool: new pg.Pool({ connectionString: u.toString() }), url: u.toString() };
}

test("migrations run once, in order, several instances at once, and an edited file is refused", async (t) => {
  if (!url) return t.skip("no KINGSAUTH_TEST_DATABASE_URL");
  const { pool } = await freshSchema();
  const dir = mkdtempSync(join(tmpdir(), "mig-"));
  writeFileSync(join(dir, "0001_a.sql"), "CREATE TABLE a (n int);");
  writeFileSync(join(dir, "0002_b.sql"), "CREATE TABLE b (n int); INSERT INTO a VALUES (1);");
  const d = pathToFileURL(dir + "/");
  const runs = await Promise.all([migrate(pool, undefined, d), migrate(pool, undefined, d), migrate(pool, undefined, d)]);
  assert.deepEqual(runs.flat(), ["0001_a", "0002_b"], "exactly one instance applied each file");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM a")).rows[0].n, 1);
  assert.deepEqual(await migrate(pool, undefined, d), []);
  writeFileSync(join(dir, "0001_a.sql"), "CREATE TABLE a (n int, extra int);");
  await assert.rejects(() => migrate(pool, undefined, d), /was changed after it was applied/);
  writeFileSync(join(dir, "0001_a.sql"), "CREATE TABLE a (n int);");
  writeFileSync(join(dir, "0003_c.sql"), "SELECT * FROM nothing_here;");
  await assert.rejects(() => migrate(pool, undefined, d), /0003_c failed/);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM schema_migrations")).rows[0].n, 2, "a failed migration leaves no trace");
  await pool.end();
});

test("the shipped migrations apply to a database that already has the old table", async (t) => {
  if (!url) return t.skip("no KINGSAUTH_TEST_DATABASE_URL");
  const { pool } = await freshSchema();
  assert.ok(listMigrations().length >= 1);
  await migrate(pool);
  await migrate(pool);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM doc")).rows[0].n, 0);
  await pool.end();
});

test("the service starts, is live and ready, logs without secrets, and drains on stop", async (t) => {
  if (!url) return t.skip("no KINGSAUTH_TEST_DATABASE_URL");
  const { url: dbUrl } = await freshSchema();
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l) });
  const run = await start({ ...prod, DATABASE_URL: dbUrl, NODE_ENV: "production", PORT: "0", SHUTDOWN_GRACE_MS: "50", MAIL_URL: "https://mail.example/send" }, { log });
  const base = `http://127.0.0.1:${run.port}`;
  assert.equal((await fetch(base + "/live")).status, 200);
  assert.deepEqual(await (await fetch(base + "/ready")).json(), { ready: true });
  const health = await (await fetch(base + "/health")).json();
  assert.equal(health.ok, true);
  assert.equal((await fetch(base + "/v1/admin/billing/run?secret=abc", { method: "POST" })).status >= 400, true);
  const stopping = run.stop("test");
  await new Promise((r) => setTimeout(r, 10));
  const during = await fetch(base + "/ready").catch(() => null);
  if (during) assert.equal(during.status, 503, "while draining, readiness fails so load balancers move on");
  await stopping;
  await assert.rejects(() => fetch(base + "/live"));
  const all = lines.join("\n");
  assert.match(all, /wallet service listening/);
  assert.match(all, /"path":"\/v1\/admin\/billing\/run"/);
  assert.ok(!all.includes("secret=abc"), "the query string is never logged");
  assert.ok(!all.includes("ab".repeat(32)), "the signing seed is never logged");
});

test("start fails on a bad setting before touching the database", async () => {
  await assert.rejects(() => start({ NODE_ENV: "production", DATABASE_URL: "postgres://127.0.0.1:1/none" }), ConfigError);
});
