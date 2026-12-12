// The admin API through the real package, with the memory store and with
// Postgres: roles set on the server, bans, the audit log and resets.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { kingsAuth, memoryAdapter, type StoreAdapter } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const origin = "http://localhost:3000";

async function run(database: StoreAdapter) {
  const sent: any[] = [];
  const auth = kingsAuth({
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database,
    emailAndPassword: { enabled: true }, password: { breachCheck: false },
    email: { mailer: { send: async (m) => { sent.push(m); } } },
    admin: { enabled: true }, maintenance: false,
  });
  const call = async (path: string, body?: object, cookie = "") => {
    const res = await auth.handler(new Request(origin + "/api/auth" + path, body === undefined
      ? { headers: { cookie } }
      : { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
    const set = res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("kingsauth.session="));
    return { status: res.status, body: await res.json(), cookie: set };
  };
  const signUp = async (email: string) => {
    const r = await call("/sign-up/email", { email, password: "a long passphrase" });
    return { cookie: r.cookie!, id: r.body.user.id as string };
  };

  const ruth = await signUp("ruth@example.com");
  const boss = await signUp("boss@example.com");
  assert.equal((await call("/admin/users", undefined, boss.cookie)).body.error.code, "forbidden");
  await auth.setRole(boss.id, "admin");
  await assert.rejects(auth.setRole("no-such-user", "admin"));

  const list = await call("/admin/users", undefined, boss.cookie);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.total, 2);
  assert.equal(list.body.users.find((u: any) => u.id === boss.id).role, "admin");

  const ban = await call("/admin/users/ban", { userId: ruth.id, reason: "spam" }, boss.cookie);
  assert.equal(ban.status, 200, JSON.stringify(ban.body));
  assert.equal((await call("/session", undefined, ruth.cookie)).body.user, null);
  assert.equal((await call("/sign-in/email", { email: "ruth@example.com", password: "a long passphrase" })).body.error.code, "user_banned");
  const unban = await call("/admin/users/unban", { userId: ruth.id }, boss.cookie);
  assert.equal(unban.body.user.bannedAt, null);
  assert.equal((await call("/sign-in/email", { email: "ruth@example.com", password: "a long passphrase" })).status, 200);

  const audit = await call("/admin/audit?type=admin.user_banned", undefined, boss.cookie);
  assert.equal(audit.body.events.length, 1);
  assert.equal(audit.body.events[0].metadata.by, boss.id);

  const reset = await call("/admin/users/reset", { userId: ruth.id, reason: "lost phone" }, boss.cookie);
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  const notice = sent.findLast((m) => m.kind === "account-reset");
  assert.equal(notice.to, "ruth@example.com");
  assert.ok(reset.body.reset.executeAt >= Date.now() + 24 * 3600 * 1000 - 5000);
  assert.deepEqual(await auth.maintain(), { resetsDone: 0 });
  const token = new URL(notice.data.url).searchParams.get("token");
  assert.equal((await call("/account-reset/cancel", { token })).status, 200);
  assert.equal((await call("/account-reset/cancel", { token })).body.error.code, "invalid_token");
}

test("admin API, memory store", () => run(memoryAdapter()));

test("admin API, Postgres", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await run(pgAdapter(pool));
    const { rows } = await pool.query(`SELECT role, banned_at FROM "user" ORDER BY email`);
    assert.deepEqual(rows.map((r) => [r.role, r.banned_at]), [["admin", null], [null, null]]);
  } finally {
    await pool.end();
    await db.drop();
  }
});
